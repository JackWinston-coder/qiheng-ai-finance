// web/lib/erp.ts
// web 侧 ERP 客户端 — 仅拉 PENDING 摘要刷新 claims_snapshot
// 不调判定逻辑，不调 attachments/invoices/receivables

import { QihengClient } from "../../libs/typescript/src/index";
import { pool } from "./db";

let client: QihengClient | null = null;
let cachedBaseUrl: string | null = null;

function getClient(apiKey: string, baseUrl: string): QihengClient {
  // baseUrl 变化时（如配置页修改后）重建 client
  if (!client || cachedBaseUrl !== baseUrl) {
    client = new QihengClient({ apiKey, baseUrl });
    cachedBaseUrl = baseUrl;
  }
  return client;
}

/** 拉 ERP PENDING 摘要 → upsert claims_snapshot */
export async function refreshClaimsSnapshot(apiKey: string, baseUrl: string): Promise<{ count: number }> {
  const client = getClient(apiKey, baseUrl);
  const items: any[] = [];
  for await (const c of client.expenseClaims.iterate({ status: "PENDING" })) {
    items.push(c);
  }

  const db = await pool.connect();
  try {
    await db.query("BEGIN");

    // 1. 标记本次未返回的为 inactive
    const ids = items.map((c) => c.id);
    await db.query(
      `UPDATE claims_snapshot SET is_active = FALSE WHERE id <> ALL($1::text[]) AND is_active = TRUE`,
      [ids],
    );

    // 2. upsert 本次返回的（元数据字段 + is_active=TRUE，不动 last_job_id/last_reviewed_at）
    for (const c of items) {
      const expenseTypes = extractExpenseTypes(c);
      const totalAmountFen = extractTotalAmount(c);
      await db.query(
        `INSERT INTO claims_snapshot
          (id, status, employee_name, job_level, department, submitted_at,
           total_amount_fen, expense_types, city, nights, is_active, refreshed_at)
         VALUES ($1, 'PENDING', $2, $3, $4, $5, $6, $7, $8, $9, TRUE, now())
         ON CONFLICT (id) DO UPDATE SET
           status = 'PENDING',
           employee_name = EXCLUDED.employee_name,
           job_level = EXCLUDED.job_level,
           department = EXCLUDED.department,
           submitted_at = EXCLUDED.submitted_at,
           total_amount_fen = EXCLUDED.total_amount_fen,
           expense_types = EXCLUDED.expense_types,
           city = EXCLUDED.city,
           nights = EXCLUDED.nights,
           is_active = TRUE,
           refreshed_at = now()`,
        [
          c.id,
          c.employeeName ?? c.employee_name ?? null,
          c.jobLevel ?? c.job_level ?? null,
          c.department ?? null,
          c.submittedAt ?? c.submitted_at ?? null,
          totalAmountFen,
          JSON.stringify(expenseTypes),
          c.city ?? null,
          c.nights ?? null,
        ],
      );
    }

    await db.query("COMMIT");
    return { count: items.length };
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }
}

/** 财务确认后回写 ERP 审核意见（带 429 兜底重试） */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function submitReview(
  apiKey: string,
  baseUrl: string,
  claimId: string,
  result: string,
  reasons: string[],
  confidence = 0.5,
): Promise<void> {
  const client = getClient(apiKey, baseUrl);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= 3; attempt++) {
    try {
      await client.expenseClaims.review(claimId, {
        result: result as any,
        reasons,
        confidence,
      });
      return;
    } catch (err: any) {
      lastErr = err;
      if (err?.status !== 429 || attempt === 3) throw err;
      const delay = Math.min(2000 * Math.pow(2, attempt), 16000);
      console.warn(`[ERP] 429 限流，第 ${attempt + 1}/3 次重试，等待 ${delay}ms...`);
      await sleep(delay);
    }
  }
  throw lastErr;
}

/** 从报销单对象提取费用类型列表 */
function extractExpenseTypes(claim: any): string[] {
  const types = new Set<string>();
  const lines = claim.lines ?? claim.items ?? [];
  for (const line of lines) {
    if (line.expenseType) types.add(line.expenseType);
    if (line.type) types.add(line.type);
  }
  return Array.from(types);
}

/** 提取总金额（分） */
function extractTotalAmount(claim: any): number {
  if (claim.totalAmountFen) return claim.totalAmountFen;
  if (claim.totalAmount) return Math.round(claim.totalAmount * 100);
  if (claim.amountFen) return claim.amountFen;
  return 0;
}
