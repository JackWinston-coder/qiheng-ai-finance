// worker/src/index.ts
// worker 进程入口：启动 PgBoss 消费 + hono 健康端点

import { getBoss, closeDb } from "./db.ts";
import { startHealthServer } from "./health.ts";
import { handleRunJob } from "./handlers/run.ts";
import { handleEvalJob } from "./handlers/eval.ts";
import type PgBoss from "pg-boss";

const RUN_QUEUE = "run-queue";
const EVAL_QUEUE = "eval-queue";

async function main() {
  console.log("[worker] 启动中...");

  // 1. 启动健康端点
  await startHealthServer();

  // 2. 启动 PgBoss
  const boss = await getBoss();

  // 3. 创建队列（幂等）
  await boss.createQueue(RUN_QUEUE);
  await boss.createQueue(EVAL_QUEUE);

  // 4. 订阅 RUN 队列（handler 收到的是 job 数组）
  await boss.work(RUN_QUEUE, async (jobs: PgBoss.Job<{ jobId: string; params: any }>[]) => {
    for (const job of jobs) {
      const data = job.data;
      console.log(`[worker] 收到 RUN 任务: our_job_id=${data.jobId}`);
      await handleRunJob(data.jobId, data.params);
    }
  });

  // 5. 订阅 EVAL 队列
  await boss.work(EVAL_QUEUE, async (jobs: PgBoss.Job<{ jobId: string }>[]) => {
    for (const job of jobs) {
      const data = job.data;
      console.log(`[worker] 收到 EVAL 任务: our_job_id=${data.jobId}`);
      await handleEvalJob(data.jobId);
    }
  });

  console.log("[worker] 就绪，等待任务...");

  // 优雅关闭
  process.on("SIGTERM", async () => {
    console.log("[worker] 收到 SIGTERM，关闭中...");
    await closeDb();
    process.exit(0);
  });
  process.on("SIGINT", async () => {
    console.log("[worker] 收到 SIGINT，关闭中...");
    await closeDb();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("[worker] 启动失败:", err);
  process.exit(1);
});
