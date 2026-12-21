"use client"

/**
 * «Bu nədir?» on every block of a call's card (owner 2026-12-21, on the Zeytun card: «эти пункты я не понял.
 * для чего они и что делают и как ведется аналитика» → «добавь и сделай более интуитивно…»). Each block says
 * three things in plain words: what it is, where it comes from, what the reader can do with it. The words
 * are `explain.<block>.{what,from,can}` of the catalogue; a new block of the card gets all three.
 *
 * The header is one component for every block, so the icon, the title, the line under it and the button sit
 * the same way on each. The card holds which explanations are open: «Hər bloku izah et» opens them all.
 */
import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { CircleHelp, Info, MousePointerClick, Search, X, type LucideIcon } from "lucide-react"

export type ExplainedBlock = "course" | "measured" | "said" | "judged" | "checklist" | "transcript"
export const EXPLAINED_BLOCKS: readonly ExplainedBlock[] = ["course", "measured", "said", "judged", "checklist", "transcript"]

/** The soft colour of each block — its icon square, its explanation and its pill in «Bu zəngdə». */
export const BLOCK_ACCENT: Record<ExplainedBlock, { icon: string; panel: string }> = {
  course: { icon: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300", panel: "bg-rose-50/70 border-rose-200 dark:bg-rose-950/30 dark:border-rose-900" },
  measured: { icon: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300", panel: "bg-sky-50/70 border-sky-200 dark:bg-sky-950/30 dark:border-sky-900" },
  said: { icon: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300", panel: "bg-amber-50/70 border-amber-200 dark:bg-amber-950/30 dark:border-amber-900" },
  judged: { icon: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300", panel: "bg-violet-50/70 border-violet-200 dark:bg-violet-950/30 dark:border-violet-900" },
  checklist: { icon: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300", panel: "bg-emerald-50/70 border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-900" },
  transcript: { icon: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200", panel: "bg-slate-50 border-slate-200 dark:bg-slate-900/50 dark:border-slate-700" },
}

const LINES: Array<{ part: "what" | "from" | "can"; label: string; icon: LucideIcon }> = [
  { part: "what", label: "explainWhat", icon: Info },
  { part: "from", label: "explainFrom", icon: Search },
  { part: "can", label: "explainCan", icon: MousePointerClick },
]

/** The three lines of a block's explanation, with a «Got it» that closes it. */
export function ExplainPanel({ block, onClose }: { block: ExplainedBlock; onClose: () => void }) {
  const t = useTranslations("slice2.callQuality")
  return (
    <div id={`explain-${block}`} className={`relative rounded-xl border p-3 pr-9 mb-3 text-sm ${BLOCK_ACCENT[block].panel}`} data-testid={`explain-${block}`}>
      <button type="button" onClick={onClose} className="absolute top-2 right-2 rounded-md p-1 text-muted-foreground hover:bg-background/70 hover:text-foreground" aria-label={t("explainClose")}>
        <X className="w-4 h-4" aria-hidden="true" />
      </button>
      <ul className="space-y-2">
        {LINES.map(({ part, label, icon: Icon }) => (
          <li key={part} className="flex items-start gap-2">
            <Icon className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <p>
              <span className="font-semibold">{t(label)}</span>{" "}
              <span>{t(`explain.${block}.${part}`)}</span>
            </p>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * A block's header: its icon, title and the line under it, «Bu nədir?» on the right, the explanation under
 * the header when it is open. `aside` stands between the title and the button (a score, a count).
 */
export function BlockHeader({ block, icon: Icon, title, sub, aside, open, onToggle, as: Heading = "h2" }: {
  block: ExplainedBlock
  icon: LucideIcon
  title: ReactNode
  sub?: ReactNode
  aside?: ReactNode
  open: boolean
  onToggle: () => void
  as?: "h2" | "h3"
}) {
  const t = useTranslations("slice2.callQuality")
  return (
    <>
      <div className="flex items-start gap-2.5 mb-3">
        <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${BLOCK_ACCENT[block].icon}`}>
          <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <Heading className="text-base font-semibold leading-6 flex items-center gap-2 flex-wrap">{title}{aside}</Heading>
          {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={`explain-${block}`}
          data-crm-color-role="toggle"
          className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${open ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground hover:bg-muted/70"}`}
          data-testid={`explain-${block}-toggle`}
        >
          <CircleHelp className="w-3.5 h-3.5" aria-hidden="true" />
          {t("explainOpen")}
        </button>
      </div>
      {open && <ExplainPanel block={block} onClose={onToggle} />}
    </>
  )
}
