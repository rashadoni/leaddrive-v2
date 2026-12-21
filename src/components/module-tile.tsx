/**
 * A module's picture on a tile (owner 2026-12-20, mock «Панель с иконками модулей» — «Давай»): the same picture
 * «Все модули» draws for the module (`/icons/modules/<id>.svg`), so a person who knows one screen knows the others —
 * the sidebar's groups, the folded sidebar, the menu search, the dashboard's quick access. The pictures are drawn for
 * a light ground (some carry dark navy), so the tile is always light.
 *
 * Tone (owner, the same day, on the first look): on the dark sidebar a module tile is a soft grey-blue (`muted`,
 * #C8D2DE), and the module of the page you are on is lighter with a thin frame (`active`); on a light screen — the
 * dashboard — it stays white (`light`). The pictures keep their colours in every tone.
 *
 * Softer (owner, the same day, second look: «чуть крупнее… смягчить белые подложки, чтобы не так резко выделялись»): on
 * the sidebar the picture fills more of its tile (`fill`), without a hard shadow. «Ещё мягче»: the ground is a dark slate
 * (#5F6C7E) that sits into the panel, and the page's module is the light one. Mid tones do not work (L ≈ 60–75): the
 * lightest part of a picture (the tracks of «Parametrlər», #94A3B8) disappears on them; on this dark slate it shows
 * light-on-dark, and the pictures' dark navy (#12355B) still stands apart from it.
 */
import { cn } from "@/lib/utils"
import { moduleIconFor } from "@/lib/module-wall"

export type ModuleTileTone = "light" | "muted" | "active"

const TONE: Record<ModuleTileTone, string> = {
  light: "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)]",
  muted: "bg-[#5F6C7E]",
  active: "bg-[#BCC7D4] shadow-[0_0_0_1.5px_#FF4D00]",
}

/** How much of its tile the picture fills on the sidebar — more than on the dashboard's white chip. */
export const SIDEBAR_TILE_FILL = 0.84

export function ModuleTile({ moduleId, size, round = false, tone = "light", fill = 0.72, className }: {
  moduleId: string | null
  size: number
  round?: boolean
  tone?: ModuleTileTone
  /** The picture's share of the tile's side. */
  fill?: number
  className?: string
}) {
  const picture = Math.round(size * fill)
  return (
    <span
      aria-hidden="true"
      data-module-tile={moduleId ?? "module"}
      data-tone={tone}
      className={cn("inline-flex shrink-0 items-center justify-center", TONE[tone], round ? "rounded-full" : "rounded-lg", className)}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local SVG, the same file «Все модули» shows */}
      <img src={moduleIconFor(moduleId)} alt="" width={picture} height={picture} draggable={false} />
    </span>
  )
}
