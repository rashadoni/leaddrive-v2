"use client"

/**
 * «Ezamiyyət əmri» → what the trip is paid by the day (owner 2026-12-25; src/lib/mtm/trip-allowance.ts). The CRM reads the
 * place and the days from the order being written and says the sum in one sentence; «Dəyiş» opens what may be chosen. A
 * place it does not know is asked, and so is the day of a country without a norm: nothing is guessed.
 */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Notice, Picture } from "@/components/mtm/attendance-document-parts"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { getCurrencySymbol } from "@/lib/currency"
import { cn } from "@/lib/utils"
import { payText } from "@/lib/mtm/positions"
import { countTripAllowance, isTripNorm, TRIP_NORMS, TRIP_PLACES_ABROAD, TRIP_PLACES_HOME, type TripAbout, type TripAllowanceDraft, type TripPlace } from "@/lib/mtm/trip-allowance"

const CHIP = "min-h-11 rounded-full border-2 bg-card px-4 text-[15px] font-semibold disabled:opacity-60"
const chosen = (on: boolean) => (on ? "border-orange-600 text-orange-700 dark:text-orange-300" : "border-border hover:border-foreground/40")

export function TripAllowance({ draft, trip, problem, disabled, onChange }: { draft: TripAllowanceDraft; trip: TripAbout; /** The field the server or «Davam et» refused, one of this block's. */ problem: { field: string; kind: string } | null; disabled: boolean; onChange: (next: TripAllowanceDraft) => void }) {
  const t = useTranslations("personnelTripAllowance"), locale = useLocale(), [opened, setOpened] = useState(false), [listed, setListed] = useState(false)
  const { sum, place, problem: missing } = countTripAllowance(draft, trip), named = trip.destination.trim().length > 1
  const money = (cents: number, currency: string) => `${payText(cents, locale)} ${getCurrencySymbol(currency)}`, days = (count: number) => t("days", { count })
  const abroad = place === "abroad" || (isTripNorm(place) && !TRIP_NORMS[place].home), home = isTripNorm(place) && TRIP_NORMS[place].home
  const said = problem ?? (missing && !missing.startsWith("allowance:") ? { field: missing.split(":")[0], kind: missing.split(":")[1] } : null)
  // A place nobody recognised and a day only a person can write open the block by themselves.
  const open = opened || Boolean(problem) || (named && missing !== null)
  const set = (next: Partial<TripAllowanceDraft>) => onChange({ ...draft, ...next })
  const choose = (next: TripPlace) => { setListed(false); set({ place: next, hotelDays: null, dailyDays: null, rate: "", currency: next === "abroad" ? "USD" : null }) }
  const wrong = (field: string) => (said?.field === field ? t(`problems.${field}.${said.kind}`) : null)
  const count = (field: "hotelDays" | "dailyDays", name: "allowanceHotelDays" | "allowanceDays", value: number) => <div className="min-w-0 max-w-[14rem] space-y-1.5">
    <label htmlFor={`template-${name}`} className="block text-sm font-semibold">{t(field)}</label>
    <Input id={`template-${name}`} type="number" min={0} className={cn("min-h-12 rounded-xl text-base", wrong(name) && PROBLEM_FIELD)} value={draft[field] ?? value} disabled={disabled} data-testid={`template-${name}`} onChange={(event) => set({ [field]: event.target.value === "" ? null : Number(event.target.value) })} />
    {wrong(name) ? <FieldProblem text={wrong(name)!} /> : <p className="text-xs text-muted-foreground">{t(`${field}Hint`)}</p>}</div>
  const tripDays = sum?.days ?? Math.max(1, Math.round((Date.parse(trip.to) - Date.parse(trip.from)) / 86_400_000) + 1 || 1)
  const place_ = (key: TripPlace) => t(`places.${key}`)

  return <section className="@container grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 border-t pt-4" data-testid="trip-allowance">
    <Picture name="settlement" className="h-11 w-11" />
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-3"><h4 className="text-base font-bold">{t("title")}</h4>
        {place ? <Button type="button" variant="ghost" size="sm" className="-mr-2 min-h-10 shrink-0 rounded-full px-3 text-orange-700 dark:text-orange-300" aria-expanded={open} disabled={disabled} data-testid="trip-allowance-change" onClick={() => setOpened(!open)}>{t(open ? "done" : "change")}</Button> : null}</div>
      {sum ? <><p className="text-xl font-extrabold tabular-nums" data-testid="trip-allowance-sum" aria-live="polite">{money(sum.total, sum.currency)}</p>
        <p className="text-[15px]">{sum.place === "abroad" ? "" : `${place_(sum.place)}: `}{sum.hotel ? `${t("hotelPart", { days: days(sum.hotel.days), rate: money(sum.hotel.rate, sum.currency) })}, ` : ""}{t(home && !draft.rate ? "dailyPart" : "wholePart", { days: days(sum.daily.days), rate: money(sum.daily.rate, sum.currency) })}{draft.hotel === "company" ? `. ${t("companyPays")}` : ""}</p></>
        : <p className="text-[15px] text-muted-foreground">{place === "none" ? t("byAccountant") : !named || !trip.from || !trip.to ? t("waits") : place ? t("dayMissing") : t("placeUnknown")}</p>}
      {sum && sum.over > 0 ? <div className="mt-2"><Notice tone="warn" testId="trip-allowance-over">{t("over", { sum: money(sum.over, sum.currency) })}</Notice></div> : null}
      {sum && sum.normTotal === null ? <div className="mt-2"><Notice tone="warn" testId="trip-allowance-unknown">{t("noNorm")}</Notice></div> : null}
      {open ? <div className="mt-4 space-y-5">
        <div className="space-y-2" id="template-allowance" tabIndex={-1}><p className="text-sm font-semibold">{t("where")}</p>
          <div className="flex flex-wrap gap-2">{TRIP_PLACES_HOME.map((key) => <button key={key} type="button" aria-pressed={place === key} disabled={disabled} data-testid={`trip-place-${key}`} onClick={() => choose(key)} className={cn(CHIP, chosen(place === key))}>{place_(key)} <span className="font-normal text-muted-foreground">{TRIP_NORMS[key].cents / 100} {getCurrencySymbol("AZN")}</span></button>)}
            <button type="button" aria-pressed={abroad || listed} disabled={disabled} data-testid="trip-place-list" onClick={() => setListed(!listed)} className={cn(CHIP, chosen(abroad || listed))}>{t("abroadList")}</button>
            <button type="button" aria-pressed={place === "none"} disabled={disabled} data-testid="trip-place-none" onClick={() => { choose("none"); setOpened(false) }} className={cn(CHIP, chosen(place === "none"))}>{t("places.none")}</button></div>
          {abroad || listed ? <div className="flex flex-wrap gap-2 rounded-2xl bg-muted/60 p-3">{[...TRIP_PLACES_ABROAD, "abroad" as const].map((key) => <button key={key} type="button" aria-pressed={place === key} disabled={disabled} data-testid={`trip-place-${key}`} onClick={() => choose(key)} className={cn(CHIP, chosen(place === key))}>{place_(key)}{key === "abroad" ? null : <span className="font-normal text-muted-foreground"> {TRIP_NORMS[key].cents / 100} {getCurrencySymbol(TRIP_NORMS[key].currency)}</span>}</button>)}</div> : null}
          {wrong("allowance") ? <FieldProblem text={wrong("allowance")!} /> : null}</div>
        {home || (isTripNorm(place) && abroad) ? <div className="space-y-2"><p className="text-sm font-semibold">{t("whoPays")}</p><div className="flex flex-wrap gap-2">{(["employee", "company"] as const).map((one) => <button key={one} type="button" aria-pressed={draft.hotel === one} disabled={disabled} data-testid={`trip-hotel-${one}`} onClick={() => set({ hotel: one })} className={cn(CHIP, chosen(draft.hotel === one))}>{t(`hotel.${one}`)}</button>)}</div></div> : null}
        {place && place !== "none" ? <div className="flex flex-wrap gap-4">
          {home && draft.hotel === "employee" && !draft.rate ? count("hotelDays", "allowanceHotelDays", tripDays > 1 ? tripDays : 0) : null}{count("dailyDays", "allowanceDays", tripDays)}
          <div className="min-w-0 max-w-[16rem] space-y-1.5"><label htmlFor="template-allowanceRate" className="block text-sm font-semibold">{t(home || (abroad && place !== "abroad" && draft.hotel === "employee") ? "ownRate" : "rate")}</label>
            <span className="flex gap-2"><Input id="template-allowanceRate" inputMode="decimal" className={cn("min-h-12 min-w-0 rounded-xl text-base", wrong("allowanceRate") && PROBLEM_FIELD)} value={draft.rate} disabled={disabled} data-testid="template-allowanceRate" onChange={(event) => set({ rate: event.target.value })} />
              {place === "abroad" ? <select aria-label={t("currency")} className="min-h-12 rounded-xl border bg-card px-3 text-base" value={draft.currency ?? "USD"} disabled={disabled} data-testid="trip-currency" onChange={(event) => set({ currency: event.target.value as "USD" | "EUR" | "AZN" })}>{["USD", "EUR", "AZN"].map((code) => <option key={code} value={code}>{code}</option>)}</select>
                : <span className="grid place-items-center text-[15px] text-muted-foreground" aria-hidden="true">{getCurrencySymbol(isTripNorm(place) ? TRIP_NORMS[place].currency : "AZN")}</span>}</span>
            {wrong("allowanceRate") ? <FieldProblem text={wrong("allowanceRate")!} /> : home ? <p className="text-xs text-muted-foreground">{t("ownRateHint")}</p> : null}</div></div> : null}
      </div> : null}
    </div>
  </section>
}
