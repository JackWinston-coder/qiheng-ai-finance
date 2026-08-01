// web/app/(dashboard)/invoices/page.tsx
"use client";

import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";

export default function InvoicesPage() {
  const [duplicates, setDuplicates] = useState<any[]>([]);
  const [issues, setIssues] = useState<any[]>([]);
  const [totalIssues, setTotalIssues] = useState(0);
  const [page, setPage] = useState(1);
  const [issueFilter, setIssueFilter] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      setLoading(true);
      const params = new URLSearchParams();
      if (issueFilter) params.set("issue", issueFilter);
      params.set("page", String(page));
      const res = await fetch(`/api/invoices?${params}`);
      const data = await res.json();
      setDuplicates(data.duplicates || []);
      setIssues(data.issues || []);
      setTotalIssues(data.totalIssues || 0);
      setLoading(false);
    }
    load();
  }, [issueFilter, page]);

  const pageSize = 50;
  const totalPages = Math.ceil(totalIssues / pageSize);

  return (
    <Card>
      <CardHeader><CardTitle>发票稽核（M3）</CardTitle></CardHeader>
      <CardContent>
        <Tabs defaultValue="duplicates">
          <TabsList>
            <TabsTrigger value="duplicates">重复发票组（{duplicates.length}）</TabsTrigger>
            <TabsTrigger value="issues">票面问题（{totalIssues}）</TabsTrigger>
          </TabsList>

          <TabsContent value="duplicates">
            <table className="w-full text-sm mt-4">
              <thead>
                <tr className="border-b text-left">
                  <th className="p-2">发票代码</th>
                  <th className="p-2">发票号码</th>
                  <th className="p-2">涉及报销单</th>
                </tr>
              </thead>
              <tbody>
                {duplicates.map((d, i) => (
                  <tr key={i} className="border-b">
                    <td className="p-2 font-mono">{d.invoice_code}</td>
                    <td className="p-2 font-mono">{d.invoice_no}</td>
                    <td className="p-2 text-xs">{(d.claim_ids || []).join(", ")}</td>
                  </tr>
                ))}
                {duplicates.length === 0 && !loading && (
                  <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">暂无数据</td></tr>
                )}
              </tbody>
            </table>
          </TabsContent>

          <TabsContent value="issues">
            <div className="flex gap-2 my-4">
              <select value={issueFilter} onChange={(e) => { setIssueFilter(e.target.value); setPage(1); }} className="border rounded px-2 py-1 text-sm">
                <option value="">全部问题</option>
                <option value="TITLE_WRONG">抬头错误</option>
                <option value="TAXNO_WRONG">税号错误</option>
                <option value="TAX_RATE_WRONG">税率错误</option>
              </select>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="p-2">发票ID</th>
                  <th className="p-2">问题类型</th>
                  <th className="p-2">详情</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((i, idx) => (
                  <tr key={idx} className="border-b">
                    <td className="p-2 font-mono">{i.invoice_id}</td>
                    <td className="p-2">{i.issue}</td>
                    <td className="p-2 text-xs">{i.detail || "-"}</td>
                  </tr>
                ))}
                {issues.length === 0 && !loading && (
                  <tr><td colSpan={3} className="p-4 text-center text-muted-foreground">暂无数据</td></tr>
                )}
              </tbody>
            </table>
            {totalPages > 1 && (
              <div className="flex justify-center gap-2 mt-4">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
                <span className="text-sm py-1">{page} / {totalPages}</span>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>下一页</Button>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
