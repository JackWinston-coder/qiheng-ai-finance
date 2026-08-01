// web/app/api/bank/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";

/** GET /api/bank — 最近一次 M4 匹配结果 */
export async function GET(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const jobRes = await pool.query(
    `SELECT id, result_summary FROM jobs
     WHERE type = 'RUN' AND status = 'COMPLETED'
       AND (result_summary->>'matches')::int > 0
     ORDER BY completed_at DESC LIMIT 1`,
  );
  if (jobRes.rows.length === 0) {
    return NextResponse.json({ matches: [], summary: null });
  }
  const jobId = jobRes.rows[0].id;
  const summary = jobRes.rows[0].result_summary;

  const matchRes = await pool.query(
    `SELECT txn_id, receivable_ids FROM bank_matches WHERE job_id = $1 ORDER BY txn_id`,
    [jobId],
  );

  return NextResponse.json({
    jobId,
    matches: matchRes.rows,
    summary,
  });
}
