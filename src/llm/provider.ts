/** LLM Provider 接口 — 抽象掉不同模型厂商的调用差异 */

import type { OCExtraction } from "../types/models.ts";

export interface LlmProvider {
  /** 提供商标识，写入 submission.json 的 aiModels */
  readonly provider: string;
  /** 模型标识 */
  readonly model: string;

  /**
   * 从发票图片中提取结构化字段。
   * 实现可以是 Anthropic tool_use、OpenAI function calling 或任何其他协议。
   */
  extractInvoice(imageBytes: Buffer, mimeType: string): Promise<OCExtraction>;
}
