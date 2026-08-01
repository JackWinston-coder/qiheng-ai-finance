// web/app/(dashboard)/page.tsx
"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";

interface Claim {
  id: string;
  employee_name: string;
  department: string;
  total_amount_fen: number;
  expense_types: string[];
  reviewed: boolean;
}

interface JobSummary {
  id: string;
  type: string;
  status: string;
  progress: number;
  progress_detail: any;
  user_display_name: string;
  created_at: string;
}

export default function HomePage() {
  const [claims, setClaims] = useState<Claim[]>([]);
  const [search, setSearch] = useState("");
  const [filterReviewed, setFilterReviewed] = useState<string>("");
  const [recentJobs, setRecentJobs] = useState<JobSummary[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadClaims = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (filterReviewed) params.set("reviewed", filterReviewed);
    if (search) params.set("search", search);
    const res = await fetch(`/api/claims?${params}`);
    const data = await res.json();
    setClaims(data.claims || []);
    setLoading(false);
  }, [filterReviewed, search]);

  const loadJobs = useCallback(async () => {
    const res = await fetch("/api/jobs");
    const data = await res.json();
    setRecentJobs((data.jobs || []).slice(0, 5));
  }, []);

  useEffect(() => {
    loadClaims();
    loadJobs();
  }, [loadClaims, loadJobs]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const res = await fetch("/api/claims", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        alert(data.error || "刷新失败");
        return;
      }
      await loadClaims();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* 报销单列表 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>报销单列表</CardTitle>
          <Button variant="outline" size="sm" onClick={handleRefresh} disabled={refreshing}>
            {refreshing ? "刷新中..." : "刷新列表"}
          </Button>
        </CardHeader>
        <CardContent>
          <div className="flex gap-2 mb-4 items-center">
            <select
              value={filterReviewed}
              onChange={(e) => setFilterReviewed(e.target.value)}
              className="border rounded px-2 py-1 text-sm"
            >
              <option value="">全部</option>
              <option value="true">已审</option>
              <option value="false">未审</option>
            </select>
            <Input
              placeholder="搜索单号 BX-____"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-xs"
            />
          </div>

          {/* 框内滚动表格 */}
          <div className="max-h-[460px] overflow-y-auto border rounded">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-background z-10">
                <tr className="border-b text-left">
                  <th className="p-2">单号</th>
                  <th className="p-2">员工</th>
                  <th className="p-2">费用类型</th>
                  <th className="p-2">金额</th>
                  <th className="p-2">状态</th>
                </tr>
              </thead>
              <tbody>
                {claims.map((c) => (
                  <tr key={c.id} className="border-b hover:bg-accent">
                    <td className="p-2 font-mono">{c.id}</td>
                    <td className="p-2">{c.employee_name || "-"}</td>
                    <td className="p-2">{(c.expense_types || []).join(", ") || "-"}</td>
                    <td className="p-2">¥{(c.total_amount_fen / 100).toFixed(2)}</td>
                    <td className="p-2">
                      <span className={c.reviewed ? "text-green-600" : "text-muted-foreground"}>
                        {c.reviewed ? "已审" : "未审"}
                      </span>
                    </td>
                  </tr>
                ))}
                {claims.length === 0 && !loading && (
                  <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">暂无数据，点「刷新列表」拉取</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 最近任务 */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>最近任务</CardTitle>
          <Link href="/jobs"><Button variant="ghost" size="sm">查看全部</Button></Link>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {recentJobs.map((j) => (
              <Link key={j.id} href={`/jobs/${j.id}`} className="block p-2 border rounded hover:bg-accent text-sm">
                <div className="flex justify-between">
                  <span>#{j.id.slice(0, 8)} {j.type === "RUN" ? "审核" : "评测"}</span>
                  <span className="text-muted-foreground">{j.status} {j.progress}%</span>
                </div>
                <div className="text-xs text-muted-foreground">{j.user_display_name} · {new Date(j.created_at).toLocaleString("zh-CN")}</div>
              </Link>
            ))}
            {recentJobs.length === 0 && <p className="text-sm text-muted-foreground">暂无任务</p>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
