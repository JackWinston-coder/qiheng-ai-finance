// worker/src/progress.ts
// onProgress 节流写 PG（500ms 内多次回调只写一次，取最新值）

import { pool } from "./db.ts";
import type { PipelineProgress } from "../../src/pipeline.ts";

interface ThrottledWriter {
  lastWrite: number;
  pending: PipelineProgress | null;
  timer: NodeJS.Timeout | null;
}

const writers = new Map<string, ThrottledWriter>();

/** 计算百分比进度 */
function calcPercent(p: PipelineProgress): number {
  if (p.phase === "INIT") return 5;
  if (p.phase === "M3") return 10;
  if (p.phase === "M2") {
    if (p.total === 0) return 15;
    return Math.min(90, 15 + Math.floor((p.current / p.total) * 75));
  }
  if (p.phase === "M4") return 95;
  if (p.phase === "DONE") return 100;
  return 0;
}

/** 创建节流进度写入器 */
export function createProgressWriter(jobId: string) {
  return (p: PipelineProgress) => {
    let writer = writers.get(jobId);
    if (!writer) {
      writer = { lastWrite: 0, pending: null, timer: null };
      writers.set(jobId, writer);
    }
    writer.pending = p;

    const now = Date.now();
    if (now - writer.lastWrite >= 500) {
      // 直接写
      writer.lastWrite = now;
      flushToDb(jobId, writer.pending);
      writer.pending = null;
    } else if (!writer.timer) {
      // 安排延迟写
      writer.timer = setTimeout(() => {
        if (writer && writer.pending) {
          writer.lastWrite = Date.now();
          flushToDb(jobId, writer.pending);
          writer.pending = null;
        }
        if (writer) writer.timer = null;
      }, 500);
    }
  };
}

/** 实际写 PG */
async function flushToDb(jobId: string, p: PipelineProgress) {
  try {
    const percent = calcPercent(p);
    await pool.query(
      `UPDATE jobs SET progress = $1, progress_detail = $2 WHERE id = $3`,
      [percent, JSON.stringify(p), jobId],
    );
  } catch (err) {
    console.error(`[progress] 写 PG 失败 job=${jobId}:`, err);
  }
}

/** 清理 writer（任务结束时调用） */
export function clearProgressWriter(jobId: string) {
  const writer = writers.get(jobId);
  if (writer?.timer) clearTimeout(writer.timer);
  writers.delete(jobId);
}
