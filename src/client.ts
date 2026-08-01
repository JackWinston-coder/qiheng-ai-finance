/** ERP 客户端封装 — 基于官方 TS SDK */

import { QihengClient } from "../libs/typescript/src/index.ts";
import type { Config } from "./config.ts";

let client: QihengClient | null = null;

export function initClient(config: Config): QihengClient {
  client = new QihengClient({
    apiKey: config.qihengApiKey,
    baseUrl: config.qihengBaseUrl,
  });
  return client;
}

function getClient(): QihengClient {
  if (!client) throw new Error("Client not initialized. Call initClient() first.");
  return client;
}

// ── 429 外层兜底重试 ───────────────────────────────────────
// SDK 内部已有 5 次退避（200ms→3.2s），但 5 个 worker 并发退避后
// 又同时撞回 10 QPS 限流，SDK 重试用完仍会抛错。
// 此处再加一层更长间隔的兜底（2s→4s→8s），给 ERP 喘息窗口。

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withRetry<T>(fn: () => Promise<T>, retries = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastErr = err;
      // 仅对 429 限流重试；其他错误（权限/参数/未找到）直接抛
      if (err?.status !== 429 || attempt === retries) throw err;
      const delay = Math.min(2000 * Math.pow(2, attempt), 16000);
      console.warn(`[ERP] 429 限流，外层第 ${attempt + 1}/${retries} 次重试，等待 ${delay}ms...`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

// ── Token-bucket 限流器（进程级共享）────────────────────────
// ERP 平台限 10 QPS。并发 worker 共享一个 bucket，保证出口请求速率 ≤10/s，
// 从源头避免 429，不需要降低 M2 并发度。
// 实现思路：每 100ms 补充 1 个 token（即 10 token/s），请求前 acquire 一个 token，
// 不够则 sleep 到下一个补充点。

class TokenBucket {
  private tokens: number;
  private lastRefill: number;
  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
  ) {
    this.tokens = capacity;
    this.lastRefill = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillPerSec);
    this.lastRefill = now;
  }

  async acquire(): Promise<void> {
    this.refill();
    if (this.tokens >= 1) {
      this.tokens -= 1;
      return;
    }
    // 等到攒够 1 个 token
    const waitMs = Math.ceil((1 - this.tokens) / this.refillPerSec * 1000);
    await sleep(waitMs);
    this.refill();
    this.tokens -= 1;
  }
}

// 进程级单例：capacity=10（允许短时突发），refill=10/s（稳态 10 QPS）
const erpRateLimiter = new TokenBucket(10, 10);

async function withRateLimit<T>(fn: () => Promise<T>): Promise<T> {
  await erpRateLimiter.acquire();
  return fn();
}

// ── M2 相关 ────────────────────────────────────────────────

export async function getPendingClaims() {
  const items: any[] = [];
  for await (const c of getClient().expenseClaims.iterate({ status: "PENDING" })) {
    items.push(c);
  }
  return items;
}

/**
 * 流式迭代 PENDING 报销单，避免一次性全量加载到内存。
 * 用于大规模场景（>1000 单），边拉边处理，内存 O(并发度)。
 */
export async function* iteratePendingClaims(): AsyncIterable<any> {
  for await (const c of getClient().expenseClaims.iterate({ status: "PENDING" })) {
    yield c;
  }
}

export async function getClaimDetail(claimId: string) {
  return withRetry(() => withRateLimit(() => getClient().expenseClaims.get(claimId)));
}

export async function getApprovals(claimId: string) {
  const result = await withRetry(() => withRateLimit(() => getClient().approvals.forClaim(claimId)));
  return result.data ?? [];
}

export async function getAttachmentContent(attachmentId: string): Promise<Buffer | null> {
  try {
    return Buffer.from(await withRetry(() => withRateLimit(() => getClient().attachments.content(attachmentId))));
  } catch {
    return null;
  }
}

export async function getAttachmentInfo(attachmentId: string): Promise<Record<string, any> | null> {
  try {
    return await withRetry(() => withRateLimit(() => getClient().attachments.get(attachmentId)));
  } catch {
    return null;
  }
}

export async function submitReview(
  claimId: string,
  result: string,
  reasons: string[],
  confidence = 0.5,
) {
  return withRetry(() =>
    withRateLimit(() =>
      getClient().expenseClaims.review(claimId, { result: result as any, reasons, confidence }),
    ),
  );
}

export async function getTravelStandards() {
  const result = await getClient().masterData.travelStandards();
  return result.data ?? [];
}

export async function getCities() {
  const result = await getClient().masterData.cities();
  return result.data ?? [];
}

export async function getEmployees() {
  const items: any[] = [];
  for await (const e of getClient().masterData.employees()) {
    items.push(e);
  }
  return items;
}

// ── M3 相关 ────────────────────────────────────────────────

export async function getAllInvoices() {
  const items: any[] = [];
  for await (const inv of getClient().invoices.iterate()) {
    items.push(inv);
  }
  return items;
}

// ── M4 相关 ────────────────────────────────────────────────

export async function getAllReceivables() {
  const items: any[] = [];
  for await (const r of getClient().receivables.iterate()) {
    items.push(r);
  }
  return items;
}

// ── 审批工具函数 ──────────────────────────────────────────

export function hasSpecialApproveBefore(approvals: any[], submittedAt: string): boolean {
  if (!submittedAt) return false;
  return approvals.some(
    (a) => a.action === "SPECIAL_APPROVE" && a.actedAt < submittedAt,
  );
}

export function hasSpecialApproveAfter(approvals: any[], submittedAt: string): boolean {
  return approvals.some(
    (a) => a.action === "SPECIAL_APPROVE" && a.actedAt >= submittedAt,
  );
}

/** 检查是否存在提交日期之前的前置审批（APPROVE 或 SPECIAL_APPROVE）。
 *  用于加班打车等需要事前审批的场景。*/
export function hasApprovalBefore(approvals: any[], submittedAt: string): boolean {
  if (!submittedAt) return false;
  return approvals.some(
    (a) =>
      (a.action === "SPECIAL_APPROVE" || a.action === "APPROVE") &&
      a.actedAt < submittedAt,
  );
}
