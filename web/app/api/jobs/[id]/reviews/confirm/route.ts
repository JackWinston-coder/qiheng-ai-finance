// web/app/api/jobs/[id]/reviews/confirm/route.ts
// 财务确认 + 回写 ERP：AI 建议 → 财务确认 → 才回写 ERP
// 支持批量确认（reviews 数组）和逐单确认（数组长度 1）

import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";
import { readEnv } from "@/lib/env";
import { submitReview } from "@/lib/erp";

interface ConfirmItem {
  id: string; // reviews.id (UUID)
  finalResult: string; // APPROVE | REJECT | FLAG
  notes?: string;
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const jobId = params.id;
  const body = await req.json();
  const items: ConfirmItem[] = Array.isArray(body?.reviews) ? body.reviews : [];

  if (items.length === 0) {
    return NextResponse.json({ error: "未选择审核记录" }, { status: 400 });
  }

  // 校验 finalResult 合法值
  const validResults = new Set(["APPROVE", "REJECT", "FLAG"]);
  for (const it of items) {
    if (!it.id || !validResults.has(it.finalResult)) {
      return NextResponse.json(
        { error: `参数非法: id=${it.id}, finalResult=${it.finalResult}` },
        { status: 400 },
      );
    }
  }

  // 读 .env 拿 ERP 凭据（即时生效，不依赖 process.env 缓存）
  const env = await readEnv();
  if (!env.QIHENG_API_KEY) {
    return NextResponse.json({ error: "ERP API Key 未配置" }, { status: 500 });
  }

  const results: Array<{ id: string; claimId: string; ok: boolean; error?: string }> = [];
  let success = 0;
  let failed = 0;

  for (const item of items) {
    // 从 DB 取 review（含 claim_id / reasons / confidence），校验归属本 job
    const r = await pool.query(
      `SELECT id, claim_id, reasons, confidence FROM reviews WHERE id = $1 AND job_id = $2`,
      [item.id, jobId],
    );
    if (r.rows.length === 0) {
      results.push({ id: item.id, claimId: "", ok: false, error: "审核记录不存在或不属于该任务" });
      failed++;
      continue;
    }
    const review = r.rows[0];
    const reasons: string[] = Array.isArray(review.reasons) ? review.reasons : [];
    const confidence = review.confidence != null ? Number(review.confidence) : 0.5;

    try {
      await submitReview(
        env.QIHENG_API_KEY,
        env.QIHENG_BASE_URL,
        review.claim_id,
        item.finalResult,
        reasons,
        confidence,
      );
      // 回写成功 → 更新状态
      await pool.query(
        `UPDATE reviews
         SET writeback_status = 'WRITTEN_BACK', confirmed_by = $1, confirmed_at = now(),
             final_result = $2, notes = $3
         WHERE id = $4`,
        [session.userId, item.finalResult, item.notes ?? null, item.id],
      );
      results.push({ id: item.id, claimId: review.claim_id, ok: true });
      success++;
    } catch (err: any) {
      // 回写失败 → 标记 FAILED，保留 final_result/notes 供重试
      await pool.query(
        `UPDATE reviews SET writeback_status = 'FAILED', final_result = $1, notes = $2 WHERE id = $3`,
        [item.finalResult, item.notes ?? null, item.id],
      );
      const msg = err?.message ?? String(err);
      console.error(`[confirm] 回写失败 ${review.claim_id}:`, msg);
      results.push({ id: item.id, claimId: review.claim_id, ok: false, error: msg });
      failed++;
    }
  }

  return NextResponse.json({ success, failed, results });
}
