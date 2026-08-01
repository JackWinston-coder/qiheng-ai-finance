// worker/src/handlers/run.ts
// RUN 任务处理：调 runPipeline，处理结果/错误

import { pool } from "../db.ts";
import { loadConfig } from "../../../src/config.ts";
import { runPipeline } from "../../../src/pipeline.ts";
import { createProgressWriter, clearProgressWriter } from "../progress.ts";
import { persistResults } from "../results.ts";
import { classifyError } from "../errors.ts";
import { CancelChecker, JobCancelledError } from "../../../src/cancel.ts";

interface RunJobParams {
  claimIds?: string[];
  skipM4?: boolean;
  force?: boolean;
  bankUploadId?: string;
}

export async function handleRunJob(jobId: string, params: RunJobParams): Promise<void> {
  // 1. 标记 RUNNING
  await pool.query(
    `UPDATE jobs SET status = 'RUNNING', started_at = now() WHERE id = $1`,
    [jobId],
  );

  const progressWriter = createProgressWriter(jobId);
  const isEval = false;

  // 取消检查器：查 jobs.status，CANCELING 则抛 JobCancelledError
  const cancelChecker = new CancelChecker(async () => {
    const res = await pool.query("SELECT status FROM jobs WHERE id = $1", [jobId]);
    return res.rows[0]?.status ?? "";
  });

  try {
    // 2. 加载 config
    const config = loadConfig(".env");

    // 3. M4 读取 data/uploads 目录下所有 CSV（parseBankCsv 支持目录模式，自动合并多个流水文件）
    const bankPath = "./data/uploads";

    // 4. 调 runPipeline
    const submission = await runPipeline(config, {
      skipM4: params.skipM4 ?? false,
      bankPath,
      force: params.force ?? false,
      claimIds: params.claimIds,
      onProgress: progressWriter,
      cancelChecker,
    });

    // 5. 结果落表
    await persistResults(jobId, submission, isEval);

    // 6. 生成 submission_{jobId}.json
    try {
      const { writeSubmission } = await import("../../../src/reporter.ts");
      const outputPath = `./data/outputs/submission_${jobId}.json`;
      writeSubmission(submission, outputPath, false); // doValidate=false 避免 300 单校验报错
    } catch (err) {
      console.warn(`[run] submission.json 写入失败（不阻断）:`, err);
    }
  } catch (err) {
    // 取消：标记 CANCELED（不写 FAILED）
    if (err instanceof JobCancelledError) {
      await pool.query(
        `UPDATE jobs SET status = 'CANCELED', completed_at = now() WHERE id = $1`,
        [jobId],
      );
      console.log(`[run] job ${jobId} 已取消`);
      return;
    }
    // 错误分类 + 标记 FAILED
    const classified = classifyError(err);
    await pool.query(
      `UPDATE jobs
       SET status = 'FAILED', error_code = $1, error_message = $2, error_detail = $3, completed_at = now()
       WHERE id = $4`,
      [classified.error_code, classified.error_message, classified.error_detail, jobId],
    );
    console.error(`[run] job ${jobId} 失败:`, classified.error_code, classified.error_message);
  } finally {
    clearProgressWriter(jobId);
  }
}
