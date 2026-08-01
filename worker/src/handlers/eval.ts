// worker/src/handlers/eval.ts
// EVAL 任务处理：调 runEval，写 evalAccuracy 到 result_summary

import { pool } from "../db.ts";
import { loadConfig } from "../../../src/config.ts";
import { runEval } from "../../../src/eval.ts";
import { createProgressWriter, clearProgressWriter } from "../progress.ts";
import { classifyError } from "../errors.ts";
import { CancelChecker, JobCancelledError } from "../../../src/cancel.ts";

export async function handleEvalJob(jobId: string): Promise<void> {
  // 1. 标记 RUNNING
  await pool.query(
    `UPDATE jobs SET status = 'RUNNING', started_at = now() WHERE id = $1`,
    [jobId],
  );

  const progressWriter = createProgressWriter(jobId);

  // 取消检查器
  const cancelChecker = new CancelChecker(async () => {
    const res = await pool.query("SELECT status FROM jobs WHERE id = $1", [jobId]);
    return res.rows[0]?.status ?? "";
  });

  try {
    // 2. 加载 config
    const config = loadConfig(".env");

    // 3. 调 runEval（eval 内部不走 onProgress，简单设进度）
    progressWriter({ phase: "INIT", current: 1, total: 4 });

    const evalResult = await runEval(config, undefined, cancelChecker);

    progressWriter({ phase: "DONE", current: 1, total: 1 });

    // 4. 写 result_summary + COMPLETED
    const summary = {
      evalAccuracy: evalResult.extractionAccuracy,
      testSetSize: evalResult.testSetSize,
      notes: evalResult.notes,
    };
    await pool.query(
      `UPDATE jobs
       SET status = 'COMPLETED', result_summary = $1, progress = 100, completed_at = now()
       WHERE id = $2`,
      [JSON.stringify(summary), jobId],
    );

    console.log(`[eval] job ${jobId} 完成: accuracy=${evalResult.extractionAccuracy}, size=${evalResult.testSetSize}`);
  } catch (err) {
    if (err instanceof JobCancelledError) {
      await pool.query(
        `UPDATE jobs SET status = 'CANCELED', completed_at = now() WHERE id = $1`,
        [jobId],
      );
      console.log(`[eval] job ${jobId} 已取消`);
      return;
    }
    const classified = classifyError(err);
    await pool.query(
      `UPDATE jobs
       SET status = 'FAILED', error_code = $1, error_message = $2, error_detail = $3, completed_at = now()
       WHERE id = $4`,
      [classified.error_code, classified.error_message, classified.error_detail, jobId],
    );
    console.error(`[eval] job ${jobId} 失败:`, classified.error_code);
  } finally {
    clearProgressWriter(jobId);
  }
}
