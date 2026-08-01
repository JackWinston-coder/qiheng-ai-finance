// web/app/api/jobs/[id]/cancel/route.ts
// 取消任务：把 RUNNING/QUEUED 的任务标记为 CANCELING，worker 轮询到后抛 JobCancelledError
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const jobId = params.id;

  // 仅 RUNNING/QUEUED 可取消
  const res = await pool.query(
    `UPDATE jobs
     SET status = 'CANCELING'
     WHERE id = $1 AND status IN ('RUNNING', 'QUEUED')
     RETURNING id, status`,
    [jobId],
  );

  if (res.rows.length === 0) {
    return NextResponse.json(
      { error: "任务不在可取消状态（仅 RUNNING/QUEUED 可取消）" },
      { status: 400 },
    );
  }

  return NextResponse.json({ ok: true, id: res.rows[0].id, status: res.rows[0].status });
}
