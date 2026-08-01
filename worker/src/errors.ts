// worker/src/errors.ts
// 错误分类：把底层异常映射为人话错误信息

export type ErrorSource = "erp" | "llm" | "unknown";

export interface ClassifiedError {
  error_code: string;
  error_message: string;
  error_detail: string;
}

export function classifyError(err: unknown, source: ErrorSource = "unknown"): ClassifiedError {
  const msg = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack ?? msg : msg;

  // ECONNREFUSED → ERP 不可达
  if (msg.includes("ECONNREFUSED") || msg.includes("fetch failed")) {
    if (source === "erp" || msg.includes("8081") || msg.includes("8080")) {
      return {
        error_code: "ERP_UNREACHABLE",
        error_message: "ERP 服务不可达，请联系 IT 启动 qiheng 容器",
        error_detail: stack,
      };
    }
  }

  // 401 → 认证失败
  if (msg.includes("401") || msg.toLowerCase().includes("unauthorized") || msg.toLowerCase().includes("insufficient_scope")) {
    if (source === "erp") {
      return {
        error_code: "ERP_AUTH_FAILED",
        error_message: "ERP API Key 无效或权限不足，请在配置页检查",
        error_detail: stack,
      };
    }
    if (source === "llm") {
      return {
        error_code: "LLM_AUTH_FAILED",
        error_message: "LLM API Key 无效，请在配置页检查",
        error_detail: stack,
      };
    }
  }

  // 429 → 限流
  if (msg.includes("429") || msg.toLowerCase().includes("rate limit") || msg.toLowerCase().includes("too many requests")) {
    return {
      error_code: "LLM_RATE_LIMIT",
      error_message: "LLM 限流，请稍后重试",
      error_detail: stack,
    };
  }

  // 兜底
  return {
    error_code: "INTERNAL",
    error_message: "系统内部错误，详情见日志",
    error_detail: stack,
  };
}
