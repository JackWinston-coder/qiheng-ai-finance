// web/app/api/settings/route.ts
import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/auth";
import { readEnv, writeEnv, maskKey, type EnvConfig } from "@/lib/env";

/** GET /api/settings — 读配置（Key 掩码） */
export async function GET(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const env = await readEnv();
  return NextResponse.json({
    config: {
      LLM_PROVIDER: env.LLM_PROVIDER,
      LLM_API_KEY: env.LLM_API_KEY ? maskKey(env.LLM_API_KEY) : "",
      LLM_API_KEY_SET: !!env.LLM_API_KEY,
      LLM_BASE_URL: env.LLM_BASE_URL,
      LLM_MODEL: env.LLM_MODEL,
      QIHENG_API_KEY: env.QIHENG_API_KEY ? maskKey(env.QIHENG_API_KEY) : "",
      QIHENG_API_KEY_SET: !!env.QIHENG_API_KEY,
      TEAM_NAME: env.TEAM_NAME,
      TEAM_MEMBERS: env.TEAM_MEMBERS,
    },
    needsInit: !env.LLM_API_KEY || !env.QIHENG_API_KEY,
  });
}

/** POST /api/settings — 写 .env */
export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const body = await req.json();

  // 读当前值（判断 Key 是否需要更新）
  const current = await readEnv();
  const updates: Partial<EnvConfig> = {};

  // 非 Key 字段直接更新（URL/并发数等部署参数由 IT 改 .env，不在前端可改范围）
  for (const key of ["LLM_PROVIDER", "LLM_BASE_URL", "LLM_MODEL",
                     "TEAM_NAME", "TEAM_MEMBERS"] as (keyof EnvConfig)[]) {
    if (body[key] !== undefined) {
      updates[key] = body[key];
    }
  }

  // Key 字段：只有用户填了新值才更新（留空表示不修改）
  if (body.LLM_API_KEY && body.LLM_API_KEY.trim()) {
    updates.LLM_API_KEY = body.LLM_API_KEY.trim();
  }
  if (body.QIHENG_API_KEY && body.QIHENG_API_KEY.trim()) {
    updates.QIHENG_API_KEY = body.QIHENG_API_KEY.trim();
  }

  // 首次初始化校验：Key 必填
  if (!current.LLM_API_KEY && !updates.LLM_API_KEY) {
    return NextResponse.json({ error: "首次配置，LLM API Key 必填" }, { status: 400 });
  }
  if (!current.QIHENG_API_KEY && !updates.QIHENG_API_KEY) {
    return NextResponse.json({ error: "首次配置，ERP API Key 必填" }, { status: 400 });
  }

  await writeEnv(updates);

  return NextResponse.json({ ok: true, message: "配置已保存，下次任务自动生效" });
}
