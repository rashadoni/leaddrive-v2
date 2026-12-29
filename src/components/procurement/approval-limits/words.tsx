"use client"

/** The words and the small parts of «Təsdiq limitləri» (owner 2026-12-29, docs/mockups/approval-limits — «Давай, строй»). */
import { Fragment, type ReactNode } from "react"
import { UserX } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { numText } from "@/components/record-card/numbers"
import { getCurrencySymbol } from "@/lib/currency"
import type { Approver } from "@/lib/procurement/approval"
import { decidersOf, endOf, type LadderMissing, type LadderPerson, type LadderStep } from "@/lib/procurement/approval-ladder"
import { cn } from "@/lib/utils"

export interface LimitsAnswer {
  approvalRules: import("@/lib/procurement/approval").ApprovalRule[]
  currency: string
  people: LadderPerson[]
  missing: LadderMissing[]
  /** The sums of the last three months in the limits' currency; null — this reader sees no purchase prices. */
  recent: Array<number | null> | null
  /** The two other rules of the page: from which sum the company buys by tender, and whether only from approved suppliers. */
  tenderFrom: number | null
  onlyApprovedSuppliers: boolean
}

const nw = (part: ReactNode) => <span className="whitespace-nowrap">{part}</span>

export function useLimitWords({ people, missing, currency }: Pick<LimitsAnswer, "people" | "missing" | "currency">) {
  const t = useTranslations("procurement.approvalSettings")
  const tr = useTranslations("procurement.common.role")
  const locale = useLocale()
  const sum = (value: number) => `${numText(value, locale, 2)}\u00a0${getCurrencySymbol(currency)}`
  const first = (person: { name: string }) => person.name.trim().split(/\s+/)[0]
  const list = (names: string[], and: string) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`)
  const personOf = (id: string) => people.find((one) => one.id === id) ?? missing.find((one) => one.id === id)
  /** The name of a role or of the person. */
  const name = (one: Approver) => ("role" in one ? tr(one.role) : personOf(one.userId)?.name ?? t("unknownPerson"))
  /** The same inside a sentence: «руководитель», «финансист». */
  const said = (one: Approver) => ("role" in one ? t(`said.${one.role}`) : name(one))
  /** Who stands behind it. */
  const behind = (one: Approver): string => {
    const able = decidersOf(one, people)
    if ("userId" in one) return able.length ? t("onlyThis") : t(missing.find((other) => other.id === one.userId)?.left === false ? "closed" : "gone")
    return able.length > 3 ? t("severalPeople", { count: able.length }) : able.length ? list(able.map(first), t("or")) : t("nobody")
  }
  const range = (steps: readonly LadderStep[], index: number): ReactNode => {
    const end = endOf(steps, index)
    if (steps.length === 1) return t("range.all")
    if (index === 0) return t.rich("range.upTo", { sum: sum(end!), nw })
    return end === null ? t.rich("range.from", { sum: sum(steps[index].from), nw }) : t("range.between", { from: numText(steps[index].from, locale, 2), to: sum(end) })
  }
  /** The whole rule in one sentence. */
  const rule = (steps: readonly LadderStep[]): ReactNode => {
    const who = (index: number) => list(steps[index].who.map(said), t("and"))
    if (!steps.length) return t("rule.none")
    if (steps.length === 1) return t("rule.one", { who: who(0), n: steps[0].who.length })
    if (steps.length === 2) return t.rich("rule.two", { sum: sum(steps[1].from), first: who(0), second: who(1), n: steps[0].who.length, nw })
    if (steps.length > 4) return t("rule.long", { n: steps.length })
    return steps.map((step, index) => {
      const end = endOf(steps, index), n = String(step.who.length)
      return <Fragment key={step.from}>{index ? ", " : ""}{end === null ? t.rich("rule.last", { n, nw }) : t.rich(index ? "rule.part" : "rule.firstPart", { sum: sum(end), n, nw })}</Fragment>
    })
  }
  return { t, locale, sum, name, behind, range, rule }
}
export type LimitWords = ReturnType<typeof useLimitWords>

const TONES = ["bg-[#f2d3bb] text-[#4a2a17]", "bg-[#d7e6d3] text-[#24452b]", "bg-[#f6dfa8] text-[#5b4108]", "bg-[#e4d3e6] text-[#4d2f52]", "bg-[#f7cdc5] text-[#662a20]"]
const toneOf = (id: string) => TONES[[...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % TONES.length]
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toLocaleUpperCase("az")).join("")

/** The people behind an approver, as circles; nobody — an empty one. */
export function Faces({ one, people, small, ring, onDark }: { one: Approver; people: readonly LadderPerson[]; small?: boolean; ring?: string; onDark?: boolean }) {
  const able = decidersOf(one, people), size = small ? "h-[34px] w-[34px] text-[12.5px]" : "h-10 w-10 text-sm"
  if (!able.length) return <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full border-2 border-dashed border-[#d59a4a]", onDark ? "text-[#ffc46b]" : "text-amber-800 dark:text-amber-300", size)}><UserX className="h-4 w-4" /></span>
  return (
    <span className="flex shrink-0" aria-hidden>
      {able.slice(0, 3).map((person, index) => <span key={person.id} className={cn("grid shrink-0 place-items-center rounded-full font-semibold ring-2", size, toneOf(person.id), ring, index > 0 && "-ml-3")}>{initials(person.name)}</span>)}
    </span>
  )
}

/** The step's place on the stair. */
export function Stair({ at, of }: { at: number; of: number }) {
  const count = Math.max(of, 2), width = 36 / count
  return (
    <svg viewBox="0 0 44 44" className="h-11 w-11 shrink-0" aria-hidden>
      {Array.from({ length: count }, (_, index) => <rect key={index} x={4 + index * width + 1} y={38 - (index + 1) * (32 / count)} width={Math.max(width - 2, 1.5)} height={(index + 1) * (32 / count)} rx={3} className={index === at ? "fill-[#c8450c]" : "fill-[#e9ded4] dark:fill-[#4a4039]"} />)}
    </svg>
  )
}
