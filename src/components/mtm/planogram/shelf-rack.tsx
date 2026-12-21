"use client"

import { forwardRef, useId, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { RACK, placeKey, rackLayout, type Marks, type MarkType, type PackSize, type Shelf } from "@/lib/mtm/planogram/shelf"
import { packImageUrl } from "@/components/mtm/planogram/planogram-client"

export type RackProduct = PackSize & { name: string; imageId: string | null }

/** Mark colours stand for three words said beside the picture; the frame and the sign differ too. */
export const MARK_COLOR: Record<MarkType, string> = { MISSING: "#e11d48", FEW: "#b45309", OTHER: "#2563eb" }
const MARK_SIGN: Record<MarkType, string> = { MISSING: "M-4-4 4 4M4-4-4 4", FEW: "M-4.5 0H4.5", OTHER: "M-4.5-2H3M.6-4.4 3-2M4.5 2.2H-3M-.6 4.6-3 2.2" }

export function MarkSign({ type, x, y, size }: { type: MarkType; x: number; y: number; size: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${size / 18})`} pointerEvents="none">
      <circle r="9" fill={MARK_COLOR[type]} stroke="#fff" strokeWidth="1.4" />
      <path d={MARK_SIGN[type]} fill="none" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  )
}

function Pack({ product, x, floor, font }: { product: RackProduct; x: number; floor: number; font: number }) {
  const width = Math.max(1, product.widthMm - 1.2)
  const top = floor - product.heightMm
  if (product.imageId) {
    return (
      <>
        <ellipse cx={x + product.widthMm / 2} cy={floor - 0.6} rx={product.widthMm * 0.46} ry="3" fill="#39465a" opacity=".2" pointerEvents="none" />
        <image href={packImageUrl(product.imageId)} x={x + 0.6} y={top} width={width} height={product.heightMm} preserveAspectRatio="xMidYMax meet" />
      </>
    )
  }
  // No photo yet: a plain box with the name going up it, so the shelf can be laid out at once.
  return (
    <>
      <rect x={x + 0.6} y={top} width={width} height={product.heightMm} rx="3" fill="#fdfdfe" stroke="#8b97a8" strokeWidth="1" />
      <svg x={x + 0.6} y={top} width={width} height={product.heightMm} pointerEvents="none">
        <text transform={`translate(${width / 2 + font * 0.35} ${product.heightMm - 6}) rotate(-90)`} fontSize={Math.min(font, width * 0.7)} fill="#3c4858">{product.name}</text>
      </svg>
    </>
  )
}

type RackProps = {
  shelves: readonly Shelf[]
  widthMm: number
  products: Readonly<Record<string, RackProduct>>
  label: string
  className?: string
  /** «× 6» under a run of packs. */
  counts?: boolean
  emptyText?: string
  marks?: Marks
  selected?: string | null
  hovered?: string | null
  /** With it every place is a button. */
  placeLabel?: (key: string, product: RackProduct, facings: number) => string
  onPlace?: (key: string) => void
  onHover?: (key: string | null) => void
  onGrab?: (key: string, event: PointerEvent<SVGGElement>) => void
  /** Where a dragged pack would land: shelf, millimetres from its left edge. */
  drop?: { shelf: number; xMm: number } | null
  children?: ReactNode
}

/** The rack in millimetres — the same layout the PDF in the agent's phone is drawn by. */
export const ShelfRack = forwardRef<SVGSVGElement, RackProps>(function ShelfRack(props, ref) {
  const { shelves, widthMm, products, label, className, counts, emptyText, marks, selected, hovered, placeLabel, onPlace, onHover, onGrab, drop } = props
  const id = useId().replace(/[^a-zA-Z0-9]/g, "")
  const layout = rackLayout(shelves, widthMm, products)
  const { width: W, height: H } = layout
  // Read at any rack width: a two-metre rack is drawn in the same space as a narrow one.
  const font = Math.max(13, W / 40)
  const interactive = Boolean(onPlace)
  // «× 6» is as large as a wide rack needs, which is more than the board is high: the last shelf gets room for it.
  const below = counts ? Math.max(0, font * 1.3 - RACK.boardMm) : 0
  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H + below}`} className={cn("block select-none", className)} {...(interactive ? { role: "group" } : { role: "img" })} aria-label={label}>
      <defs>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e4e8ee" /><stop offset="1" stopColor="#eff2f6" /></linearGradient>
        <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8d9bae" stopOpacity=".38" /><stop offset="1" stopColor="#8d9bae" stopOpacity="0" /></linearGradient>
        <linearGradient id={`${id}u`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#f5f7fa" /><stop offset=".6" stopColor="#dde3ea" /><stop offset="1" stopColor="#b4bfcc" /></linearGradient>
      </defs>
      <rect x={RACK.uprightMm - 2} y="4" width={widthMm + 4} height={H - 6} fill={`url(#${id}b)`} />
      {layout.rows.map((row, s) => (
        <g key={s}>
          <rect x={RACK.uprightMm - 2} y={row.floor} width={widthMm + 4} height={RACK.boardMm} fill="#fcfdfe" />
          <rect x={RACK.uprightMm - 2} y={row.floor + RACK.boardMm - 2.5} width={widthMm + 4} height="2.5" fill="#aeb8c5" />
          <rect x={RACK.uprightMm - 2} y={row.floor} width={widthMm + 4} height="1" fill="#d5dbe4" />
          <rect x={RACK.uprightMm} y={row.top} width={widthMm} height="20" fill={`url(#${id}s)`} pointerEvents="none" />
          {!row.places.length && emptyText ? <text x={W / 2} y={(row.top + row.floor) / 2 + font / 3} textAnchor="middle" fontSize={font * 1.15} fontWeight="500" fill="#4f5b6c">{emptyText}</text> : null}
          {row.places.map(({ x, width, place }, i) => {
            const product = products[place.productId]
            if (!product) return null
            const key = placeKey(s, i)
            const mark = marks?.[key]
            const on = selected === key
            const frame = mark ? MARK_COLOR[mark.type] : on || hovered === key ? "#111827" : "none"
            const press = (event: KeyboardEvent) => {
              if (event.key !== "Enter" && event.key !== " ") return
              event.preventDefault()
              onPlace?.(key)
            }
            return (
              <g
                key={`${place.productId}-${i}`}
                data-place={key}
                className={interactive ? cn("outline-none [&:focus-visible>.frame]:stroke-foreground", onGrab ? "cursor-grab" : "cursor-pointer") : undefined}
                {...(interactive ? {
                  role: "button", tabIndex: 0, "aria-pressed": on, "aria-label": placeLabel?.(key, product, place.facings),
                  onClick: () => onPlace?.(key), onKeyDown: press,
                  onPointerEnter: () => onHover?.(key), onPointerLeave: () => onHover?.(null), onPointerDown: (event: PointerEvent<SVGGElement>) => onGrab?.(key, event),
                } : {})}
              >
                {Array.from({ length: place.facings }, (_, n) => <Pack key={n} product={product} x={x + n * product.widthMm} floor={row.floor} font={font} />)}
                <rect
                  className="frame"
                  x={x + 1} y={row.floor - product.heightMm - 5} width={Math.max(1, width - 2)} height={product.heightMm + 5} rx="4"
                  fill={mark ? MARK_COLOR[mark.type] : "transparent"} fillOpacity={mark ? 0.22 : 1}
                  stroke={frame} strokeWidth={on ? 3 : 2} vectorEffect="non-scaling-stroke"
                />
                {mark ? <MarkSign type={mark.type} x={x + width - font * 0.5} y={row.floor - product.heightMm - 5 + font * 0.4} size={font * 1.4} /> : null}
                {on && mark ? <rect x={x + 1} y={row.floor - product.heightMm - 5} width={Math.max(1, width - 2)} height={product.heightMm + 5} rx="4" fill="none" stroke="#111827" strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" pointerEvents="none" /> : null}
              </g>
            )
          })}
          {counts ? row.places.map(({ x, width, place }, i) => place.facings > 1 ? (
            <g key={i} pointerEvents="none">
              <rect x={x + width / 2 - font * 1.35} y={row.floor + 1} width={font * 2.7} height={font * 1.25} rx={font * 0.4} fill="#fcfdfe" />
              <text x={x + width / 2} y={row.floor + font} textAnchor="middle" fontSize={font} fontWeight="700" fill="#3c4858">× {place.facings}</text>
            </g>
          ) : null) : null}
          {drop?.shelf === s ? <rect x={RACK.uprightMm + drop.xMm - 2} y={row.top + 6} width="4" height={row.floor - row.top - 6} rx="2" fill="#111827" pointerEvents="none" /> : null}
        </g>
      ))}
      <rect x="0" y="0" width={RACK.uprightMm} height={H} rx="2" fill={`url(#${id}u)`} />
      <rect x={W - RACK.uprightMm} y="0" width={RACK.uprightMm} height={H} rx="2" fill={`url(#${id}u)`} />
      <rect x="0" y="0" width={W} height="8" rx="2" fill="#f7f9fb" stroke="#bcc5d1" strokeWidth=".8" />
    </svg>
  )
})

/** One pack on its own, for a tile or a row. */
export function PackPicture({ imageId, className }: { imageId: string | null; className?: string }) {
  if (!imageId) return <span className={cn("flex items-center justify-center rounded border border-dashed border-border", className)} aria-hidden="true" />
  return <img src={packImageUrl(imageId)} alt="" loading="lazy" decoding="async" draggable={false} className={cn("object-contain", className)} />
}
