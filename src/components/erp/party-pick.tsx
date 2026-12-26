"use client"

/** Whom a paper of the settlements is about (ERP card 036): those with a debt or an advance stand first, the others are found by a word. */
import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { manat } from "@/components/erp/payment-parts"
import { isSum } from "@/components/erp/payment-state"
import { erpRequest } from "@/components/erp/request"
import { Badge } from "@/components/erp/work-parts"
import { Input } from "@/components/ui/input"
import type { OwedParty } from "@/lib/erp/payments-store"

export function PartyPick({ side, organization, problem = "", onPick }: { side: "customer" | "supplier"; organization: string; problem?: string; onPick: (party: { id: string; name: string }) => void }) {
  const t = useTranslations("erpWork.adjustment")
  const [search, setSearch] = useState("")
  const [found, setFound] = useState<{ of: string; parties: OwedParty[] } | null>(null)
  const query = new URLSearchParams({ side, ...(organization ? { organization } : {}), ...(search.trim() ? { search: search.trim() } : {}) }).toString()
  useEffect(() => {
    let live = true
    const timer = setTimeout(() => { erpRequest<{ parties: OwedParty[] }>(`/payments/parties?${query}`).then((read) => { if (live) setFound({ of: query, parties: read.parties }) }).catch(() => { if (live) setFound({ of: query, parties: [] }) }) }, query.includes("search=") ? 250 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [query])
  const parties = found?.of === query ? found.parties : null
  return (
    <div data-testid="party-pick">
      <h2 className="mb-3 text-xl font-extrabold leading-snug">{t(side === "supplier" ? "whichSupplier" : "whichBuyer")}</h2>
      {parties === null ? <Loader2 className="mb-3 size-5 animate-spin text-muted-foreground" aria-hidden /> : parties.length > 0 ? (
        <div className="mb-3 grid gap-2.5 @[34rem]:grid-cols-2 @[60rem]:grid-cols-3">{parties.map((one) => (
          <button key={one.id} type="button" onClick={() => onPick(one)} data-testid={`party-${one.id}`} className="flex min-h-[4.25rem] w-full items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 px-3.5 py-3 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Badge name={one.name} round /><span className="min-w-0"><b className="block break-words leading-snug">{one.name}</b><span className="block text-sm leading-snug text-muted-foreground">{[isSum(one.debt) ? t("debt", { sum: manat(one.debt) }) : "", isSum(one.advance) ? t("advance", { sum: manat(one.advance) }) : ""].filter(Boolean).join(" · ")}</span></span>
          </button>
        ))}</div>
      ) : <p className="mb-3 text-muted-foreground" data-testid="party-nobody">{t("nobody")}</p>}
      <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("findParty")} aria-label={t("findParty")} className="h-11 max-w-md" autoComplete="off" data-testid="party-search" />
      {problem && <FieldProblem text={problem} testId="problem-counterpartyId" />}
    </div>
  )
}
