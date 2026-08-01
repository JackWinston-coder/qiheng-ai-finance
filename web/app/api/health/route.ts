// web/app/api/health/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { readEnv } from "@/lib/env";

export async function GET() {
  let db = false;
  let worker = false;
  let erp = false;

  // DB
  try {
    await pool.query("SELECT 1");
    db = true;
  } catch {}

  // Worker (3001)
  try {
    const res = await fetch("http://worker:3001/health", { signal: AbortSignal.timeout(2000) });
    worker = res.ok;
  } catch {}

  // ERP
  try {
    const env = await readEnv();
    const res = await fetch(`${env.QIHENG_BASE_URL}/health`, {
      signal: AbortSignal.timeout(2000),
      headers: { Authorization: `Bearer ${env.QIHENG_API_KEY}` },
    });
    erp = res.ok;
  } catch {}

  const allOk = db && worker && erp;
  return NextResponse.json({ db, worker, erp, status: allOk ? "ok" : "degraded" }, { status: allOk ? 200 : 503 });
}
