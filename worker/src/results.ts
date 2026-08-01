// worker/src/results.ts
// Submission → 分解落表 + result_summary 构建

import { pool } from "./db.ts";
import type { Submission } from "../../src/types/models.ts";

export interface ResultSummary {
  approve: number;
  reject: number;
  flag: number;
  dupGroups: number;
  invoiceIssues: number;
  matches: number;
  unidentified: number;
  evalAccuracy?: number;
}

/** 构建 result_summary（不入库，仅生成 JSONB 值） */
export function buildResultSummary(submission: Submission, isEval: boolean = false): ResultSummary {
  const reviews = submission.m2?.reviews ?? [];
  const summary: ResultSummary = {
    approve: reviews.filter((r) => r.result === "APPROVE").length,
    reject: reviews.filter((r) => r.result === "REJECT").length,
    flag: reviews.filter((r) => r.result === "FLAG").length,
    dupGroups: submission.m3?.duplicateInvoices?.length ?? 0,
    invoiceIssues: submission.m3?.invoiceIssues?.length ?? 0,
    matches: submission.m4?.matches?.length ?? 0,
    unidentified: submission.m4?.unidentified?.length ?? 0,
  };
  if (isEval) {
    summary.evalAccuracy = submission.eval?.extractionAccuracy;
  }
  return summary;
}

/** 分解 Submission 落表 */
export async function persistResults(jobId: string, submission: Submission, isEval: boolean = false): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // 1. reviews 表
    const reviews = submission.m2?.reviews ?? [];
    for (const r of reviews) {
      await client.query(
        `INSERT INTO reviews (job_id, claim_id, result, violations, reasons, confidence, ocr_extractions)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          jobId,
          r.claimId,
          r.result,
          JSON.stringify(r.violations ?? []),
          JSON.stringify(r.reasons ?? []),
          r.confidence ?? null,
          JSON.stringify(r.ocrExtractions ?? {}),
        ],
      );
    }

    // 2. duplicate_invoices 表
    const dups = submission.m3?.duplicateInvoices ?? [];
    for (const d of dups) {
      await client.query(
        `INSERT INTO duplicate_invoices (job_id, invoice_code, invoice_no, claim_ids)
         VALUES ($1, $2, $3, $4)`,
        [jobId, d.invoiceCode, d.invoiceNo, JSON.stringify(d.claimIds ?? [])],
      );
    }

    // 3. invoice_issues 表
    const issues = submission.m3?.invoiceIssues ?? [];
    for (const i of issues) {
      await client.query(
        `INSERT INTO invoice_issues (job_id, invoice_id, issue, detail)
         VALUES ($1, $2, $3, $4)`,
        [jobId, i.invoiceId, i.issue, i.detail ?? null],
      );
    }

    // 4. bank_matches 表
    const matches = submission.m4?.matches ?? [];
    for (const m of matches) {
      await client.query(
        `INSERT INTO bank_matches (job_id, txn_id, receivable_ids)
         VALUES ($1, $2, $3)`,
        [jobId, m.txnId, JSON.stringify(m.receivableIds ?? [])],
      );
    }

    // 5. 更新 jobs.result_summary + status + completed_at
    const summary = buildResultSummary(submission, isEval);
    await client.query(
      `UPDATE jobs
       SET status = 'COMPLETED', result_summary = $1, progress = 100, completed_at = now()
       WHERE id = $2`,
      [JSON.stringify(summary), jobId],
    );

    // 6. 更新 claims_snapshot.last_job_id（选单/全量都更新）
    if (reviews.length > 0 && !isEval) {
      const claimIds = reviews.map((r) => r.claimId);
      await client.query(
        `UPDATE claims_snapshot SET last_job_id = $1, last_reviewed_at = now()
         WHERE id = ANY($2::text[])`,
        [jobId, claimIds],
      );
    }

    await client.query("COMMIT");
    console.log(`[results] job ${jobId} 结果落表完成：${reviews.length} reviews, ${dups.length} dups, ${issues.length} issues, ${matches.length} matches`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
