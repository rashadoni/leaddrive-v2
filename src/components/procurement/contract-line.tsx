"use client"

/** Where the contract of a purchase stands: made, waiting for a requisite, or not asked for. A tender, an auction and an order show the same line. */
import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowRight, FileSignature, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useLacks } from "@/components/record-card/contract-lacks"
import { Tag } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import type { ContractStanding } from "@/lib/clm/contract-requests"
import { useOrgModules } from "@/lib/client/use-org-modules"

const STATUS: Record<string, string> = { draft: "statusDraft", pending_approval: "statusPendingApproval", approved: "statusApproved", active: "statusActive", renewing: "statusRenewing", renewed: "statusRenewed", expired: "statusExpired", terminated: "statusTerminated", rejected: "statusRejected", cancelled: "statusCancelled" }
const LINE = "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3.5 py-2"

export function ContractLine({ contract, party, onAsk }: { contract: ContractStanding | null; party: string | null; /** An order asks by a press; a tender's winner and an auction's get theirs by themselves. */ onAsk?: () => Promise<void> }) {
  const t = useTranslations("procurement.contract"), tc = useTranslations("contracts"), lacks = useLacks(), modules = useOrgModules(), [busy, setBusy] = useState(false)
  if (!modules.has("contracts")) return null
  if (contract?.contract) return <Link href={`/contracts/${contract.contract.id}`} className={`${LINE} font-semibold hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`} data-testid="contract-line" data-state="made"><FileSignature className="size-5 text-orange-800 dark:text-orange-300" aria-hidden /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t("title")} № {contract.contract.number}</span><Tag tone={contract.contract.status === "active" ? "good" : "plain"}>{tc((STATUS[contract.contract.status] ?? "statusDraft") as never)}</Tag><ArrowRight className="size-4 text-muted-foreground" aria-hidden /></Link>
  if (contract?.dropped) return <p className={`${LINE} text-sm text-muted-foreground`} data-testid="contract-line" data-state="dropped">{t("dropped")}: {contract.dropped}</p>
  if (contract) return <Link href="/contracts/request" className={`${LINE} border-primary/60 hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`} data-testid="contract-line" data-state="waits"><FileSignature className="size-5 text-orange-800 dark:text-orange-300" aria-hidden /><span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]"><b className="block text-base">{t("waits")}</b>{contract.lacks.length ? `${t("lacks")}: ${lacks(contract.lacks, party)}` : t("look")}</span><ArrowRight className="size-4 text-muted-foreground" aria-hidden /></Link>
  if (!onAsk) return null
  return <div className={LINE} data-testid="contract-line" data-state="none"><FileSignature className="size-5 text-muted-foreground" aria-hidden /><span className="min-w-0 flex-1 basis-40 text-sm text-muted-foreground">{t("none")}</span><Button variant="outline" className="h-11 rounded-xl" disabled={busy} onClick={() => { setBusy(true); void onAsk().catch(() => { toast.error(t("failed")) }).finally(() => setBusy(false)) }} data-testid="contract-ask">{busy && <Loader2 className="mr-2 size-4 animate-spin" />}{t("make")}</Button></div>
}
