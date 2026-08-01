// web/lib/auth.ts
// 手写 session + bcrypt 鉴权（不引入 Auth.js）

import bcrypt from "bcrypt";
import { pool } from "./db";

const SESSION_SECRET = process.env.SESSION_SECRET || "dev-secret-change-me";
const SESSION_COOKIE = "qiheng_session";
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000; // 7 天

export interface Session {
  userId: string;
  displayName: string;
  mustChange?: boolean;
  exp: number;
}

/** 创建 session token（base64 编码的 JSON） */
export function createSession(s: Session): string {
  return Buffer.from(JSON.stringify(s)).toString("base64");
}

/** 解析 session token，过期或无效返回 null */
export function parseSession(token: string): Session | null {
  try {
    const s = JSON.parse(Buffer.from(token, "base64").toString()) as Session;
    if (!s.userId || !s.exp) return null;
    if (Date.now() > s.exp) return null;
    return s;
  } catch {
    return null;
  }
}

/** 校验用户名+密码，返回 Session 或 null */
export async function authenticate(username: string, password: string): Promise<Session | null> {
  const res = await pool.query(
    "SELECT id, username, password_hash, display_name, must_change_password FROM users WHERE username = $1",
    [username],
  );
  const user = res.rows[0];
  if (!user) return null;

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return null;

  return {
    userId: user.id,
    displayName: user.display_name,
    mustChange: user.must_change_password,
    exp: Date.now() + SESSION_TTL,
  };
}

/** 从请求 cookie 取 session */
export function getSessionFromRequest(req: Request): Session | null {
  const cookies = req.headers.get("cookie") ?? "";
  const match = cookies.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`));
  if (!match) return null;
  return parseSession(match[1]);
}

/** 生成 Set-Cookie 头 */
export function makeSessionCookie(session: Session): string {
  const token = createSession(session);
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Max-Age=${SESSION_TTL / 1000}; SameSite=Lax`;
}

/** 生成清除 cookie 的头 */
export function makeClearCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax`;
}

/** 修改密码：校验旧密码 + 更新 hash + 清除 must_change_password */
export async function changePassword(userId: string, oldPassword: string, newPassword: string): Promise<boolean> {
  const res = await pool.query("SELECT password_hash FROM users WHERE id = $1", [userId]);
  const user = res.rows[0];
  if (!user) return false;

  const ok = await bcrypt.compare(oldPassword, user.password_hash);
  if (!ok) return false;

  const newHash = await bcrypt.hash(newPassword, 10);
  await pool.query(
    "UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2",
    [newHash, userId],
  );
  return true;
}
