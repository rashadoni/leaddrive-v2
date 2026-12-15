"use client"

/** A place to sign on the page: pressed to choose, dragged to move, its corner pulled to resize; arrows and Delete from the keyboard. */
import { useRef, type PointerEvent } from "react"
import { useTranslations } from "next-intl"
import { CalendarDays, PenLine, Type, X } from "lucide-react"
import { signerColor } from "@/components/signatures/shared"
import { clampPlace, type SignPlace } from "@/lib/sign-docs/places"

export const PLACE_ICON = { signature: PenLine, date: CalendarDays, text: Type } as const

/** Where a place stands, for the element that draws it. */
export const placeStyle = (place: Pick<SignPlace, "x" | "y" | "w" | "h">) => ({ left: `${place.x * 100}%`, top: `${place.y * 100}%`, width: `${place.w * 100}%`, height: `${place.h * 100}%` })

export function PlaceBox({ place, name, selected, onSelect, onChange, onRemove }: {
  place: SignPlace
  name: string
  selected: boolean
  onSelect: () => void
  onChange: (place: SignPlace) => void
  onRemove: () => void
}) {
  const t = useTranslations("signatures")
  const drag = useRef<null | { mode: "move" | "size"; startX: number; startY: number; from: SignPlace; page: DOMRect }>(null)
  const color = signerColor(place.signer)
  const Icon = PLACE_ICON[place.kind]
  const begin = (mode: "move" | "size") => (e: PointerEvent<HTMLElement>) => {
    const page = e.currentTarget.closest("[data-testid^='pdf-page-']")?.getBoundingClientRect()
    if (!page) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { mode, startX: e.clientX, startY: e.clientY, from: place, page }
    onSelect()
  }
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    e.stopPropagation()
    const dx = (e.clientX - d.startX) / d.page.width
    const dy = (e.clientY - d.startY) / d.page.height
    onChange(
      d.mode === "move"
        ? clampPlace({ ...d.from, x: d.from.x + dx, y: d.from.y + dy })
        : { ...d.from, w: Math.min(1 - d.from.x, Math.max(0.05, d.from.w + dx)), h: Math.min(1 - d.from.y, Math.max(0.012, d.from.h + dy)) },
    )
  }
  const end = (e: PointerEvent<HTMLElement>) => {
    if (drag.current) e.stopPropagation()
    drag.current = null
  }
  const what = place.kind === "text" && place.label ? place.label : t(`placeWord_${place.kind}`)
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${name}: ${what}`}
      aria-pressed={selected}
      data-testid={`place-${place.id}`}
      className="absolute flex cursor-move touch-none select-none items-center gap-1 overflow-visible rounded border-2 border-dashed px-1.5 text-[clamp(8px,1.1vw,12px)] font-semibold focus-visible:outline-none"
      style={{ ...placeStyle(place), borderColor: color, color, backgroundColor: `${color}1f`, boxShadow: selected ? `0 0 0 3px ${color}40` : undefined }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={begin("move")}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onFocus={onSelect}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 0.02 : 0.004
        const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
        if (by[e.key]) {
          e.preventDefault()
          onChange(clampPlace({ ...place, x: place.x + by[e.key][0], y: place.y + by[e.key][1] }))
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault()
          onRemove()
        }
      }}
    >
      <Icon className="h-[1.2em] w-[1.2em] shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{place.kind === "signature" ? name : what}</span>
      {selected && (
        <>
          <button
            type="button"
            aria-label={t("removePlace")}
            title={t("removePlace")}
            data-testid={`place-remove-${place.id}`}
            className="absolute -right-3 -top-3 flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border bg-white text-zinc-700 shadow"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onRemove() }}
          >
            <X className="h-3.5 w-3.5" aria-hidden />
          </button>
          <span aria-hidden className="absolute -bottom-2 -right-2 h-4 w-4 cursor-nwse-resize touch-none rounded-sm border-2 bg-white" style={{ borderColor: color }} onPointerDown={begin("size")} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
        </>
      )}
    </div>
  )
}
