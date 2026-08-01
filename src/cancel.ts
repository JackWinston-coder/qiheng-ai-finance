/** 任务取消支持 — 协作式取消检查点 */

export class JobCancelledError extends Error {
  constructor(public readonly jobId: string) {
    super(`任务已被取消: ${jobId}`);
    this.name = "JobCancelledError";
  }
}

/**
 * 取消检查器：定期查 jobs.status，若为 CANCELING 则抛 JobCancelledError。
 * 由 worker handler 注入，pipeline 在关键节点调用 check()。
 */
export class CancelChecker {
  private lastCheck = 0;
  private readonly intervalMs: number;

  constructor(
    private readonly queryStatus: () => Promise<string>,
    intervalMs = 3000,
  ) {
    this.intervalMs = intervalMs;
  }

  /** 检查是否被取消；被取消则抛 JobCancelledError */
  async check(): Promise<void> {
    const now = Date.now();
    if (now - this.lastCheck < this.intervalMs) return;
    this.lastCheck = now;
    const status = await this.queryStatus();
    if (status === "CANCELING") {
      throw new JobCancelledError("(见上下文)");
    }
  }
}
