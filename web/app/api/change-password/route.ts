// web/app/api/change-password/route.ts
import { NextResponse } from "next/server";
import { getSessionFromRequest, changePassword, makeSessionCookie } from "@/lib/auth";

export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }

  const { oldPassword, newPassword } = await req.json();
  if (!oldPassword || !newPassword) {
    return NextResponse.json({ error: "旧密码和新密码必填" }, { status: 400 });
  }

  if (newPassword.length < 8) {
    return NextResponse.json({ error: "新密码至少 8 位" }, { status: 400 });
  }

  const ok = await changePassword(session.userId, oldPassword, newPassword);
  if (!ok) {
    return NextResponse.json({ error: "旧密码错误" }, { status: 400 });
  }

  // 更新 session 清除 mustChange 标记
  const newSession = { ...session, mustChange: false };
  const headers = new Headers();
  headers.set("Set-Cookie", makeSessionCookie(newSession));

  return NextResponse.json({ ok: true }, { headers });
}
