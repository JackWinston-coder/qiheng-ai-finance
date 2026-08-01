// web/app/api/jobs/[id]/export/route.ts
// 导出任务结果文件 (submission_{jobId}.json)
import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/auth";
import fs from "node:fs/promises";
import path from "node:path";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "未登录" }, { status: 401 });

  // submission_{jobId}.json 由 worker 生成在 data/outputs/
  const fileName = `submission_${params.id}.json`;
  const filePath = path.join(process.cwd(), "..", "data", "outputs", fileName);

  try {
    const content = await fs.readFile(filePath);
    return new NextResponse(content, {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
      },
    });
  } catch {
    return NextResponse.json({ error: "结果文件不存在，任务可能未完成" }, { status: 404 });
  }
}
