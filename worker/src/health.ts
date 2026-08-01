// worker/src/health.ts
// hono 健康端点，监听 3001

import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { pool, getBoss } from "./db.ts";

export async function startHealthServer(): Promise<void> {
  const app = new Hono();

  app.get("/health", async (c) => {
    let dbOk = false;
    let bossOk = false;

    try {
      await pool.query("SELECT 1");
      dbOk = true;
    } catch {
      // db 不可达
    }

    try {
      const boss = await getBoss();
      await boss.getQueues();
      bossOk = true;
    } catch {
      // boss 不可用
    }

    const status = dbOk && bossOk ? "ok" : "degraded";
    const httpStatus = status === "ok" ? 200 : 503;
    return c.json({ status, db: dbOk, boss: bossOk }, httpStatus);
  });

  serve({ fetch: app.fetch, port: 3001 }, (info) => {
    console.log(`[worker] health server listening on http://localhost:${info.port}`);
  });
}
