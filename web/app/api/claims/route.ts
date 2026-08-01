// web/app/api/claims/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";
import { refreshClaimsSnapshot } from "@/lib/erp";
import { readEnv } from "@/lib/env";

/** GET /api/claims — 列表（仅 is_active=TRUE） */
export async function GET(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const url = new URL(req.url);
  const reviewed = url.searchParams.get("reviewed"); // "true" | "false" | null
  const search = url.searchParams.get("search");

  let query = `SELECT id, employee_name, job_level, department, total_amount_fen, expense_types,
                      last_job_id IS NOT NULL AS reviewed, refreshed_at
               FROM claims_snapshot WHERE is_active = TRUE`;
  const params: any[] = [];
  let paramIdx = 1;

  if (reviewed === "true") {
    query += ` AND last_job_id IS NOT NULL`;
  } else if (reviewed === "false") {
    query += ` AND last_job_id IS NULL`;
  }

  if (search) {
    query += ` AND id ILIKE $${paramIdx}`;
    params.push(`%${search}%`);
    paramIdx++;
  }

  query += ` ORDER BY refreshed_at DESC LIMIT 500`;

  const res = await pool.query(query, params);
  return NextResponse.json({ claims: res.rows });
}

/** POST /api/claims — 刷新（调 ERP 拉 PENDING 摘要） */
export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  try {
    const env = await readEnv();
    if (!env.QIHENG_API_KEY) {
      return NextResponse.json({ error: "ERP API Key 未配置" }, { status: 400 });
    }
    const result = await refreshClaimsSnapshot(env.QIHENG_API_KEY, env.QIHENG_BASE_URL);
    return NextResponse.json({ ok: true, count: result.count });
  } catch (err) {
    return NextResponse.json(
      { error: `刷新失败：${(err as Error).message}` },
      { status: 500 },
    );
  }
}
