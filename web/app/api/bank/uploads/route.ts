// web/app/api/bank/uploads/route.ts
import { NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

/** GET /api/bank/uploads — 文件列表 */
export async function GET(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const res = await pool.query(
    `SELECT id, original_filename, size_bytes, uploaded_at, is_current, job_id
     FROM bank_uploads ORDER BY uploaded_at DESC`,
  );
  return NextResponse.json({ uploads: res.rows });
}

/** POST /api/bank/uploads — 上传 CSV */
export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  const formData = await req.formData();
  const file = formData.get("file") as File;
  if (!file) {
    return NextResponse.json({ error: "未提供文件" }, { status: 400 });
  }

  if (!file.name.endsWith(".csv")) {
    return NextResponse.json({ error: "仅支持 .csv 文件" }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // 检测编码（GBK 优先，UTF-8 fallback）
  let encoding = "utf-8";
  try {
    const head = buffer.slice(0, 1024).toString("utf-8");
    if (head.includes("\uFFFD")) {
      encoding = "gbk";
    }
  } catch {
    encoding = "gbk";
  }

  // 存文件（Dockerfile.web 中 WORKDIR /app/web，需回到 /app/data/uploads 匹配 compose 挂载）
  const uploadDir = path.join(process.cwd(), "..", "data", "uploads");
  await fs.mkdir(uploadDir, { recursive: true });
  const fileId = crypto.randomUUID();
  const storedName = `${fileId}_${file.name}`;
  const storedPath = path.join(uploadDir, storedName);
  await fs.writeFile(storedPath, buffer);

  // 写表
  const res = await pool.query(
    `INSERT INTO bank_uploads (original_filename, stored_path, size_bytes)
     VALUES ($1, $2, $3) RETURNING id`,
    [file.name, storedPath, buffer.length],
  );

  return NextResponse.json({ ok: true, id: res.rows[0].id, encoding });
}
