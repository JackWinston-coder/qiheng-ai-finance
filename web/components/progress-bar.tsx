// web/components/progress-bar.tsx
export function ProgressBar({ value, detail }: { value: number; detail?: any }) {
  const phase = detail?.phase ?? "";
  const current = detail?.current;
  const total = detail?.total;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-sm">
        <span>{phase} {current != null && total != null ? `${current}/${total}` : ""}</span>
        <span>{value}%</span>
      </div>
      <div className="w-full bg-muted rounded-full h-2">
        <div className="bg-primary rounded-full h-2 transition-all" style={{ width: `${value}%` }} />
      </div>
      {detail?.detail && (
        <div className="text-xs text-muted-foreground">
          {detail.detail.approve != null && `APPROVE=${detail.detail.approve} `}
          {detail.detail.reject != null && `REJECT=${detail.detail.reject} `}
          {detail.detail.flag != null && `FLAG=${detail.detail.flag}`}
        </div>
      )}
    </div>
  );
}
