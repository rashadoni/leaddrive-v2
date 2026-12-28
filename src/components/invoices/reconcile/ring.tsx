"use client"

/** How many customers see the same, as a ring with its parts beside it: a press on a part leaves only those rows. */
import { ACT_STATES, type ActState } from "@/lib/invoices/reconcile/rules"
import { cn } from "@/lib/utils"
import type { ReconcileWords } from "./words"

const COLOR: Record<ActState, string> = { agreed: "#74d6a4", differs: "#ff978f", waiting: "#ffc46b", none: "#ffffff45" }
const ORDER: ActState[] = ["agreed", "differs", "waiting", "none"]
const ROUND = 2 * Math.PI * 54

export function StateRing({ counts, state, words: { t }, onPick }: { counts: Record<ActState, number>; state: ActState | null; words: ReconcileWords; onPick: (state: ActState) => void }) {
  const all = ACT_STATES.reduce((sum, id) => sum + counts[id], 0)
  let at = 0
  return (
    <div className="grid items-center gap-x-6 gap-y-3 @[420px]:grid-cols-[140px_minmax(0,1fr)]">
      <svg viewBox="0 0 140 140" role="img" aria-label={`${t("state.agreed")}: ${counts.agreed} / ${all}`} className="mx-auto h-[140px] w-[140px]">
        {ORDER.map((id) => {
          if (!counts[id]) return null
          const long = (ROUND * counts[id]) / all, gap = counts[id] < all ? 4 : 0, from = -at
          at += long
          return <circle key={id} cx="70" cy="70" r="54" fill="none" stroke={COLOR[id]} strokeWidth="17" strokeDasharray={`${Math.max(1.5, long - gap)} ${ROUND}`} strokeDashoffset={from} transform="rotate(-90 70 70)" />
        })}
        <text x="70" y="76" textAnchor="middle" fill="currentColor" className={cn("font-bold tabular-nums", all > 99 ? "text-[21px]" : "text-[29px]")}>{counts.agreed}/{all}</text>
        <text x="70" y="93" textAnchor="middle" fill="#dcc9ba" className="text-[12px] font-semibold">{t("hero.of")}</text>
      </svg>
      <div role="group" aria-label={t("hero.states")} className="grid">
        {ORDER.map((id) => (
          <button key={id} type="button" data-testid={`state-${id}`} aria-pressed={state === id} onClick={() => onPick(id)}
            className="grid min-h-11 grid-cols-[13px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-xl px-2.5 text-left text-[15px] transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:bg-white/15">
            <i aria-hidden className="h-[13px] w-[13px] rounded-full" style={{ background: COLOR[id] }} /><span>{t(`state.${id}`)}</span><b className="tabular-nums">{counts[id]}</b>
          </button>
        ))}
      </div>
    </div>
  )
}
