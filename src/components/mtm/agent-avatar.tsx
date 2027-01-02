import { mtmAgentMapColorHex } from "@/lib/mtm/agent-tags"
import { cn } from "@/lib/utils"

/**
 * An employee's letters in a grey circle, the same on every screen. The colour
 * given on his card is its ring; no pale fill of its own (owner, 2026-10-18).
 */
export function AgentAvatar({ name, mapColor, className }: { name: string; mapColor?: string | null; className?: string }) {
  const letters = name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? "").join("").toLocaleUpperCase()
  const ring = mtmAgentMapColorHex(mapColor)
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-foreground", className)}
      style={ring ? { boxShadow: `0 0 0 2px ${ring}` } : undefined}>
      {letters || "?"}
    </span>
  )
}
