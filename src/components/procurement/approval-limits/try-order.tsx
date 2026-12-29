"use client"

/** «Попробуйте»: a sum on the ruler, and the way an order of that sum goes — person after person, or where it will wait. */
import type { ReactNode } from "react"
import { ArrowRight, PackageCheck, PenLine } from "lucide-react"
import { decidersOf, holeOf, keyOf, rulerOf, sameApprover, samplesOf, stepOf, type LadderPerson, type LadderStep } from "@/lib/procurement/approval-ladder"
import { cn } from "@/lib/utils"
import { Faces, type LimitWords } from "./words"

const COLORS = ["#ffe3cb", "#ffbd8a", "#ff9450", "#f0701f"]

/** A stop of the way; the arrow that leads to it stays with it when the way breaks into two lines. */
const Stop = ({ icon, title, sub, testId, first }: { icon: ReactNode; title: string; sub: string; testId?: string; first?: boolean }) => (
  <li className="flex min-w-0 items-center gap-2.5 @max-[560px]:flex-col @max-[560px]:items-start" data-testid={testId}>
    {!first && <ArrowRight aria-hidden className="h-[22px] w-[22px] shrink-0 text-[#ffb98f] @max-[560px]:ml-2.5 @max-[560px]:rotate-90" />}
    <span className="flex min-w-0 items-center gap-3">
      {icon}
      <span className="min-w-0"><b className="block text-[15.5px] font-semibold leading-tight">{title}</b><small className="block text-[13.5px] leading-snug text-[#dcc9ba]">{sub}</small></span>
    </span>
  </li>
)
const Sign = ({ children, lit }: { children: ReactNode; lit?: boolean }) => <span aria-hidden className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full [&_svg]:h-5 [&_svg]:w-5", lit ? "bg-[#c8450c] text-white" : "bg-white/15")}>{children}</span>

export function TryOrder({ steps, people, sum, onSum, words }: { steps: LadderStep[]; people: LadderPerson[]; sum: number; onSum: (sum: number) => void; words: LimitWords }) {
  const { t } = words
  const ruler = rulerOf(steps), at = stepOf(steps, sum), step = steps[at], place = ruler.placeOf(sum) * 100
  const hole = holeOf(step, people), way = hole ? step.who.slice(0, step.who.findIndex((one) => sameApprover(one, hole))) : step.who
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5">
        <p className="text-[17px] font-semibold">{t("try.title")}</p>
        <div className="flex flex-wrap gap-2">
          {samplesOf(steps).map((one) => (
            <button key={one} type="button" data-crm-color-role="toggle" aria-pressed={one === sum} onClick={() => onSum(one)} className="min-h-[40px] rounded-full border border-white/25 px-4 text-[14.5px] font-semibold text-[#fff8f2] transition-colors hover:border-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f] aria-pressed:border-[#fff8f1] aria-pressed:bg-[#fff8f1] aria-pressed:text-[#2a1c12]">{words.sum(one)}</button>
          ))}
        </div>
      </div>

      <div className="relative touch-pan-y pt-[52px]">
        <div className="flex gap-1">
          {steps.map((one, index) => (
            <div key={index} className="min-w-0 transition-[flex-grow] duration-300 motion-reduce:transition-none" style={{ flex: `${ruler.widths[index]} 1 0` }} data-testid={`ruler-${index}`} data-here={index === at || undefined}>
              <span aria-hidden className={cn("block h-[26px] rounded-[7px] transition-[background-color]", index === 0 && "rounded-l-[13px]", index === steps.length - 1 && "rounded-r-[13px]")} style={{ background: index === at ? COLORS[Math.min(index, 3)] : `color-mix(in srgb, ${COLORS[Math.min(index, 3)]} 42%, #3b2719)` }} />
              <b className={cn("mt-2.5 block text-sm font-semibold leading-snug @[560px]:text-base", index === at ? "text-[#fff8f2]" : "text-[#dcc9ba]")}>{words.range(steps, index)}</b>
            </div>
          ))}
        </div>
        <input type="range" min={0} max={1000} value={Math.round(place * 10)} aria-label={t("try.sum")} aria-valuetext={words.sum(sum)} data-testid="try-sum" onChange={(event) => onSum(ruler.sumAt(Number(event.target.value) / 1000))} className="peer absolute inset-x-0 top-0 m-0 h-[84px] w-full cursor-ew-resize opacity-0" />
        <div aria-hidden className="pointer-events-none absolute top-0 h-[84px] w-0 rounded-xl transition-[left] duration-200 before:absolute before:-left-0.5 before:bottom-0 before:top-10 before:w-1 before:rounded before:bg-white before:shadow-[0_2px_6px_#0007] motion-reduce:transition-none peer-focus-visible:[&>b]:ring-[3px] peer-focus-visible:[&>b]:ring-[#ff9b63]" style={{ left: `${place}%` }}>
          <b className={cn("absolute left-0 top-0 whitespace-nowrap rounded-xl bg-white px-3 py-1.5 text-[17px] font-bold tabular-nums leading-tight text-[#1c1815] shadow-[0_8px_18px_-8px_#000]", place < 7 ? "-translate-x-[22px]" : place > 93 ? "-translate-x-[calc(100%-22px)]" : "-translate-x-1/2")}>{words.sum(sum)}</b>
        </div>
      </div>

      <ol aria-live="polite" data-testid="try-way" data-waits={Boolean(hole)} className={cn("flex flex-wrap items-center gap-x-2.5 gap-y-3.5 rounded-[18px] px-[18px] py-4 @max-[560px]:flex-col @max-[560px]:items-start", hole ? "bg-[#5a3a12]" : "bg-white/[0.08]")}>
        <Stop first icon={<Sign><PenLine /></Sign>} title={t("way.written")} sub={t("way.writtenBy")} />
        {way.map((one) => <Stop key={keyOf(one)} icon={<Faces one={one} people={people} ring="ring-[#3a2a20]" onDark />} title={words.name(one)} sub={words.behind(one)} />)}
        {hole
          ? <Stop testId="way-waits" icon={<Faces one={hole} people={people} onDark />} title={t("way.waits")} sub={"role" in hole ? t("way.emptyRole", { role: words.name(hole) }) : `${words.name(hole)}: ${words.behind(hole)}`} />
          : <Stop testId="way-goes" icon={<Sign lit><PackageCheck /></Sign>} title={t("way.goes")} sub={t("way.goesHow")} />}
      </ol>
    </div>
  )
}

/** Whoever has nobody behind them, on any step: the first one is told above the steps. */
export const emptyStep = (steps: readonly LadderStep[], people: readonly LadderPerson[]) => steps.findIndex((step) => step.who.some((one) => !decidersOf(one, people).length))
