import { barTone } from "@/components/mtm/planogram/planogram-client"

/** The bar beside a figure: the figure says it, the bar lets a column be compared at a glance. */
export function PercentBar({ percent, className = "" }: { percent: number; className?: string }) {
  return (
    <span className={`block h-1.5 overflow-hidden rounded-full bg-muted ${className}`} aria-hidden="true">
      <span className={`block h-full rounded-full ${barTone(percent)}`} style={{ width: `${percent}%` }} />
    </span>
  )
}
