// web/app/(dashboard)/eval/page.tsx
"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function EvalPage() {
  const router = useRouter();
  const [evals, setEvals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/eval");
    const data = await res.json();
    setEvals(data.evals || []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleRun() {
    setRunning(true);
    try {
      const res = await fetch("/api/eval", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "触发失败");
        return;
      }
      router.push(`/jobs/${data.jobId}`);
    } finally {
      setRunning(false);
    }
  }

  const lastEval = evals.find((e) => e.status === "COMPLETED");

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>自建评测</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">测试集: tests/fixtures/public-sample-labels.json (30 单)</p>

          {lastEval && (
            <div className="border rounded p-4">
              <h3 className="font-medium mb-2">上次评测结果</h3>
              <p className="text-sm">准确率: <span className="font-mono font-bold text-green-600">{((lastEval.result_summary?.evalAccuracy ?? 0) * 100).toFixed(1)}%</span></p>
              <p className="text-xs text-muted-foreground">{lastEval.user_display_name} · {new Date(lastEval.completed_at).toLocaleString("zh-CN")}</p>
            </div>
          )}

          <Button onClick={handleRun} disabled={running}>
            {running ? "触发中..." : "运行评测"}
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>评测历史</CardTitle></CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="p-2">任务</th>
                <th className="p-2">准确率</th>
                <th className="p-2">状态</th>
                <th className="p-2">发起人</th>
                <th className="p-2">时间</th>
              </tr>
            </thead>
            <tbody>
              {evals.map((e) => (
                <tr key={e.id} className="border-b">
                  <td className="p-2 font-mono">#{e.id.slice(0, 8)}</td>
                  <td className="p-2">
                    {e.result_summary?.evalAccuracy != null
                      ? `${(e.result_summary.evalAccuracy * 100).toFixed(1)}%`
                      : "-"}
                  </td>
                  <td className="p-2">{e.status}</td>
                  <td className="p-2">{e.user_display_name}</td>
                  <td className="p-2">{new Date(e.created_at).toLocaleString("zh-CN")}</td>
                </tr>
              ))}
              {evals.length === 0 && !loading && (
                <tr><td colSpan={5} className="p-4 text-center text-muted-foreground">暂无评测</td></tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
