interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className = '' }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={`rounded-md bg-slate-200/80 animate-pulse ${className}`}
    />
  );
}

export function TableRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="divide-y divide-canvas-border" role="status" aria-label="Carregando registros">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="py-4 px-5 flex items-center justify-between gap-4">
          <div className="space-y-2 flex-1">
            <Skeleton className="h-4 w-48 max-w-[60%]" />
            <Skeleton className="h-3 w-72 max-w-[85%]" />
          </div>
          <Skeleton className="h-8 w-24 flex-shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function ConversationListSkeleton() {
  return (
    <div className="space-y-2 p-2" role="status" aria-label="Carregando conversas">
      {[1, 2, 3, 4].map((n) => (
        <div key={n} className="p-2.5 rounded-lg space-y-1.5">
          <Skeleton className="h-3.5 w-4/5" />
          <Skeleton className="h-2.5 w-1/2" />
        </div>
      ))}
    </div>
  );
}
