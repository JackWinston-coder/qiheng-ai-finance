import { describe, it, expect } from "vitest";
import { maskKey } from "../lib/env";

describe("maskKey", () => {
  it("空 key 返回空", () => {
    expect(maskKey("")).toBe("");
  });

  it("短 key（<10 字符）全掩码", () => {
    expect(maskKey("sk-short")).toBe("sk-***");
  });

  it("长 key 显示前3后3", () => {
    expect(maskKey("sk-ant-abc123def456")).toBe("sk-a***456");
  });
});
