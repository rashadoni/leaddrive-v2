"use client"

/** One section of «Ввод остатков» (ERP card 042): the simple look by what the section is, or the program's form with its columns. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { OpeningBudget, OpeningMoney, OpeningVat } from "@/components/erp/opening-simple"
import { OpeningDebts } from "@/components/erp/opening-debts"
import { Back, BackToOpening, Failed, Page, Waiting } from "@/components/erp/opening-parts"
import { OpeningSheet } from "@/components/erp/opening-sheet"
import { homePage, sectionPage, useOpeningSection, useSectionStart, type SectionStart } from "@/components/erp/opening-state"
import { GO } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { LookSwitch, useLook, type Look } from "@/components/erp/work-parts"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { isDebtSection, isOpeningSection, type OpeningSection } from "@/lib/erp/opening-balances"
import { cn } from "@/lib/utils"

export function OpeningSectionPage() {
  const params = useParams<{ section: string }>()
  const query = useSearchParams()
  const [look, setLook] = useLook()
  const section = params?.section ?? ""
  const organization = query?.get(ORGANIZATION_PARAM) ?? ""
  if (!isOpeningSection(section) || !organization) return <Page><BackToOpening organization={organization} /></Page>
  return <Read key={`${section}|${organization}`} section={section} organization={organization} look={look} setLook={setLook} file={query?.get("file") === "1"} card={query?.get("card") ?? ""} />
}

function Read({ section, organization, look, setLook, file, card }: { section: OpeningSection; organization: string; look: Look | null; setLook: (look: Look) => void; file: boolean; card: string }) {
  const t = useTranslations("erpWork.opening")
  const { start, failed, reread } = useSectionStart(section, organization)
  if (failed?.code === "OPENING_DAY_REQUIRED") return <Page><BackToOpening organization={organization} /><p className="rounded-2xl bg-muted/60 p-4" data-testid="opening-no-day">{t("noDay")} <Link href={homePage(organization)} className={cn("font-semibold hover:underline", GO)}>{t("chooseDay")}</Link></p></Page>
  if (!start || !look) return <Page><BackToOpening organization={organization} />{failed ? <Failed text={failed.text} /> : <Waiting />}</Page>
  // The VAT of sales is the accountant's alone: it has no simple look, for it moves nothing.
  const simple = look === "simple" && section !== "sales_vat"
  return <Opened key={`${start.document.id ?? "new"}|${start.document.updatedAt}|${simple}`} start={start} simple={simple} look={look} setLook={setLook} reread={reread} file={file} card={card} />
}

function Opened({ start, simple, look, setLook, reread, file, card }: { start: SectionStart; simple: boolean; look: Look; setLook: (look: Look) => void; reread: () => void; file: boolean; card: string }) {
  const work = useOpeningSection({ start, simple, onSaved: reread })
  const guard = useLeaveGuard(work.dirty)
  const { section } = work
  const looks = section === "sales_vat" ? null : <LookSwitch look={look} onChange={setLook} />
  // A card opened from a payment or a report: its row is brought into view.
  useEffect(() => { if (card) document.querySelector(`[data-card="${CSS.escape(card)}"]`)?.scrollIntoView?.({ block: "center" }) }, [card])
  return (
    <>
      {!simple ? <OpeningSheet work={work} looks={looks} card={card} onSaved={reread} /> : isDebtSection(section) ? <OpeningDebts work={work} looks={looks} file={file} card={card} onSaved={reread} />
        : section === "money" ? <OpeningMoney work={work} looks={looks} onSaved={reread} /> : section === "budget" ? <OpeningBudget work={work} looks={looks} onSaved={reread} /> : <OpeningVat work={work} looks={looks} card={card} />}
      <LeaveGuardDialog guard={guard} />
    </>
  )
}

/** The address of a document of the balances, or of the card of a row: it is opened in its section (rule A-80). */
export function OpeningDocumentPage() {
  const t = useTranslations("erpWork.opening")
  const problemText = useErpProblem()
  const router = useRouter()
  const id = useParams<{ id: string }>()?.id ?? ""
  const [failed, setFailed] = useState("")
  useEffect(() => {
    let live = true
    erpRequest<{ place: { legalEntityId: string; section: OpeningSection; card: string | null } }>(`/opening/place?document=${encodeURIComponent(id)}`)
      .then(({ place }) => { if (live) router.replace(`${sectionPage(place.section, place.legalEntityId)}${place.card ? `&card=${encodeURIComponent(place.card)}` : ""}`) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, problemText, router])
  return <Page><Back href="/accounting/settings/opening">{t("title")}</Back>{failed ? <Failed text={failed} /> : <Waiting />}</Page>
}
