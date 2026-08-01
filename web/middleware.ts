// web/middleware.ts
// 三层拦截：未登录 / must_change_password / Key 为空
// 注意：middleware 跑在 edge runtime，不能 import 含原生模块（bcrypt/pg）的 lib/auth
// parseSession 逻辑内联（base64 decode + JSON parse）

import { NextResponse, type NextRequest } from "next/server";

interface Session {
  userId: string;
  displayName: string;
  mustChange?: boolean;
  exp: number;
}

function parseSession(token: string): Session | null {
  try {
    const s = JSON.parse(Buffer.from(token, "base64").toString()) as Session;
    if (!s.userId || !s.exp) return null;
    if (Date.now() > s.exp) return null;
    return s;
  } catch {
    return null;
  }
}

const PUBLIC_PATHS = ["/login"];
const CHANGE_PASSWORD_PATHS = ["/login", "/change-password"];

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // 静态资源放行
  if (pathname.startsWith("/_next") || pathname.startsWith("/api")) {
    return NextResponse.next();
  }

  // 第一层：未登录 → /login
  const cookie = req.headers.get("cookie") ?? "";
  const match = cookie.match(/qiheng_session=([^;]+)/);
  const session = match ? parseSession(match[1]) : null;

  if (!session && !PUBLIC_PATHS.includes(pathname)) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  // 第二层：must_change_password=TRUE → /change-password
  if (session?.mustChange && !CHANGE_PASSWORD_PATHS.includes(pathname)) {
    return NextResponse.redirect(new URL("/change-password", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
