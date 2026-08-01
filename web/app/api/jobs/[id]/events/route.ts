// web/app/api/jobs/[id]/events/route.ts
import { pool } from "@/lib/db";
import { getSessionFromRequest } from "@/lib/auth";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return new Response("Unauthorized", { status: 401 });
  }

  const jobId = params.id;

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      let lastProgress = -1;
      let lastStatus = "";

      const send = (data: any) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      };

      // 初始推送
      send({ type: "connected" });

      // 轮询 PG（500ms）
      const interval = setInterval(async () => {
        try {
          const res = await pool.query(
            `SELECT status, progress, progress_detail, result_summary, error_code, error_message
             FROM jobs WHERE id = $1`,
            [jobId],
          );
          const job = res.rows[0];
          if (!job) {
            send({ type: "error", message: "任务不存在" });
            clearInterval(interval);
            controller.close();
            return;
          }

          if (job.progress !== lastProgress || job.status !== lastStatus) {
            lastProgress = job.progress;
            lastStatus = job.status;
            send({
              type: "progress",
              status: job.status,
              progress: job.progress,
              detail: job.progress_detail,
            });
          }

          if (job.status === "COMPLETED" || job.status === "FAILED") {
            send({
              type: "done",
              status: job.status,
              resultSummary: job.result_summary,
              errorCode: job.error_code,
              errorMessage: job.error_message,
            });
            clearInterval(interval);
            controller.close();
          }
        } catch (err) {
          // 忽略查询错误，继续轮询
        }
      }, 500);

      // 客户端断开时清理
      req.signal.addEventListener("abort", () => {
        clearInterval(interval);
        controller.close();
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
