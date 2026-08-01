// web/app/api/bank/uploads/[id]/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";
import fs from "node:fs/promises";

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const res = await pool.query(
    `SELECT stored_path FROM bank_uploads WHERE id = $1`,
    [params.id],
  );
  if (res.rows.length === 0) {
    return NextResponse.json({ error: "文件不存在" }, { status: 404 });
  }

  const upload = res.rows[0];

  // 删磁盘文件
  try {
    await fs.unlink(upload.stored_path);
  } catch {}

  // 删表行
  await pool.query("DELETE FROM bank_uploads WHERE id = $1", [params.id]);

  return NextResponse.json({ ok: true });
}
