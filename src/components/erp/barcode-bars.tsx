/** A barcode as it is printed, drawn on the screen (ERP card 047e): black on white in both themes, with its white edges. */
import { barsOf } from "@/lib/products/barcode"
import { cn } from "@/lib/utils"

export function BarcodeBars({ code, digits = true, className }: { code: string; digits?: boolean; className?: string }) {
  const bars = barsOf(code)
  /** Where each bar and each space begins, after the white edge. */
  const starts = bars.widths.reduce<number[]>((all, wide) => [...all, all[all.length - 1] + wide], [7])
  return (
    <span className={cn("block bg-white text-center text-black", className)} data-testid={`bars-${code}`}>
      <svg viewBox={`0 0 ${bars.modules + 14} 40`} preserveAspectRatio="none" className="block h-[70%] min-h-6 w-full" shapeRendering="crispEdges" role="img" aria-label={code}>
        {bars.widths.map((wide, index) => (index % 2 === 0 ? <rect key={index} x={starts[index]} y="0" width={wide} height="40" /> : null))}
      </svg>
      {digits && <span className="mt-0.5 block break-all text-xs leading-none tracking-wider tabular-nums">{code}</span>}
    </span>
  )
}
