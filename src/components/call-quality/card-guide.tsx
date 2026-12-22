"use client"

/**
 * The top of a call's card for someone who opens it for the first time (owner 2026-12-21: «как ведется
 * аналитика»): four steps from the end of the call to the page in front of them, and «Hər bloku izah et» that
 * opens every block's «Bu nədir?». «Gizlət» folds it into one line, and the browser remembers that.
 *
 * Below it, «Bu zəngdə»: one pill per block of the card, each with what is in it, that takes the reader there.
 */
import { useSyncExternalStore, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { BadgeCheck, CircleHelp, FileText, ScanSearch, Sparkles, X, type LucideIcon } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"
import { BLOCK_ACCENT, type ExplainedBlock } from "./explain"

const HIDDEN_KEY = "ld.callCard.guideHidden"
const STEPS: Array<{ n: 1 | 2 | 3 | 4; icon: LucideIcon; tone: string }> = [
  { n: 1, icon: FileText, tone: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200" },
  { n: 2, icon: Sparkles, tone: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300" },
  { n: 3, icon: ScanSearch, tone: "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300" },
  { n: 4, icon: BadgeCheck, tone: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" },
]

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(HIDDEN_KEY) === "1"
  } catch {
    return false
  }
}
/** The cards on this page that show the guide hear when it is hidden or shown again. */
const listeners = new Set<() => void>()
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function setHidden(next: boolean) {
  try {
    if (next) window.localStorage.setItem(HIDDEN_KEY, "1")
    else window.localStorage.removeItem(HIDDEN_KEY)
  } catch {
    // Not remembered: it shows again next time, nothing else changes.
  }
  listeners.forEach((listener) => listener())
}

export function CardGuide({ allOpen, onExplainAll }: { allOpen: boolean; onExplainAll: (open: boolean) => void }) {
  const t = useTranslations("slice2.callQuality")
  // Shown until the browser says it was hidden: the first look is the one that needs it.
  const hidden = useSyncExternalStore(subscribe, readHidden, () => false)
  const hide = setHidden

  const explainAll = (
    <Button size="sm" variant={allOpen ? "selected" : "outline"} onClick={() => onExplainAll(!allOpen)} data-testid="card-explain-all">
      <CircleHelp /> {allOpen ? t("cardGuide.explainNone") : t("cardGuide.explainAll")}
    </Button>
  )

  if (hidden) {
    return (
      <div className="flex items-center gap-2 flex-wrap mb-4" data-testid="card-guide-folded">
        <Button size="sm" variant="ghost" onClick={() => hide(false)} data-testid="card-guide-show">
          <Sparkles /> {t("cardGuide.show")}
        </Button>
        {explainAll}
      </div>
    )
  }

  return (
    <MotionCard surface="card" className="p-4 mb-4" data-testid="card-guide">
      <div className="flex items-start justify-between gap-3 mb-3">
        <h2 className="text-base font-semibold">{t("cardGuide.title")}</h2>
        <button type="button" onClick={() => hide(true)} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" data-testid="card-guide-hide">
          <X className="w-3.5 h-3.5" aria-hidden="true" /> {t("cardGuide.hide")}
        </button>
      </div>
      <ol className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {STEPS.map(({ n, icon: Icon, tone }) => (
          <li key={n} className="relative flex items-start gap-2.5 rounded-xl bg-muted/40 p-3" data-testid={`card-guide-step-${n}`}>
            <span className={`relative w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${tone}`}>
              <Icon className="w-[18px] h-[18px]" aria-hidden="true" />
              <span className="absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full bg-card border border-border text-[10px] font-bold flex items-center justify-center">{n}</span>
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">{t(`cardGuide.step${n}Title`)}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{t(`cardGuide.step${n}`)}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex items-center gap-2 flex-wrap">
        {explainAll}
        <span className="text-xs text-muted-foreground">{t("cardGuide.explainHint")}</span>
      </div>
    </MotionCard>
  )
}

export interface SectionPill {
  block: ExplainedBlock
  icon: LucideIcon
  /** What is in the block, short: «2», «3 / 5», «8 replika». */
  count?: ReactNode
}

/** «Bu zəngdə»: the blocks of this card as pills that take the reader to them. Stays at the top while scrolling. */
export function CardSections({ pills, onGo }: { pills: SectionPill[]; onGo: (block: ExplainedBlock) => void }) {
  const t = useTranslations("slice2.callQuality")
  if (pills.length < 2) return null
  return (
    <nav
      className="sticky top-0 z-20 -mx-1 mb-4 px-1 py-2 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/90"
      aria-label={t("sectionsLabel")}
      data-testid="card-sections"
    >
      <div className="flex items-center gap-1.5 overflow-x-auto">
        <span className="text-xs text-muted-foreground shrink-0 mr-1">{t("sectionsLabel")}</span>
        {pills.map(({ block, icon: Icon, count }) => (
          <a
            key={block}
            href={`#section-${block}`}
            onClick={(event) => {
              event.preventDefault()
              onGo(block)
            }}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium hover:border-foreground/30 hover:shadow-sm transition"
            data-testid={`card-section-${block}`}
          >
            <span className={`w-5 h-5 rounded-md flex items-center justify-center ${BLOCK_ACCENT[block].icon}`}>
              <Icon className="w-3 h-3" aria-hidden="true" />
            </span>
            {t(`sections.${block}`)}
            {count !== undefined && count !== null && <span className="tabular-nums text-muted-foreground">{count}</span>}
          </a>
        ))}
      </div>
    </nav>
  )
}
