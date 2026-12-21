/**
 * A module's picture on a tile (owner 2026-12-20, mock «Панель с иконками модулей» — «Давай»): the same picture
 * «Все модули» draws for the module (`/icons/modules/<id>.svg`), so a person who knows one screen knows the other —
 * the dashboard's quick access. The pictures are drawn for a light ground (some carry dark navy), so the tile is white.
 *
 * The sidebar carried these tiles for a day; since 2026-12-21 it draws line icons instead (`module-line-icons.ts`):
 * beside a competitor's menu the owner found the coloured tiles untidy, and the pictures stayed where they have room.
 */
import { cn } from "@/lib/utils"
import { moduleIconFor } from "@/lib/module-wall"

export function ModuleTile({ moduleId, size, round = false, fill = 0.72, className }: {
  moduleId: string | null
  size: number
  round?: boolean
  /** The picture's share of the tile's side. */
  fill?: number
  className?: string
}) {
  const picture = Math.round(size * fill)
  return (
    <span
      aria-hidden="true"
      data-module-tile={moduleId ?? "module"}
      className={cn("inline-flex shrink-0 items-center justify-center bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)]", round ? "rounded-full" : "rounded-lg", className)}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a small local SVG, the same file «Все модули» shows */}
      <img src={moduleIconFor(moduleId)} alt="" width={picture} height={picture} draggable={false} />
    </span>
  )
}
