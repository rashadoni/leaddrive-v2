"use client"

/**
 * Personnel → «Əmlak» (owner 2026-12-24, step 4 of docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»): who has what of
 * the company's. A card per person; somebody who has left and kept a thing stands first. Things are given and taken back on
 * the person's own card (attendance-employee-property.tsx).
 */
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { askJson } from "@/components/mtm/attendance-employee-pay"
import { DOCUMENTS_API as BASE, Face, Notice, Picture, useDay } from "@/components/mtm/attendance-document-parts"
import { cn } from "@/lib/utils"
import type { PropertyBook, PropertyBookRow } from "@/lib/mtm/employee-property-store"

const cardOf = (id: string) => `/mtm/attendance/people/${encodeURIComponent(id)}?tab=property`
const fold = (value: string) => value.toLocaleLowerCase("az").replaceAll("ı", "i").replaceAll("ə", "e").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
const SHOWN = 60

export function MtmAttendancePropertyPage() {
  const t = useTranslations("personnelProperty"), when = useDay()
  const [book, setBook] = useState<PropertyBook | null>(null), [failed, setFailed] = useState(false), [query, setQuery] = useState(""), [giving, setGiving] = useState(false), [who, setWho] = useState("")
  const load = useCallback(async () => {
    const answer = await askJson(`${BASE}/property`)
    if (answer.ok) { setBook(answer.data as PropertyBook); setFailed(false) } else setFailed(true)
  }, [])
  useEffect(() => { void load() }, [load])
  const wanted = fold(query.trim())
  const people = useMemo(() => {
    const groups = new Map<string, { employee: PropertyBookRow["employee"]; things: PropertyBookRow[] }>()
    for (const row of book?.held ?? []) { const group = groups.get(row.employee.id) ?? { employee: row.employee, things: [] }; group.things.push(row); groups.set(row.employee.id, group) }
    return [...groups.values()].filter(({ employee, things }) => !wanted || [employee.name, ...things.flatMap((one) => [one.name, one.number ?? ""])].some((text) => fold(text).includes(wanted)))
      .sort((a, b) => Number(b.employee.left) - Number(a.employee.left) || a.employee.name.localeCompare(b.employee.name, "az"))
  }, [book, wanted])
  const kept = (book?.held ?? []).filter((row) => row.employee.left).length, matching = (book?.people ?? []).filter((one) => !who.trim() || fold(one.name).includes(fold(who.trim()))), found = matching.slice(0, 12)
  return <div className="@container space-y-5" data-testid="property-page">
    <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t("pageTitle")}</h1>
      {book ? <Button type="button" className="min-h-12 rounded-full px-6" aria-expanded={giving} data-testid="property-page-give" onClick={() => setGiving(!giving)}>{t("add")}</Button> : null}</div>
    {failed ? <Notice tone="error">{t("loadFailed")} <button type="button" className="font-semibold underline" onClick={() => void load()}>{t("retry")}</button></Notice> : !book ? <p role="status" className="text-muted-foreground">{t("loading")}</p> : <>
      {giving ? <section className="rounded-3xl border bg-card p-4 sm:p-6" data-testid="property-page-who"><h2 className="mb-4 text-xl font-bold">{t("toWhom")}</h2><Input type="search" autoFocus className="mb-3 min-h-12 rounded-xl text-base" placeholder={t("searchPerson")} aria-label={t("searchPerson")} value={who} onChange={(event) => setWho(event.target.value)} />
        <div className="grid gap-2 @[40rem]:grid-cols-2 @[64rem]:grid-cols-3">{found.map((one) => <Link key={one.id} href={cardOf(one.id)} prefetch={false} data-testid="property-page-person" className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-transparent bg-muted/60 p-2.5 hover:border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Face name={one.name} /><span className="min-w-0"><span className="block break-words font-semibold leading-snug">{one.name}</span><span className="block break-words text-sm text-muted-foreground">{one.position}</span></span></Link>)}</div>{matching.length > found.length ? <p className="mt-3 text-sm text-muted-foreground" data-testid="property-page-more">{t("morePeople", { count: matching.length - found.length })}</p> : null}</section> : null}
      {!book.held.length ? <section className="flex flex-wrap items-center gap-5 rounded-3xl border bg-card p-6 sm:p-8" data-testid="property-page-empty"><Picture name="property" className="h-20 w-20" /><div className="min-w-0 flex-[1_1_18rem]"><h2 className="text-xl font-bold">{t("emptyTitle")}</h2><p className="mt-1.5 max-w-prose text-muted-foreground">{t("emptyHow")}</p></div></section> : <>
        <div className="flex flex-wrap items-center gap-3"><Input type="search" className="min-h-12 flex-[1_1_18rem] rounded-xl text-base" placeholder={t("search")} aria-label={t("search")} value={query} data-testid="property-search" onChange={(event) => setQuery(event.target.value)} />
          <p className="text-muted-foreground" data-testid="property-count">{t("count", { things: book.held.length, people: new Set(book.held.map((row) => row.employee.id)).size })}</p></div>
        {kept ? <Notice tone="warn" testId="property-left">{t("leftKept", { count: kept })}</Notice> : null}
        {people.length ? <div className="grid gap-4 @[48rem]:grid-cols-2 @[80rem]:grid-cols-3">{people.slice(0, SHOWN).map(({ employee, things }) => <section key={employee.id} className={cn("rounded-3xl border bg-card p-4 sm:p-5", employee.left && "border-l-4 border-l-amber-500")} data-testid="property-person">
          <div className="flex items-center gap-3"><Face name={employee.name} /><div className="min-w-0 flex-1"><Link href={cardOf(employee.id)} prefetch={false} className="break-words font-bold leading-snug underline-offset-4 hover:underline">{employee.name}</Link><p className="break-words text-sm text-muted-foreground">{employee.left ? t("left") : employee.position}</p></div></div>
          <ul className="m-0 mt-3 list-none space-y-2 p-0">{things.map((one) => <li key={one.id} className="rounded-xl bg-muted/60 px-3.5 py-2.5"><p className="break-words font-semibold leading-snug">{one.name}{one.number ? <span className="font-normal text-muted-foreground"> · № {one.number}</span> : null}</p><p className="text-sm text-muted-foreground">{t("since", { date: when.full(one.issuedOn) })}</p></li>)}</ul></section>)}</div>
          : <p className="py-6 text-center text-muted-foreground">{t("notFound")}</p>}
        {people.length > SHOWN ? <p className="text-sm text-muted-foreground">{t("morePeople", { count: people.length - SHOWN })}</p> : null}</>}
    </>}
  </div>
}
