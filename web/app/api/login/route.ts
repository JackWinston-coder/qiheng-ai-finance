// web/app/api/login/route.ts
import { NextResponse } from "next/server";
import { authenticate, makeSessionCookie } from "@/lib/auth";
import { readEnv } from "@/lib/env";

export async function POST(req: Request) {
  const { username, password } = await req.json();
  if (!username || !password) {
    return NextResponse.json({ error: "用户名和密码必填" }, { status: 400 });
  }

  const session = await authenticate(username, password);
  if (!session) {
    return NextResponse.json({ error: "用户名或密码错误" }, { status: 401 });
  }

  const headers = new Headers();
  headers.set("Set-Cookie", makeSessionCookie(session));

  // 检查首次初始化状态
  const env = await readEnv();
  const needsConfig = !env.LLM_API_KEY || !env.QIHENG_API_KEY;

  return NextResponse.json(
    { ok: true, session, needsConfig, redirectTo: session.mustChange ? "/change-password" : needsConfig ? "/settings" : "/" },
    { headers },
  );
}
