// web/app/api/logout/route.ts
import { NextResponse } from "next/server";
import { makeClearCookie } from "@/lib/auth";

export async function POST() {
  const headers = new Headers();
  headers.set("Set-Cookie", makeClearCookie());
  return NextResponse.json({ ok: true }, { headers });
}
