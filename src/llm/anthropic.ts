/** Anthropic Provider — 通过 tool_use 实现发票 OCR */

import Anthropic from "@anthropic-ai/sdk";
import type { LlmProvider } from "./provider.ts";
import type { OCExtraction } from "../types/models.ts";
import { computeOcrConfidence } from "../ocr.ts";

// ── 提取字段 ────────────────────────────────────────────────

const SYSTEM_PROMPT = [
  "你是一个发票 OCR 助手。你的任务是从用户提供的中国发票/收据图片中提取关键的票面信息。",
  "",
  "要求：",
  "- 所有金额统一转换为「分」为单位（元 × 100），只返回整数（如 1234.56 元 → 123456）。",
  "- 日期统一转换为 YYYY-MM-DD 格式。",
  "- 如果一个字段在图片中无法找到，将其设为空字符串 \"\"，不要编造。",
  "- 发票代码（invoice_code）和发票号码（invoice_no）务必从图片原始文字提取，不要混淆。",
].join("\n");

const TOOL = {
  name: "extract_invoice",
  description: "提取中国发票/收据中的关键票面字段",
  input_schema: {
    type: "object" as const,
    properties: {
      buyer_name: { type: "string", description: "购买方名称" },
      buyer_tax_no: { type: "string", description: "购买方纳税人识别号" },
      total_fen: { type: "integer", description: "价税合计金额（分），元 × 100" },
      invoice_code: { type: "string", description: "发票代码" },
      invoice_no: { type: "string", description: "发票号码" },
      issued_on: { type: "string", description: "开票日期 YYYY-MM-DD" },
      confidence: {
        type: "integer",
        minimum: 0,
        maximum: 100,
        description: "你对本次提取结果的总体置信度：100=完全确定，0=纯猜测。基于图片清晰度、字迹可辨程度、水印/遮挡/破损等因素综合评估。"
      },
    },
    required: [
      "buyer_name", "buyer_tax_no", "total_fen",
      "invoice_code", "invoice_no", "issued_on", "confidence",
    ],
  },
};

// ── 工具函数 ────────────────────────────────────────────────

interface RawInput {
  buyer_name?: string; buyer_tax_no?: string;
  total_fen?: number | string; invoice_code?: string;
  invoice_no?: string; issued_on?: string;
  confidence?: number;
}

function mapToExtraction(raw: RawInput, rawResponse: string): OCExtraction {
  const e: OCExtraction = {
    buyerName: raw.buyer_name && raw.buyer_name !== "" ? raw.buyer_name : null,
    buyerTaxNo: raw.buyer_tax_no && raw.buyer_tax_no !== "" ? raw.buyer_tax_no : null,
    totalFen: typeof raw.total_fen === "number" ? Math.round(raw.total_fen)
      : (typeof raw.total_fen === "string" && raw.total_fen.trim() !== "" ? Math.round(Number(raw.total_fen) || 0) : null),
    invoiceCode: raw.invoice_code && raw.invoice_code !== "" ? raw.invoice_code : null,
    invoiceNo: raw.invoice_no && raw.invoice_no !== "" ? raw.invoice_no : null,
    issuedOn: raw.issued_on && raw.issued_on !== "" ? raw.issued_on : null,
    confidence: 0,
    llmConfidence: typeof raw.confidence === "number" ? raw.confidence : undefined,
    rawResponse,
  };
  e.confidence = computeOcrConfidence(e).score;
  return e;
}

// ── Provider ────────────────────────────────────────────────

export function createAnthropicProvider(apiKey: string, model?: string): LlmProvider {
  const anthropicModel = model ?? "claude-sonnet-5-20251001";
  const client = new Anthropic({ apiKey });

  return {
    provider: "Anthropic",
    model: anthropicModel,

    async extractInvoice(imageBytes, mimeType) {
      let rawJson = "";
      try {
        const res = await client.messages.create({
          model: anthropicModel,
          max_tokens: 1024,
          system: SYSTEM_PROMPT,
          messages: [{
            role: "user",
            content: [
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
                  data: imageBytes.toString("base64"),
                },
              },
              { type: "text", text: "请提取这张发票/收据上的关键信息。" },
            ],
          }],
          tools: [TOOL],
          tool_choice: { type: "tool", name: "extract_invoice" },
        });

        rawJson = JSON.stringify(res.content);

        for (const block of res.content) {
          if (block.type === "tool_use" && block.name === "extract_invoice") {
            return mapToExtraction(block.input as RawInput, rawJson);
          }
        }
      } catch (err) {
        return {
          buyerName: null, buyerTaxNo: null, totalFen: null,
          invoiceCode: null, invoiceNo: null, issuedOn: null,
          confidence: 0,
          rawResponse: err instanceof Error ? err.message : String(err),
        };
      }

      return { buyerName: null, buyerTaxNo: null, totalFen: null, invoiceCode: null, invoiceNo: null, issuedOn: null, confidence: 0, rawResponse: rawJson };
    },
  };
}
