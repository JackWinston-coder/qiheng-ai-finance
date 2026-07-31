/** M2 并发处理测试 */

import { describe, it, expect, vi } from "vitest";
import { runConcurrently } from "../m2_engine.ts";

describe("runConcurrently", () => {
  it("processes all items", async () => {
    const items = [10, 20, 30, 40, 50];
    const processed: number[] = [];

    const results = await runConcurrently(items, 2, async (n) => {
      processed.push(n);
      return n * 2;
    });

    expect(processed.sort((a, b) => a - b)).toEqual(items);
    expect(results).toEqual([20, 40, 60, 80, 100]);
  });

  it("preserves result order matching input order", async () => {
    const items = [3, 1, 2];
    const seen: number[] = [];

    const results = await runConcurrently(items, 2, async (n) => {
      // 人为制造乱序完成: 值越大延迟越短
      await new Promise((r) => setTimeout(r, n === 3 ? 30 : 5));
      seen.push(n);
      return n * 10;
    });

    // 结果顺序必须与输入顺序一致
    expect(results).toEqual([30, 10, 20]);
    // 最小的值（1,2）先完成 → 证实并发（顺序可能 [1,2] 或 [2,1]）
    expect(new Set(seen)).toEqual(new Set([1, 2, 3]));
    expect(seen.length).toBe(3);
    // 3 应该是最后一个（延迟最长）
    expect(seen[2]).toBe(3);
  });

  it("respects concurrency limit", async () => {
    let concurrent = 0;
    let maxConcurrent = 0;
    const items = Array.from({ length: 8 }, (_, i) => i);

    await runConcurrently(items, 3, async () => {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      // 短延迟确保足够竞争窗口
      await new Promise((r) => setTimeout(r, 5));
      concurrent--;
    });

    expect(maxConcurrent).toBeLessThanOrEqual(3);
    expect(maxConcurrent).toBeGreaterThanOrEqual(2); // 至少有一定并发
  });

  it("handles errors without affecting other items", async () => {
    const items = [1, 2, 3, 4];
    const failOn = new Set([2]);

    const errors: string[] = [];
    const results = await runConcurrently(items, 2, async (n) => {
      if (failOn.has(n)) {
        throw new Error(`fail:${n}`);
      }
      return n * 10;
    }, (err) => errors.push(err.message));

    // 3 项成功
    const succeeded = results.filter((r) => r !== null);
    expect(succeeded.sort()).toEqual([10, 30, 40]);

    // 失败的 item 返回 null
    expect(results[1]).toBeNull();
    expect(errors).toContain("fail:2");
  });

  it("handles empty array", async () => {
    const results = await runConcurrently([], 5, async () => 1);
    expect(results).toEqual([]);
  });

  it("single item works", async () => {
    const results = await runConcurrently([42], 5, async (n) => n * 2);
    expect(results).toEqual([84]);
  });
});
