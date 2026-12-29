"use client"

/**
 * One supplier: the dark band says how the company stands to them and what to do now; below — how they did, their papers, the
 * check in the tax registry, the prices agreed and the orders.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { ArrowLeft, Ban, BadgeCheck, ChevronRight, FileSearch, Loader2, Mail, Pencil, Phone, RotateCcw, RotateCw, Search, Send } from "lucide-react"
import { toast } from "sonner"
import { TaxCheckPanel } from "@/components/contracts/tax-check-panel"
import { Picture } from "@/components/erp/work-parts"
import { HelpButton } from "@/components/help/help-button"
import { OrderStatusBadge } from "@/components/procurement/status-badge"
import { Block, HERO, LIGHT, QUIET, sumText, useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { cn } from "@/lib/utils"
import type { Decision } from "@/lib/procurement/supplier-card/rules"
import type { SupplierAct, SupplierCard } from "@/lib/procurement/supplier-card/store"
import { SupplierPapers } from "./papers"
import { GroupTag, SUPPLIERS_ADDRESS, Stars, SupplierRefusal, starText, supplierRequest, useSupplierRefusal } from "./parts"
import { SupplierPrices } from "./prices"

type Answer = SupplierCard & { mayWrite: boolean; sums: boolean }
const FIELDS = ["name", "voen", "director", "phone", "email", "website", "city", "address"] as const
const FIELD = "min-h-[50px] w-full rounded-xl border-0 bg-[#fff8f1] px-3.5 text-base text-[#2a1c12] placeholder:text-[#8a7566] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ffb98f]"

export function SupplierCardPage({ id }: { id: string }) {
  const t = useTranslations("procurement.supplierCard"), locale = useLocale(), refusal = useSupplierRefusal(), { day } = useCardDays()
  const [card, setCard] = useState<Answer | null>(null), [problem, setProblem] = useState<"missing" | "failed" | null>(null), [busy, setBusy] = useState(false), [checking, setChecking] = useState(false)
  const [ask, setAsk] = useState<Decision | null>(null), [reason, setReason] = useState(""), [said, setSaid] = useState(""), [edit, setEdit] = useState<Record<string, string> | null>(null)
  const reads = useRef(0), contact = useRef<HTMLDivElement>(null)
  const load = useCallback(() => {
    const read = ++reads.current
    supplierRequest<Answer>(`/${id}`).then((next) => { if (read === reads.current) { setCard(next); setProblem(null) } }, (error) => { if (read === reads.current) setProblem(error instanceof SupplierRefusal && error.code === "NOT_FOUND" ? "missing" : "failed") })
  }, [id])
  useEffect(() => { load() }, [load])
  const run = async (act: SupplierAct, done?: string): Promise<{ emailed?: boolean } | null> => {
    setBusy(true); setSaid("")
    try { const out = await supplierRequest<{ emailed?: boolean }>(`/${id}`, "PATCH", act); if (done) toast.success(done); return out ?? {} } catch (error) { const words = refusal(error); setSaid(words); toast.error(words); return null } finally { setBusy(false); load() }
  }
  const check = async () => { setChecking(true); await run({ act: "check" }); setChecking(false); document.getElementById("supplier-check")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }) }
  const back = <Link href={SUPPLIERS_ADDRESS} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden />{t("back")}</Link>
  if (!card) return problem ? <div className="grid justify-items-center gap-3 py-16 text-center text-muted-foreground" data-testid={`supplier-${problem}`}><p>{t(problem)}</p>{problem === "failed" && <Button variant="outline" className="h-11 rounded-xl" onClick={load}><RotateCw className="mr-2 size-4" />{t("again")}</Button>}{back}</div> : <div className="flex justify-center py-24"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>

  const { group, rating, mayWrite } = card, fresh = card.papers.filter((one) => one.state === "fresh").length
  const go = (where: string) => document.getElementById(where)?.scrollIntoView?.({ behavior: "smooth", block: "start" })
  const startEdit = () => { setEdit(Object.fromEntries(FIELDS.map((one) => [one, card[one] ?? ""]))); setSaid(""); contact.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" }) }
  const open = (what: Decision) => { setAsk(what); setReason(""); setSaid("") }
  const act = (key: string, icon: ReactNode, onClick: () => void) => ({ key, icon, onClick })
  const yes = act("approve", <BadgeCheck aria-hidden />, () => open("approved")), no = act("close", <Ban aria-hidden />, () => open("closed")), registry = card.voen ? act("check", checking ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />, () => void check()) : act("voen", <Pencil aria-hidden />, startEdit)
  const acts = !mayWrite ? [] : group === "closed" ? [act("reopen", <RotateCcw aria-hidden />, () => void run({ act: "decide", decision: null }, t("done.reopened")))]
    : group === "papers" ? [act("look", <FileSearch aria-hidden />, () => go("supplier-papers")), yes] : group === "approved" ? [...(card.prices.some((one) => !one.expired) ? [act("order", <Send aria-hidden />, () => go("supplier-prices"))] : []), no] : group === "decide" ? [yes, ...(card.check ? [] : [registry]), no] : [registry, yes]
  const needsReason = ask === "closed" || (ask === "approved" && card.doubts.length > 0)
  const decide = async () => { if (ask && await run({ act: "decide", decision: ask, reason: reason.trim() || null }, t(ask === "closed" ? "done.closed" : "done.approved"))) setAsk(null) }
  const save = async () => { if (!edit) return; const changed = Object.fromEntries(FIELDS.filter((one) => edit[one].trim() !== (card[one] ?? "")).map((one) => [one, edit[one].trim() || (one === "name" ? "" : null)])); if (!Object.keys(changed).length || await run({ act: "contact", ...changed } as SupplierAct, t("done.saved"))) setEdit(null) }
  const facts = [
    { key: "onTime", picture: "documents/deadline", big: rating.onTime && `${rating.onTime.good} / ${rating.onTime.of}`, text: rating.onTime ? t("rate.onTimeText") : t("rate.onTimeNone") },
    ...(card.sums ? [{ key: "price", picture: "warehouse/price", big: rating.price && (rating.price.above === 0 ? t("rate.best") : `+${rating.price.above}%`), text: rating.price ? t(rating.price.above === 0 ? "rate.bestText" : "rate.priceText", { count: rating.price.of }) : t("rate.priceNone") }] : []),
    { key: "quality", picture: "documents/thanks", big: rating.quality && `${rating.quality.good} / ${rating.quality.of}`, text: rating.quality ? t("rate.qualityText") : t("rate.qualityNone") },
  ]
  return (
    <div className="@container mx-auto w-full max-w-[1400px] space-y-4 py-4" data-testid="supplier-card">
      <div className="flex flex-wrap items-center justify-between gap-2">{back}<HelpButton slug="procurement-suppliers" variant="label" /></div>
      <section className={HERO} data-testid="supplier-hero" data-group={group}>
        <div className="grid gap-5 p-4 @[760px]:grid-cols-[minmax(0,1fr)_minmax(0,320px)] @[760px]:gap-8 @[760px]:p-6">
          <div className="grid content-start gap-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h1 className="text-[21px] font-bold leading-tight [overflow-wrap:anywhere]" data-testid="supplier-name">{card.name}</h1><GroupTag group={group} onBand /></div>
            <p className="text-sm text-[#dcc9ba]">{[card.voen && `VÖEN ${card.voen}`, card.director, card.city].filter(Boolean).join(" · ") || t("noFacts")}</p>
            {ask ? (
              <form className="mt-1 grid max-w-[600px] gap-3" data-testid="supplier-ask" data-ask={ask} onSubmit={(event) => { event.preventDefault(); if (!busy && (!needsReason || reason.trim())) void decide() }} onKeyDown={(event) => { if (event.key === "Escape") setAsk(null) }}>
                <p className="text-[22px] font-bold leading-tight">{t(`decide.${ask}.title`)}</p>
                <p className="text-[#dcc9ba]">{t(`decide.${ask}.text`)}</p>
                {ask === "approved" && card.doubts.length > 0 && <ul className="grid gap-1.5" data-testid="supplier-doubts">{card.doubts.map((one) => <li key={one} className="rounded-xl bg-white/10 px-3.5 py-2.5 font-medium">{t(`doubt.${one}`)}</li>)}</ul>}
                {needsReason && <input autoFocus aria-label={t("why")} placeholder={t(ask === "closed" ? "why" : "whyYes")} value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} className={FIELD} data-testid="supplier-why" />}
                {said && <p role="alert" className="font-semibold text-[#ffb3a8]">{said}</p>}
                <div className="flex flex-wrap gap-2.5"><button type="submit" disabled={busy || (needsReason && !reason.trim())} className={LIGHT} data-testid="supplier-ask-yes">{busy && <Loader2 className="animate-spin" aria-hidden />}{t(`decide.${ask}.yes`)}</button><button type="button" className={QUIET} onClick={() => setAsk(null)}>{t("no")}</button></div>
              </form>
            ) : <>
              <p className={cn("mt-1 text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]", group === "closed" && "text-[#ffb3a8]")} data-testid="supplier-state">{t(`group.${group}`, { count: fresh })}</p>
              <p className="max-w-[60ch] text-[#dcc9ba] [overflow-wrap:anywhere]" data-testid="supplier-says">{card.decision ? [card.decisionReason && `«${card.decisionReason}»`, card.decidedBy, day(card.decidedAt)].filter(Boolean).join(" · ") : t(card.block ? "says.blocked" : `says.${group}`)}</p>
              {acts.length > 0 && <div className="mt-2 flex flex-wrap gap-2.5">{acts.map((one, index) => <button key={one.key} type="button" disabled={busy} className={index === 0 ? cn(LIGHT, "max-[480px]:w-full") : QUIET} onClick={one.onClick} data-testid={`supplier-act-${one.key}`}>{one.icon}{t(`act.${one.key}`)}</button>)}</div>}
            </>}
          </div>
          <div className="grid content-center gap-2.5 border-t border-white/15 pt-4 @[760px]:border-l @[760px]:border-t-0 @[760px]:pl-7 @[760px]:pt-0" data-testid="supplier-stars">
            <span className="text-[#dcc9ba]">{t("rating")}</span>
            {rating.stars === null ? <><Stars value={0} size="size-7" empty="text-white/25" /><span className="text-sm text-[#dcc9ba]">{t("tooFew")}</span></> : <span className="flex flex-wrap items-center gap-3"><b className="text-[34px] leading-none tabular-nums">{starText(rating.stars, locale)}</b><Stars value={rating.stars} size="size-7" empty="text-white/25" /></span>}
            {card.sums && card.spend.map((one) => <span key={one.currency} className="flex justify-between gap-3 text-sm"><span className="text-[#dcc9ba]">{t("spend")}</span><b className="tabular-nums">{sumText(one.totalAmount, one.currency, locale)}</b></span>)}
          </div>
        </div>
      </section>

      <ul className={cn("grid gap-3 @[620px]:grid-cols-2", facts.length === 3 && "@[900px]:grid-cols-3")} data-testid="supplier-rating">{facts.map((one) => <li key={one.key} className="flex items-center gap-3.5 rounded-[22px] bg-card p-4 shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] dark:border dark:shadow-none" data-testid={`rate-${one.key}`}><Picture name={one.picture} /><div className="min-w-0"><span className="text-sm text-muted-foreground">{t(`rate.${one.key}`)}</span>{one.big && <b className="block text-2xl leading-tight tabular-nums">{one.big}</b>}<span className="block text-sm text-muted-foreground">{one.text}</span></div></li>)}</ul>

      {mayWrite && <div id="supplier-papers" className="scroll-mt-24"><SupplierPapers card={card} busy={busy} run={run} reload={load} /></div>}
      {card.sums && <div id="supplier-prices" className="scroll-mt-24"><SupplierPrices card={card} busy={busy} mayWrite={mayWrite} run={run} /></div>}

      <div className="grid items-start gap-4 @[960px]:grid-cols-2">
        {mayWrite && <div id="supplier-check" className="min-w-0 scroll-mt-24">{card.voen ? <TaxCheckPanel value={checking ? { state: "busy" } : card.check ? { state: "done", check: card.check } : { state: "idle" }} where="card" onRecheck={() => void check()} />
          : <Block title={t("noVoen")} testId="supplier-no-voen"><div className="flex flex-wrap items-center gap-3.5"><Picture name="accounting/tax" /><p className="min-w-0 flex-1 basis-52 text-muted-foreground">{t("noVoenText")}</p><Button variant="outline" className="h-11 rounded-xl" onClick={startEdit}>{t("act.voen")}</Button></div></Block>}</div>}
        <div className="grid min-w-0 gap-4">
          <div ref={contact}><Block title={t("contact")} testId="supplier-contact" side={mayWrite && !edit && <Button variant="outline" className="h-11 rounded-xl px-3" onClick={startEdit} data-testid="supplier-edit"><Pencil className="mr-1.5 size-4" />{t("edit")}</Button>}>
            {edit ? <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (!busy) void save() }}><div className="grid gap-3 @[520px]:grid-cols-2">{FIELDS.map((one) => <label key={one} className={cn("grid gap-1.5 text-sm font-semibold", ["name", "address"].includes(one) && "@[520px]:col-span-2")}>{t(`field.${one}`)}<Input className="h-12 rounded-xl text-base" autoComplete={NO_AUTOFILL} inputMode={one === "voen" ? "numeric" : one === "email" ? "email" : one === "phone" ? "tel" : undefined} value={edit[one]} onChange={(event) => setEdit({ ...edit, [one]: event.target.value })} data-testid={`supplier-field-${one}`} /></label>)}</div>{said && <p role="alert" className="font-semibold text-red-700 dark:text-red-400">{said}</p>}<div className="flex gap-2"><Button type="submit" className="h-12 rounded-xl px-5 text-base" disabled={busy} data-testid="supplier-save">{t("save")}</Button><Button type="button" variant="ghost" className="h-12 rounded-xl" onClick={() => setEdit(null)}>{t("no")}</Button></div></form>
              : <div className="grid gap-3"><div className="flex flex-wrap gap-2">{card.phone && <Button variant="outline" asChild className="h-11 rounded-xl"><a href={`tel:${card.phone.replace(/[^\d+]/g, "")}`}><Phone className="mr-2 size-4" />{card.phone}</a></Button>}{card.email && <Button variant="outline" asChild className="h-11 max-w-full rounded-xl"><a href={`mailto:${card.email}`}><Mail className="mr-2 size-4 shrink-0" /><span className="truncate">{card.email}</span></a></Button>}</div><p className="text-muted-foreground [overflow-wrap:anywhere]">{[card.address, card.website].filter(Boolean).join(" · ") || (!card.phone && !card.email ? t("noContact") : "")}</p></div>}
          </Block></div>
          <Block title={t("orders")} testId="supplier-orders">
            {!card.orders.length ? <p className="text-muted-foreground">{t("noOrders")}</p> : <ul className="divide-y">{card.orders.map((one) => <li key={one.id}><Link href={`/procurement/orders/${one.id}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl px-2 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="grid min-w-0 flex-1 gap-1"><span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">{one.number}<OrderStatusBadge status={one.status} /></span><span className="text-sm text-muted-foreground">{[day(one.at), one.mark && t(`mark.${one.mark}`)].filter(Boolean).join(" · ")}</span></span>{card.sums && <span className="shrink-0 font-semibold tabular-nums">{sumText(one.totalAmount, one.currency, locale)}</span>}<ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden /></Link></li>)}</ul>}
          </Block>
        </div>
      </div>
    </div>
  )
}
