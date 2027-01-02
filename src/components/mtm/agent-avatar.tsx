import { mtmAgentMapColorHex } from "@/lib/mtm/agent-tags"
import { cn } from "@/lib/utils"

const TINTS = [
  "bg-orange-100 text-orange-950 dark:bg-orange-500/25 dark:text-orange-100",
  "bg-emerald-100 text-emerald-950 dark:bg-emerald-500/25 dark:text-emerald-100",
  "bg-rose-100 text-rose-950 dark:bg-rose-500/25 dark:text-rose-100",
  "bg-indigo-100 text-indigo-950 dark:bg-indigo-500/25 dark:text-indigo-100",
  "bg-amber-100 text-amber-950 dark:bg-amber-500/25 dark:text-amber-100",
  "bg-fuchsia-100 text-fuchsia-950 dark:bg-fuchsia-500/25 dark:text-fuchsia-100",
]

/** An employee's letters on his own soft colour, the same on every screen. The colour given on his card is its ring. */
export function AgentAvatar({ agentId, name, mapColor, className }: { agentId: string; name: string; mapColor?: string | null; className?: string }) {
  let sum = 0
  for (const letter of agentId) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0
  const letters = name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? "").join("").toLocaleUpperCase()
  const ring = mtmAgentMapColorHex(mapColor)
  return (
    <span aria-hidden="true" className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold", TINTS[sum % TINTS.length], className)}
      style={ring ? { boxShadow: `0 0 0 2px ${ring}` } : undefined}>
      {letters || "?"}
    </span>
  )
}
