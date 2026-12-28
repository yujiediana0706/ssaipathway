/**
 * 全站统一骨架屏：只有一块灰条 + 一套排布，
 * 报告加载、列表加载、生成中都复用它，不再各写一套动画。
 */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-md bg-black/[0.07] ${className}`} />;
}

/** 详情类页面：标题 + 几行正文 + 一个区块 */
export function SkeletonPanel({ lines = 4 }: { lines?: number }) {
  return (
    <div className="space-y-3" aria-hidden>
      <Skeleton className="h-5 w-1/3" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className={`h-3.5 ${i === lines - 1 ? "w-2/3" : "w-full"}`} />
      ))}
      <Skeleton className="mt-6 h-24 w-full rounded-xl" />
    </div>
  );
}

/** 列表类页面：一排卡片占位，高度与真实卡片一致，避免加载后按钮跑位 */
export function SkeletonList({ count = 6 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-hidden>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="rounded-2xl border border-border bg-white p-6">
          <div className="flex items-start gap-4">
            <Skeleton className="h-16 w-16 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          </div>
          <Skeleton className="mt-4 h-3 w-full" />
          <Skeleton className="mt-2 h-3 w-5/6" />
          <div className="mt-5 flex items-center justify-between">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-12" />
          </div>
        </div>
      ))}
    </div>
  );
}
