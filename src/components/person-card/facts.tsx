"use client"

/** The facts beside the history: what is known is text, what is missing is a button that opens the edit window. */
import type { ReactNode } from "react"
import { useTranslations } from "next-intl"
import { Plus } from "lucide-react"
import { Chip } from "./kit"

export interface Fact { label: string; value: ReactNode; sub?: string | null; /** Said on the button when there is no value; without it an empty fact is not drawn. */ add?: string; /** Something to do about it, on the same line. */ action?: { label: string; icon?: ReactNode; hint?: string; run: () => void } }

export function PersonFacts({ facts, onAdd, footer }: { facts: readonly Fact[]; onAdd?: () => void; footer?: ReactNode }) {
  const t = useTranslations("personCard")
  const shown = facts.filter((fact) => fact.value || (fact.add && onAdd))
  return (
    <section data-testid="card-facts" className="flex flex-col gap-4 rounded-2xl border bg-card p-4 sm:p-5">
      <h2 className="text-lg font-bold">{t("facts.title")}</h2>
      <dl className="flex flex-col gap-3.5">
        {shown.map((fact) => (
          <div key={fact.label}>
            <dt className="text-[13px] text-muted-foreground">{fact.label}</dt>
            <dd className="mt-0.5 text-[15px] font-medium leading-snug [overflow-wrap:anywhere]">
              {fact.value || <Chip icon={<Plus aria-hidden />} onClick={onAdd}>{fact.add}</Chip>}
              {fact.value && fact.sub && <span className="block text-[13px] font-normal text-muted-foreground">{fact.sub}</span>}
              {fact.value && fact.action && <span className="mt-1.5 block"><Chip icon={fact.action.icon} hint={fact.action.hint} onClick={fact.action.run} testId="card-fact-action">{fact.action.label}</Chip></span>}
            </dd>
          </div>
        ))}
      </dl>
      {footer}
    </section>
  )
}
