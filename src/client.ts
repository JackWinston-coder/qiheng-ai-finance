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
  return getClient().expenseClaims.get(claimId);
}

export async function getApprovals(claimId: string) {
  const result = await getClient().approvals.forClaim(claimId);
  return result.data ?? [];
}

export async function getAttachmentContent(attachmentId: string): Promise<Buffer | null> {
  try {
    return Buffer.from(await getClient().attachments.content(attachmentId));
  } catch {
    return null;
  }
}

export async function getAttachmentInfo(attachmentId: string): Promise<Record<string, any> | null> {
  try {
    return await getClient().attachments.get(attachmentId);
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
  return getClient().expenseClaims.review(claimId, { result: result as any, reasons, confidence });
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
