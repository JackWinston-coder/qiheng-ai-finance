// web/app/api/jobs/[id]/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";
import { readEnv } from "@/lib/env";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const jobId = params.id;

  // job 基本信息
  const jobRes = await pool.query(
    `SELECT j.*, u.display_name AS user_display_name
     FROM jobs j LEFT JOIN users u ON j.user_id = u.id
     WHERE j.id = $1`,
    [jobId],
  );
  if (jobRes.rows.length === 0) {
    return NextResponse.json({ error: "任务不存在" }, { status: 404 });
  }
  const job = jobRes.rows[0];

  // M2 reviews
  const reviewsRes = await pool.query(
    `SELECT id, claim_id, result, violations, reasons, confidence, writeback_status, final_result, notes, ocr_extractions
     FROM reviews WHERE job_id = $1 ORDER BY created_at`,
    [jobId],
  );

  // 附带 ERP 门户 URL（前端跳转链接用，避免硬编码）
  const env = await readEnv();

  return NextResponse.json({
    job,
    reviews: reviewsRes.rows,
    erp_portal_url: env.ERP_PORTAL_URL,
  });
}
