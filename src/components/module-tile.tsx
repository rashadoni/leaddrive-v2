/**
 * A module's picture on a white tile (owner 2026-12-20, mock «Панель с иконками модулей» — «Давай»): the same picture
 * «Все модули» draws for the module (`/icons/modules/<id>.svg`), so a person who knows one screen knows the others —
 * the sidebar's groups, the folded sidebar, the menu search, the dashboard's quick access. The pictures are drawn for
 * a light ground (some carry dark navy), hence the white tile on the dark sidebar.
 */
import { cn } from "@/lib/utils"
import { moduleIconFor } from "@/lib/module-wall"

export function ModuleTile({ moduleId, size, round = false, className }: { moduleId: string | null; size: number; round?: boolean; className?: string }) {
  const picture = Math.round(size * 0.72)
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
