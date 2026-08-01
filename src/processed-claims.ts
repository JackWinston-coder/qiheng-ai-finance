/** 已处理报销单清单 — 防止重跑时重复处理（消耗 LLM 费用）
 *
 * 用法：
 *   const set = loadProcessedSet();        // 启动时加载
 *   if (set.has(claimId)) return skip;    // 处理前查
 *   set.add(claimId);                     // submitReview 成功后追加
 *   saveProcessedSet(set);                 // 定期落盘 checkpoint
 *
 * 文件格式：JSON 字符串数组（claimId 列表）
 *   ["BX-000001", "BX-000002", ...]
 */

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import { resolve, dirname } from "path";

/** 默认清单文件路径（相对项目根目录） */
export const DEFAULT_PROCESSED_PATH = "data/processed-claims.json";

/**
 * 加载已处理报销单 ID 集合。
 * 文件不存在时返回空集合（首次运行）。
 * 文件损坏时打印警告并返回空集合（不阻断主流程）。
 */
export function loadProcessedSet(path?: string): Set<string> {
  const p = path ?? DEFAULT_PROCESSED_PATH;
  if (!existsSync(p)) return new Set();
  try {
    const arr = JSON.parse(readFileSync(p, "utf-8")) as string[];
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.filter((x) => typeof x === "string"));
  } catch {
    console.warn(`[processed] 已处理清单文件损坏，忽略：${p}`);
    return new Set();
  }
}

/**
 * 落盘已处理报销单 ID 集合。
 * 自动创建父目录。
 */
export function saveProcessedSet(set: Set<string>, path?: string): void {
  const p = path ?? DEFAULT_PROCESSED_PATH;
  mkdirSync(dirname(resolve(p)), { recursive: true });
  writeFileSync(p, JSON.stringify([...set], null, 2), "utf-8");
}
