/**
 * A module's picture on a tile (owner 2026-12-20, mock «Панель с иконками модулей» — «Давай»): the same picture
 * «Все модули» draws for the module (`/icons/modules/<id>.svg`), so a person who knows one screen knows the others —
 * the sidebar's groups, the folded sidebar, the menu search, the dashboard's quick access. The pictures are drawn for
 * a light ground (some carry dark navy), so the tile is always light.
 *
 * Tone (owner, the same day, on the first look): on the dark sidebar a module tile is a soft grey-blue (`muted`,
 * #C8D2DE), and the module of the page you are on is lighter with a thin frame (`active`); on a light screen — the
 * dashboard — it stays white (`light`). The pictures keep their colours in every tone.
 */
import { cn } from "@/lib/utils"
import { moduleIconFor } from "@/lib/module-wall"

export type ModuleTileTone = "light" | "muted" | "active"

const TONE: Record<ModuleTileTone, string> = {
  light: "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)]",
  muted: "bg-[#C8D2DE] shadow-[0_1px_2px_rgba(0,0,0,0.3)]",
  active: "bg-[#F5F8FB] shadow-[0_0_0_1.5px_#FF4D00,0_1px_3px_rgba(0,0,0,0.35)]",
}

export function ModuleTile({ moduleId, size, round = false, tone = "light", className }: {
  moduleId: string | null
  size: number
  round?: boolean
  tone?: ModuleTileTone
  className?: string
}) {
  const picture = Math.round(size * 0.72)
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
