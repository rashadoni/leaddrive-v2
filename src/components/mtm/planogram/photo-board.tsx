"use client"

import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react"
import { useTranslations } from "next-intl"
import { PhotoThumbnailImg } from "@/components/mtm/photo-thumbnail-img"
import { MARK_COLOR } from "@/components/mtm/planogram/shelf-rack"
import { mtmPhotoThumbnailUrl } from "@/lib/mtm/photo-thumbnail-url"
import { convexCorners, photoCells, project, rackHeightAt, type PhotoFrame, type Point } from "@/lib/mtm/planogram/photo-frame"
import type { Marks, VersionShelf } from "@/lib/mtm/planogram/shelf"

type Handle = { corner: number } | { line: number }

/**
 * The agent's photo with the planogram's places over it. The shelf's four
 * corners are pulled onto the photo by hand; the rest is arithmetic — nothing
 * here recognises a product.
 */
export function PhotoBoard({ url, alt, shelves, widthMm, frame, adjusting, marks, selected, hovered, placeLabel, onFrame, onPlace, onHover, onMissing }: {
  url: string
  alt: string
  shelves: VersionShelf[]
  widthMm: number
  frame: PhotoFrame | null
  adjusting: boolean
  marks: Marks
  selected: string | null
  hovered: string | null
  placeLabel: (key: string) => string
  onFrame: (frame: PhotoFrame) => void
  onPlace: (key: string) => void
  onHover: (key: string | null) => void
  onMissing: () => void
}) {
  const t = useTranslations("mtmPlanograms")
  const box = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState<Handle | null>(null)
  const cells = frame ? photoCells(shelves, widthMm, frame) : []
  const points = (list: readonly Point[]) => list.map((point) => point.join(",")).join(" ")

  function move(handle: Handle, to: Point) {
    if (!frame) return
    const point: Point = [Math.min(1.1, Math.max(-0.1, to[0])), Math.min(1.1, Math.max(-0.1, to[1]))]
    if ("corner" in handle) {
      const corners = frame.corners.map((corner, index) => (index === handle.corner ? point : corner)) as PhotoFrame["corners"]
      if (convexCorners(corners)) onFrame({ ...frame, corners })
      return
    }
    const low = (frame.lines[handle.line - 1] ?? 0) + 0.04, high = (frame.lines[handle.line + 1] ?? 1) - 0.04
    const height = Math.min(high, Math.max(low, rackHeightAt(frame.corners, point)))
    onFrame({ ...frame, lines: frame.lines.map((line, index) => (index === handle.line ? height : line)) })
  }
  const grip = (handle: Handle, at: Point, label: string) => {
    const shape = "corner" in handle ? "h-5 w-5 rounded-full" : "h-4 w-9 rounded-full"
    const on = JSON.stringify(held) === JSON.stringify(handle)
    return (
      <button
        key={label}
        type="button"
        aria-label={label}
        className="absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white"
        style={{ left: `${at[0] * 100}%`, top: `${at[1] * 100}%` }}
        onPointerDown={(event: ReactPointerEvent<HTMLButtonElement>) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setHeld(handle) }}
        onPointerMove={(event) => {
          const area = box.current?.getBoundingClientRect()
          if (on && area) move(handle, [(event.clientX - area.left) / area.width, (event.clientY - area.top) / area.height])
        }}
        onPointerUp={() => setHeld(null)}
        onPointerCancel={() => setHeld(null)}
        onKeyDown={(event: KeyboardEvent) => {
          const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[event.key]
          if (!step) return
          event.preventDefault()
          move(handle, [at[0] + step[0], at[1] + step[1]])
        }}
      >
        <span className={`block border-2 border-slate-900 bg-white shadow ${shape}`} />
      </button>
    )
  }
  const at = frame ? project(frame.corners) : null

  return (
    <div ref={box} className="relative mx-auto w-fit max-w-full overflow-hidden rounded-lg bg-muted">
      <PhotoThumbnailImg src={mtmPhotoThumbnailUrl(url, 960)} alt={alt} loading="eager" className="block max-h-[40rem] min-h-40 w-auto max-w-full" draggable={false} onFinalError={onMissing} />
      {frame ? (
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" role="group" aria-label={t("placesOnPhoto")}>
          {cells.map((cell) => {
            const mark = marks[cell.key]
            const on = selected === cell.key || hovered === cell.key
            return (
              <polygon
                key={cell.key}
                points={points(cell.corners)}
                {...(adjusting ? { pointerEvents: "none" } : {
                  role: "button", tabIndex: 0, "aria-pressed": selected === cell.key, "aria-label": placeLabel(cell.key), className: "cursor-pointer outline-none focus-visible:stroke-white",
                  onClick: () => onPlace(cell.key), onPointerEnter: () => onHover(cell.key), onPointerLeave: () => onHover(null),
                  onKeyDown: (event: KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onPlace(cell.key) } },
                })}
                fill={mark ? MARK_COLOR[mark.type] : "#fff"}
                fillOpacity={mark ? 0.3 : 0.02}
                stroke={mark ? MARK_COLOR[mark.type] : "#fff"}
                strokeOpacity={mark || on ? 1 : 0.65}
                strokeWidth={on ? 3 : mark ? 2 : 1}
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
          {adjusting ? <polygon points={points(frame.corners)} fill="none" stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" /> : null}
          {adjusting && at ? frame.lines.map((line, index) => {
            const [from, to] = [at(0, line), at(1, line)]
            return <line key={index} x1={from[0]} y1={from[1]} x2={to[0]} y2={to[1]} stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none" />
          }) : null}
        </svg>
      ) : null}
      {frame && adjusting && at ? (
        <>
          {frame.lines.map((line, index) => grip({ line: index }, at(0.5, line), t("shelfLine", { number: index + 1 })))}
          {frame.corners.map((corner, index) => grip({ corner: index }, corner, t("corner", { number: index + 1 })))}
        </>
      ) : null}
    </div>
  )
}
