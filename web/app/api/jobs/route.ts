// web/app/api/jobs/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";
import { enqueueRunJob, enqueueEvalJob } from "@/lib/pgboss";

/** GET /api/jobs — 任务列表 */
export async function GET(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const res = await pool.query(
    `SELECT id, type, status, progress, progress_detail, result_summary,
            error_code, error_message, created_at, completed_at, user_id
     FROM jobs ORDER BY created_at DESC LIMIT 50`,
  );

  // 关联 users 拿 display_name
  const jobs = res.rows;
  if (jobs.length > 0) {
    const userIds = [...new Set(jobs.map((j: any) => j.user_id))];
    const usersRes = await pool.query(
      `SELECT id, display_name FROM users WHERE id = ANY($1::uuid[])`,
      [userIds],
    );
    const userMap = new Map(usersRes.rows.map((u: any) => [u.id, u.display_name]));
    for (const job of jobs) {
      job.user_display_name = userMap.get(job.user_id) ?? "未知";
    }
  }

  return NextResponse.json({ jobs });
}

/** POST /api/jobs — 创建任务（入队） */
export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const body = await req.json();
  const { type, claimIds, skipM4, force, bankUploadId } = body;

  if (type !== "RUN" && type !== "EVAL") {
    return NextResponse.json({ error: "type 必须是 RUN 或 EVAL" }, { status: 400 });
  }

  // 写 jobs 表
  const params: any = { skipM4: skipM4 ?? false, force: force ?? false };
  if (claimIds) params.claimIds = claimIds;
  if (bankUploadId) params.bankUploadId = bankUploadId;

  const res = await pool.query(
    `INSERT INTO jobs (user_id, type, status, params)
     VALUES ($1, $2, 'QUEUED', $3)
     RETURNING id`,
    [session.userId, type, JSON.stringify(params)],
  );
  const jobId = res.rows[0].id;

  // 入队
  try {
    if (type === "RUN") {
      await enqueueRunJob(jobId, { claimIds, skipM4, force, bankUploadId });
    } else {
      await enqueueEvalJob(jobId);
    }
  } catch (err) {
    // 入队失败，标记 FAILED
    await pool.query(
      `UPDATE jobs SET status = 'FAILED', error_code = 'INTERNAL', error_message = '入队失败', completed_at = now() WHERE id = $1`,
      [jobId],
    );
    return NextResponse.json({ error: `入队失败：${(err as Error).message}` }, { status: 500 });
  }

  return NextResponse.json({ ok: true, jobId });
}
