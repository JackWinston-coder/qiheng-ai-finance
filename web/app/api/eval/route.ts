// web/app/api/eval/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";
import { enqueueEvalJob } from "@/lib/pgboss";

/** GET /api/eval — 评测历史 + 上次结果 */
export async function GET(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const res = await pool.query(
    `SELECT j.id, j.status, j.result_summary, j.created_at, j.completed_at, u.display_name
     FROM jobs j LEFT JOIN users u ON j.user_id = u.id
     WHERE j.type = 'EVAL'
     ORDER BY j.created_at DESC LIMIT 20`,
  );
  return NextResponse.json({ evals: res.rows });
}

/** POST /api/eval — 触发评测 */
export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  // 写 jobs 表
  const res = await pool.query(
    `INSERT INTO jobs (user_id, type, status, params)
     VALUES ($1, 'EVAL', 'QUEUED', '{}')
     RETURNING id`,
    [session.userId],
  );
  const jobId = res.rows[0].id;

  try {
    await enqueueEvalJob(jobId);
  } catch (err) {
    await pool.query(
      `UPDATE jobs SET status = 'FAILED', error_code = 'INTERNAL', error_message = '入队失败', completed_at = now() WHERE id = $1`,
      [jobId],
    );
    return NextResponse.json({ error: `入队失败：${(err as Error).message}` }, { status: 500 });
  }

  return NextResponse.json({ ok: true, jobId });
}
