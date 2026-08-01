// web/lib/pgboss.ts
// web 侧 PgBoss — 仅入队（不消费）

import PgBoss from "pg-boss";

declare global {
  // eslint-disable-next-line no-var
  var __pgBoss: PgBoss | undefined;
}

async function getBoss(): Promise<PgBoss> {
  if (globalThis.__pgBoss) return globalThis.__pgBoss;

  const boss = new PgBoss({ connectionString: process.env.DATABASE_URL! });
  await boss.start();
  globalThis.__pgBoss = boss;

  // 创建队列（幂等）
  await boss.createQueue("run-queue");
  await boss.createQueue("eval-queue");

  return boss;
}

/**
 * Job 选项：expireIn 调大到 2 小时（M2 跑 300 单 + OCR 远超默认 15 分钟），
 * retryLimit=0 关闭重投递（避免超时后从头重跑导致结果丢失/重复回写 ERP）。
 */
const JOB_OPTIONS = { expireIn: "2 hours", retryLimit: 0 } as const;

/** 入队 RUN 任务 */
export async function enqueueRunJob(jobId: string, params: {
  claimIds?: string[];
  skipM4?: boolean;
  force?: boolean;
  bankUploadId?: string;
}): Promise<void> {
  const boss = await getBoss();
  await boss.send("run-queue", { jobId, params } as any, JOB_OPTIONS);
}

/** 入队 EVAL 任务 */
export async function enqueueEvalJob(jobId: string): Promise<void> {
  const boss = await getBoss();
  await boss.send("eval-queue", { jobId } as any, JOB_OPTIONS);
}
