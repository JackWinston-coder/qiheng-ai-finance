// worker/src/db.ts
// PG 连接池 + PgBoss 实例（单例）
// 注意：pool 构造时不连接（pg.Pool 惰性连接），DATABASE_URL 校验延迟到 getBoss()

import pg from "pg";
import PgBoss from "pg-boss";
import dotenv from "dotenv";

dotenv.config();

const connectionString = process.env.DATABASE_URL ?? "";

/** 共享 PG 连接池（worker 内所有查询用这个） */
export const pool = new pg.Pool({
  connectionString,
  max: 10,
});

/** PgBoss 实例（任务队列） */
let bossInstance: PgBoss | null = null;

export async function getBoss(): Promise<PgBoss> {
  if (bossInstance) return bossInstance;

  if (!connectionString) {
    throw new Error("DATABASE_URL 未设置");
  }

  bossInstance = new PgBoss({ connectionString });
  await bossInstance.start();
  console.log("[worker] PgBoss 已启动");
  return bossInstance;
}

/** 优雅关闭 */
export async function closeDb(): Promise<void> {
  if (bossInstance) {
    await bossInstance.stop();
    bossInstance = null;
  }
  await pool.end();
}
