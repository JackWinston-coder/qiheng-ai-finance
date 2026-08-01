// web/app/(dashboard)/settings/page.tsx
"use client";

import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function SettingsPage() {
  const [config, setConfig] = useState<any>(null);
  const [needsInit, setNeedsInit] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    async function load() {
      const res = await fetch("/api/settings");
      const data = await res.json();
      setConfig(data.config);
      setNeedsInit(data.needsInit);
    }
    load();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage("");

    const formData = new FormData(e.target as HTMLFormElement);
    const body: any = {};
    for (const [key, value] of formData.entries()) {
      body[key] = value;
    }

    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage(data.error || "保存失败");
        return;
      }
      setMessage(data.message || "保存成功");
      setNeedsInit(false);
      // 重新加载（Key 会显示掩码）
      const getRes = await fetch("/api/settings");
      const getData = await getRes.json();
      setConfig(getData.config);
    } finally {
      setSaving(false);
    }
  }

  if (!config) return <div className="text-center text-muted-foreground">加载中...</div>;

  return (
    <Card>
      <CardHeader><CardTitle>配置</CardTitle></CardHeader>
      <CardContent>
        {needsInit && (
          <div className="bg-red-50 border border-red-300 text-red-800 p-3 rounded mb-4 text-sm">
            首次使用，请配置 LLM 和 ERP API Key
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <h3 className="font-medium mb-2">LLM 配置</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label>Provider</Label>
                <select name="LLM_PROVIDER" defaultValue={config.LLM_PROVIDER} className="w-full border rounded px-2 py-1 text-sm">
                  <option value="anthropic">anthropic</option>
                  <option value="openai">openai</option>
                </select>
              </div>
              <div className="space-y-1">
                <Label>模型</Label>
                <Input name="LLM_MODEL" defaultValue={config.LLM_MODEL} />
              </div>
              <div className="space-y-1">
                <Label>API Key {config.LLM_API_KEY_SET && <span className="text-xs text-muted-foreground">(当前: {config.LLM_API_KEY})</span>}</Label>
                <Input name="LLM_API_KEY" type="password" placeholder={config.LLM_API_KEY_SET ? "留空不修改" : "必填"} />
              </div>
              <div className="space-y-1">
                <Label>Base URL</Label>
                <Input name="LLM_BASE_URL" defaultValue={config.LLM_BASE_URL} />
              </div>
            </div>
          </div>

          <div>
            <h3 className="font-medium mb-2">ERP 配置</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label>API Key {config.QIHENG_API_KEY_SET && <span className="text-xs text-muted-foreground">(当前: {config.QIHENG_API_KEY})</span>}</Label>
                <Input name="QIHENG_API_KEY" type="password" placeholder={config.QIHENG_API_KEY_SET ? "留空不修改" : "必填"} />
              </div>
            </div>
          </div>

          <div>
            <h3 className="font-medium mb-2">业务配置</h3>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label>团队名</Label>
                <Input name="TEAM_NAME" defaultValue={config.TEAM_NAME} />
              </div>
            </div>
          </div>

          {message && (
            <p className={`text-sm ${message.includes("失败") || message.includes("必填") ? "text-red-600" : "text-green-600"}`}>{message}</p>
          )}

          <Button type="submit" disabled={saving}>
            {saving ? "保存中..." : "保存配置"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
