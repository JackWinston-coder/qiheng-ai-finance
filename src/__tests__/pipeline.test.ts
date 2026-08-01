/** pipeline.ts 改造测试 — 验证 options 对象签名和 onProgress 回调 */
import { describe, it, expect, vi } from "vitest";
import type { PipelineOptions, PipelineProgress } from "../pipeline.ts";

describe("PipelineOptions 类型", () => {
  it("支持空 options（全量默认行为）", () => {
    const opts: PipelineOptions = {};
    expect(opts.skipM4).toBeUndefined();
    expect(opts.claimIds).toBeUndefined();
    expect(opts.onProgress).toBeUndefined();
  });

  it("支持完整 options", () => {
    const onProgress = vi.fn();
    const opts: PipelineOptions = {
      skipM4: true,
      bankPath: "/tmp/bank.csv",
      force: true,
      claimIds: ["BX-001", "BX-002"],
      onProgress,
    };
    expect(opts.skipM4).toBe(true);
    expect(opts.force).toBe(true);
    expect(opts.claimIds).toEqual(["BX-001", "BX-002"]);
    expect(opts.onProgress).toBe(onProgress);
  });
});

describe("PipelineProgress 契约", () => {
  it("M2 阶段包含 detail", () => {
    const p: PipelineProgress = {
      phase: "M2",
      current: 120,
      total: 300,
      detail: { approve: 60, reject: 50, flag: 10 },
    };
    expect(p.phase).toBe("M2");
    expect(p.detail?.approve).toBe(60);
  });

  it("INIT 阶段无 detail", () => {
    const p: PipelineProgress = {
      phase: "INIT",
      current: 1,
      total: 4,
    };
    expect(p.detail).toBeUndefined();
  });
});
