import { describe, it, expect } from "vitest";
import { createSession, parseSession, type Session } from "../lib/auth";

describe("session", () => {
  it("createSession 生成字符串", () => {
    const s: Session = { userId: "uuid-1", displayName: "周晓", mustChange: false, exp: Date.now() + 86400000 };
    const token = createSession(s);
    expect(typeof token).toBe("string");
    expect(token.length).toBeGreaterThan(0);
  });

  it("parseSession 解析回来", () => {
    const s: Session = { userId: "uuid-1", displayName: "周晓", mustChange: false, exp: Date.now() + 86400000 };
    const token = createSession(s);
    const parsed = parseSession(token);
    expect(parsed?.userId).toBe("uuid-1");
    expect(parsed?.displayName).toBe("周晓");
  });

  it("过期 session 返回 null", () => {
    const s: Session = { userId: "uuid-1", displayName: "周晓", mustChange: false, exp: Date.now() - 1000 };
    const token = createSession(s);
    const parsed = parseSession(token);
    expect(parsed).toBeNull();
  });

  it("无效 token 返回 null", () => {
    const parsed = parseSession("invalid-token");
    expect(parsed).toBeNull();
  });
});
