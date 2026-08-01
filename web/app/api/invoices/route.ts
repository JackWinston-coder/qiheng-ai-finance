// web/app/api/invoices/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";

/** GET /api/invoices — 最近一次 M3 任务的重复组 + 票面问题 */
export async function GET(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const url = new URL(req.url);
  const issueFilter = url.searchParams.get("issue"); // TITLE_WRONG | TAXNO_WRONG | TAX_RATE_WRONG
  const page = parseInt(url.searchParams.get("page") ?? "1", 10);
  const pageSize = 50;

  // 找最近一个 type=RUN 且 COMPLETED 的 job
  const jobRes = await pool.query(
    `SELECT id FROM jobs WHERE type = 'RUN' AND status = 'COMPLETED' ORDER BY completed_at DESC LIMIT 1`,
  );
  if (jobRes.rows.length === 0) {
    return NextResponse.json({ duplicates: [], issues: [], totalIssues: 0, page, pageSize });
  }
  const jobId = jobRes.rows[0].id;

  // 重复发票组
  const dupRes = await pool.query(
    `SELECT invoice_code, invoice_no, claim_ids FROM duplicate_invoices WHERE job_id = $1 ORDER BY invoice_code`,
    [jobId],
  );

  // 票面问题（带筛选 + 分页）
  let issueQuery = `SELECT invoice_id, issue, detail FROM invoice_issues WHERE job_id = $1`;
  const issueParams: any[] = [jobId];
  if (issueFilter) {
    issueQuery += ` AND issue = $2`;
    issueParams.push(issueFilter);
  }
  issueQuery += ` ORDER BY invoice_id LIMIT $${issueParams.length + 1} OFFSET $${issueParams.length + 2}`;

  const countRes = await pool.query(
    `SELECT COUNT(*) as total FROM invoice_issues WHERE job_id = $1${issueFilter ? " AND issue = $2" : ""}`,
    issueFilter ? [jobId, issueFilter] : [jobId],
  );

  const issueRes = await pool.query(issueQuery, [...issueParams, pageSize, (page - 1) * pageSize]);

  return NextResponse.json({
    jobId,
    duplicates: dupRes.rows,
    issues: issueRes.rows,
    totalIssues: parseInt(countRes.rows[0].total, 10),
    page,
    pageSize,
  });
}
