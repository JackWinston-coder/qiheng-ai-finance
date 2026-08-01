// web/app/(dashboard)/bank/page.tsx
"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function BankPage() {
  const [matches, setMatches] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [uploads, setUploads] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);

  const loadResults = useCallback(async () => {
    const res = await fetch("/api/bank");
    const data = await res.json();
    setMatches(data.matches || []);
    setSummary(data.summary);
  }, []);

  const loadUploads = useCallback(async () => {
    const res = await fetch("/api/bank/uploads");
    const data = await res.json();
    setUploads(data.uploads || []);
  }, []);

  useEffect(() => {
    loadResults();
    loadUploads();
  }, [loadResults, loadUploads]);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/bank/uploads", { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "上传失败");
        return;
      }
      await loadUploads();
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("确认删除此文件？")) return;
    const res = await fetch(`/api/bank/uploads/${id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error || "删除失败");
      return;
    }
    await loadUploads();
  }

  return (
    <div className="space-y-4">
      {/* 对账结果 */}
      <Card>
        <CardHeader><CardTitle>银行对账（M4）</CardTitle></CardHeader>
        <CardContent>
          {summary ? (
            <p className="text-sm mb-4">
              最近一次对账: {summary.matches ?? 0} 笔匹配 / {summary.unidentified ?? 0} 未识别
            </p>
          ) : (
            <p className="text-sm text-muted-foreground mb-4">暂无对账结果</p>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="p-2">交易ID</th>
                <th className="p-2">应收单ID</th>
              </tr>
            </thead>
            <tbody>
              {matches.map((m, i) => (
                <tr key={i} className="border-b">
                  <td className="p-2 font-mono">{m.txn_id}</td>
                  <td className="p-2 text-xs">{(m.receivable_ids || []).join(", ")}</td>
                </tr>
              ))}
              {matches.length === 0 && (
                <tr><td colSpan={2} className="p-4 text-center text-muted-foreground">暂无匹配</td></tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* 流水文件管理 */}
      <Card>
        <CardHeader><CardTitle>流水文件管理</CardTitle></CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground mb-3">上传的 CSV 将全部参与 M4 对账，无需手动选择。</p>
          <div className="border-2 border-dashed rounded p-4 mb-4 text-center">
            <input type="file" accept=".csv" onChange={handleUpload} disabled={uploading} />
            <p className="text-xs text-muted-foreground mt-2">支持 .csv (GBK/UTF-8)</p>
          </div>

          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="p-2">文件名</th>
                <th className="p-2">大小</th>
                <th className="p-2">上传时间</th>
                <th className="p-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {uploads.map((u) => (
                <tr key={u.id} className="border-b">
                  <td className="p-2">{u.original_filename}</td>
                  <td className="p-2">{(u.size_bytes / 1024).toFixed(1)}KB</td>
                  <td className="p-2">{new Date(u.uploaded_at).toLocaleString("zh-CN")}</td>
                  <td className="p-2">
                    <Button variant="ghost" size="sm" onClick={() => handleDelete(u.id)}>删除</Button>
                  </td>
                </tr>
              ))}
              {uploads.length === 0 && (
                <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">暂无文件</td></tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
