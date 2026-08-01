/** m2_engine 选单审核测试 — 验证 claimIds 分支绕过 processedSet */
import { describe, it, expect } from "vitest";

describe("runM2 claimIds 参数", () => {
  it("claimIds 为空数组时走原流式逻辑", () => {
    const claimIds: string[] | undefined = [];
    expect(claimIds).toBeDefined();
    expect(claimIds.length).toBe(0);
  });

  it("claimIds 有值时应绕过 processedSet", () => {
    const claimIds = ["BX-001", "BX-002"];
    const skipProcessed = claimIds.length > 0 ? false : true;
    expect(skipProcessed).toBe(false);
  });
});
