"use client"

import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { CalendarPlus, MessageCircle, Pencil, Search, UserPlus, Users, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CrmSection } from "@/components/ui/crm-section"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { formatSignerPhone } from "@/lib/esign/signer-contact"
import { formatDate, formatTime } from "@/lib/format-date"
import { birthdayText, nextBirthday } from "@/lib/contacts/birthday"
import { birthdayDraft, birthdayOf } from "@/components/contacts/birthday-input"
import { OwnFieldsWorthButtons, OwnFieldsWorthNotice, useOwnFieldsForm } from "@/components/custom-fields/own-fields-form"
import { readOwnFieldsAccess, useOwnValueText } from "@/components/custom-fields/own-fields-panel"
import { isEmptyOwnValue, type OwnFieldProblem, type OwnFieldValue } from "@/lib/custom-fields/own-fields"
import { dateInputValueInTimezone } from "@/lib/timezone"
import { whatsAppLink } from "@/lib/booking/birthday-greeting"
import type { HeardFrom } from "@/lib/booking/client-details"
import type { BookingClientDetails } from "@/lib/booking/clients"
import { avatarStyle, initials } from "./booking-client-face"
import { BIRTHDAYS_KEY, BookingBirthdays } from "./booking-birthdays"
import { BookingClientExtra, useFavouriteLabel, type ClientExtra } from "./booking-client-extra"
import { BookingCreatePanel } from "./booking-create-panel"

/**
 * «Müştərilər» — owner 2026-12-13 (mockup «Клиенты», «Давай»). The list of everyone who booked and
 * everyone added by hand, the four tiles over it, and the card of the client picked in it: their
 * visits, their details, «Записать на визит», «Написать в WhatsApp», «Изменить». Every number comes
 * from the server over the whole list (lib/booking/clients); the screen only draws it.
 */

type ClientType = "contact" | "lead"
type Origin = "whatsapp" | "link" | "phone" | "staff" | "manual"
type Filter = "all" | "upcoming" | "away"
type VisitState = "done" | "upcoming" | "cancelled" | "no_show"

export interface BookingClientListRow {
  type: ClientType
  id: string
  name: string
  phone: string | null
  email: string | null
  origin: Origin
  visits: number
  missed: number
  lastVisit: string | null
  nextVisit: string | null
  firstAt: string
}
interface ListPage {
  items: BookingClientListRow[]
  matching: number
  stats: { total: number; fresh: number; upcoming: number; away: number; heard?: Array<{ from: HeardFrom; count: number }> }
  nextOffset: number | null
  mayAdd: boolean
}
interface ClientCard extends BookingClientListRow {
  note: string | null
  details: BookingClientDetails
  canEditDetails: boolean
  canEdit: boolean
  canLink: boolean
  visitsList: Array<{ id: string; startsAt: string; state: VisitState; title: string; hostName: string | null; bookedAs: string | null }>
}
interface ClientRef { type: ClientType; id: string; name: string }

const CLIENTS_API = "/api/v1/bookings/clients"
const NO_DETAILS: BookingClientDetails = { birthday: null, instagram: null, heardFrom: null, preferredHost: null, customFields: {} }
const INTL: Record<string, string> = { az: "az-AZ", ru: "ru-RU", en: "en-GB" }
const ORIGIN_STYLE: Record<Origin, string> = {
  whatsapp: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
  link: "bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300",
  phone: "bg-violet-50 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300",
  staff: "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
  manual: "bg-muted text-muted-foreground",
}
const STATE_STYLE: Record<VisitState, string> = {
  done: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
  upcoming: "bg-primary/10 text-primary",
  cancelled: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300",
  no_show: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300",
}
/** One look for every number: a card made here keeps «+994501234567», an older one «+994 50 123 45 67». */
function shownPhone(phone: string): string {
  const compact = phone.replace(/[\s().-]/g, "")
  return /^\+994\d{9}$/.test(compact) ? formatSignerPhone(compact) : phone
}
const keyOf = (client: { type: ClientType; id: string }) => `${client.type}:${client.id}`
function parseKey(value: string | null): { type: ClientType; id: string } | null {
  const match = value?.match(/^(contact|lead):(.+)$/)
  return match ? { type: match[1] as ClientType, id: match[2] } : null
}

async function readJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" })
  const body = await response.json().catch(() => null) as { data?: T } | null
  if (!response.ok || !body?.data) throw new Error(String(response.status))
  return body.data
}

export function BookingClientsPanel({ timezone, pages, hosts }: {
  timezone: string
  pages: { id: string; title: string; hostIds: string[]; category?: string | null }[]
  hosts: { id: string; name: string }[]
}) {
  const t = useTranslations("booking")
  const locale = INTL[useLocale()] ?? "az-AZ"
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const queryClient = useQueryClient()
  const [search, setSearch] = useState("")
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<Filter>("all")
  const [editing, setEditing] = useState<{ mode: "new" | "edit"; client?: ClientCard; name?: string } | null>(null)
  const [visitFor, setVisitFor] = useState<ClientCard | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const selected = parseKey(params.get("client"))
  useEffect(() => { const timer = window.setTimeout(() => setQuery(search.trim()), 300); return () => window.clearTimeout(timer) }, [search])

  const list = useInfiniteQuery({
    queryKey: ["booking-clients-list", query, filter],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => readJson<ListPage>(`/api/v1/bookings/clients?${new URLSearchParams({ view: "list", q: query, filter, offset: String(pageParam) })}`, signal),
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    retry: false,
  })
  const first = list.data?.pages[0]
  const rows = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data])
  const card = useQuery({
    queryKey: ["booking-client", selected ? keyOf(selected) : null],
    enabled: Boolean(selected),
    retry: false,
    queryFn: ({ signal }) => readJson<ClientCard>(`/api/v1/bookings/clients/${selected!.type}/${encodeURIComponent(selected!.id)}`, signal),
  })

  const dayOf = (iso: string) => formatDate(iso, locale, { day: "numeric", month: "short", timeZone: timezone })
  const momentOf = (iso: string) => `${dayOf(iso)}, ${formatTime(iso, locale, { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: timezone })}`

  function select(client: { type: ClientType; id: string } | null) {
    const next = new URLSearchParams(params.toString())
    if (client) next.set("client", keyOf(client))
    else next.delete("client")
    router.replace(`${pathname}${next.size ? `?${next}` : ""}`, { scroll: false })
    if (client) window.setTimeout(() => cardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60)
  }
  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["booking-clients-list"] })
    // The staff form's own search keeps its answers for half a minute.
    void queryClient.invalidateQueries({ queryKey: ["booking-clients"] })
    void queryClient.invalidateQueries({ queryKey: ["booking-client"] })
    void queryClient.invalidateQueries({ queryKey: BIRTHDAYS_KEY })
  }

  const tiles = [
    { label: t("clientsTileTotal"), value: first?.stats.total },
    { label: t("clientsTileFresh"), value: first?.stats.fresh },
    { label: t("clientsTileUpcoming"), value: first?.stats.upcoming },
    { label: t("clientsTileAway"), value: first?.stats.away },
  ]
  const filters: Array<[Filter, string]> = [["all", t("clientsFilterAll")], ["upcoming", t("clientsFilterUpcoming")], ["away", t("clientsFilterAway")]]
  const typed = search.trim()

  return (
    <section className="space-y-4" data-testid="booking-clients" aria-label={t("clientsTab")}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-3xl text-sm text-muted-foreground">{t("clientsHint")}</p>
        {/* One filled button at a time: with a card open that is the card's «Vizitə yaz». */}
        {first?.mayAdd ? <Button variant={selected ? "outline" : undefined} onClick={() => setEditing({ mode: "new" })}><UserPlus aria-hidden="true" className="h-4 w-4" />{t("clientsNew")}</Button> : null}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-xl border border-border bg-card px-4 py-3 text-card-foreground">
            <p className="text-2xl font-semibold tabular-nums">{tile.value ?? "—"}</p>
            <p className="text-xs text-muted-foreground">{tile.label}</p>
          </div>
        ))}
      </div>
      {first?.stats.heard?.length ? (
        <p className="text-xs text-muted-foreground" data-testid="booking-clients-heard">
          {t("clientsHeardAll")}: {first.stats.heard.map((row) => `${t(`clientsHeard_${row.from}`)} — ${row.count}`).join(" · ")}
        </p>
      ) : null}

      <BookingBirthdays onOpen={select} />

      <CrmSection className="overflow-hidden p-0 sm:p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <div className="relative min-w-0 flex-[1_1_16rem]">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label={t("clientsSearch")} placeholder={t("clientsSearch")} className="pl-9" value={search} onChange={(event) => setSearch(event.target.value)} />
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label={t("clientsFilters")}>
            {filters.map(([value, label]) => (
              <Button key={value} size="sm" variant={filter === value ? "selected" : "outline"} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</Button>
            ))}
          </div>
        </div>
        {list.isError ? <p role="alert" className="p-4 text-sm text-destructive">{t("clientsLoadFailed")}</p>
          : list.isLoading ? <p role="status" className="p-8 text-center text-sm text-muted-foreground">{t("workspaceLoading")}</p>
            : rows.length === 0 ? (
              <div className="px-4 py-10 text-center">
                {typed || filter !== "all" ? <>
                  <p className="text-sm text-muted-foreground">{t("clientsNothingFound")}</p>
                  {typed && first?.mayAdd ? <Button className="mt-3" variant="outline" onClick={() => setEditing({ mode: "new", name: /\d{3}/.test(typed) ? "" : typed })}><UserPlus aria-hidden="true" className="h-4 w-4" />{t("clientsAddTyped", { name: typed })}</Button> : null}
                </> : <>
                  <Users aria-hidden="true" className="mx-auto mb-3 h-7 w-7 text-muted-foreground" />
                  <h2 className="font-medium">{t("clientsEmpty")}</h2>
                  <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">{t("clientsEmptyHint")}</p>
                </>}
              </div>
            ) : (
              <div role="list" aria-busy={list.isFetching}>
                <div aria-hidden="true" className="hidden grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_5rem_minmax(0,1fr)_minmax(0,1.2fr)] gap-4 border-b border-border px-4 py-2 text-xs font-medium text-muted-foreground md:grid">
                  <span>{t("clientsColClient")}</span><span>{t("clientsColOrigin")}</span><span>{t("clientsColVisits")}</span><span>{t("clientsColLast")}</span><span>{t("clientsColNext")}</span>
                </div>
                {rows.map((row) => {
                  // A link may name another card of the same person; the opened card says which row is theirs.
                  const active = selected !== null && keyOf(card.data ?? selected) === keyOf(row)
                  return (
                    <div role="listitem" key={keyOf(row)} className="border-b border-border last:border-b-0">
                      <button
                        type="button"
                        data-testid="booking-client-row"
                        aria-pressed={active}
                        onClick={() => select(row)}
                        className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-left text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:grid-cols-[minmax(0,2.2fr)_minmax(0,1.2fr)_5rem_minmax(0,1fr)_minmax(0,1.2fr)] ${active ? "bg-primary/5" : ""}`}
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <span aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${avatarStyle(row.id)}`}>{initials(row.name)}</span>
                          <span className="min-w-0">
                            <span className="block truncate font-medium">{row.name}</span>
                            <span className="block truncate text-xs text-muted-foreground tabular-nums">{row.phone ? shownPhone(row.phone) : t("clientsNoPhone")}</span>
                          </span>
                        </span>
                        <span className="hidden md:block"><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${ORIGIN_STYLE[row.origin]}`}>{t(`clientsOrigin_${row.origin}`)}</span></span>
                        <span className="text-right text-xs text-muted-foreground tabular-nums md:text-left md:text-sm md:text-foreground">
                          <span className="md:hidden">{t("clientsVisitsShort", { count: row.visits })}</span>
                          <span className="hidden md:inline">{row.visits}</span>
                        </span>
                        <span className="hidden md:block">{row.lastVisit ? dayOf(row.lastVisit) : "—"}</span>
                        <span className="col-span-2 md:col-span-1">{row.nextVisit ? <span className="text-xs font-semibold text-primary">{momentOf(row.nextVisit)}</span> : <span className="hidden text-muted-foreground md:inline">—</span>}</span>
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
        {rows.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2 text-xs text-muted-foreground">
            <span>{t("clientsShowing", { shown: rows.length, total: first?.matching ?? rows.length })}</span>
            {list.hasNextPage ? <Button size="sm" variant="outline" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{t("clientsMore")}</Button> : null}
          </div>
        ) : null}
      </CrmSection>
      <p className="text-xs text-muted-foreground">{t("clientsLegend")}</p>

      <div ref={cardRef} className="scroll-mt-4">
        {!selected ? (
          rows.length ? <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t("clientsPick")}</p> : null
        ) : card.isError ? (
          <CrmSection tone="warning" role="status">{t("clientsCardMissing")}</CrmSection>
        ) : !card.data ? (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">{t("workspaceLoading")}</p>
        ) : (
          <ClientCardView
            card={card.data}
            dayOf={dayOf}
            momentOf={momentOf}
            timezone={timezone}
            canBook={pages.length > 0}
            onBook={() => setVisitFor(card.data!)}
            onEdit={() => setEditing({ mode: "edit", client: card.data! })}
            onClose={() => select(null)}
            onOpenVisit={(id) => router.push(`/meetings?booking=${encodeURIComponent(id)}`)}
          />
        )}
      </div>

      {editing ? (
        <ClientDialog
          key={editing.mode === "edit" ? keyOf(editing.client!) : "new"}
          mode={editing.mode}
          client={editing.client}
          initialName={editing.name}
          hosts={hosts}
          onClose={() => setEditing(null)}
          onSaved={(client, mode) => {
            setEditing(null)
            toast.success(mode === "new" ? t("clientsSaved", { name: client.name }) : t("clientsUpdated"))
            setSearch("")
            refresh()
            select(client)
          }}
          onOpenExisting={(client) => { setEditing(null); select(client) }}
          onBookExisting={(client, phone, email) => {
            setEditing(null)
            setVisitFor({ ...client, phone, email, origin: "manual", visits: 0, missed: 0, lastVisit: null, nextVisit: null, firstAt: "", note: null, details: NO_DETAILS, canEditDetails: false, canEdit: false, canLink: true, visitsList: [] })
          }}
        />
      ) : null}

      {visitFor ? (
        <Dialog open onOpenChange={(open) => { if (!open) setVisitFor(null) }} widthClassName="max-w-3xl" maxHeightClassName="max-h-[92vh]">
          <DialogHeader><DialogTitle>{t("clientsVisitTitle", { name: visitFor.name })}</DialogTitle></DialogHeader>
          <DialogContent>
            {pages.length === 0 ? <p className="text-sm text-muted-foreground">{t("clientsVisitNoServices")}</p> : (
              <BookingCreatePanel
                pages={pages}
                hosts={hosts}
                timezone={timezone}
                preferredHostId={visitFor.details.preferredHost?.id}
                initialClient={{ link: { type: visitFor.type, id: visitFor.id, name: visitFor.name, subtitle: visitFor.phone ?? visitFor.email ?? "" }, phone: visitFor.phone ?? "", email: visitFor.email, linkable: visitFor.canLink }}
                onSaved={() => { setVisitFor(null); toast.success(t("clientsVisitSaved")); refresh() }}
              />
            )}
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  )
}

function ClientCardView({ card, dayOf, momentOf, timezone, canBook, onBook, onEdit, onClose, onOpenVisit }: {
  card: ClientCard
  dayOf: (iso: string) => string
  momentOf: (iso: string) => string
  timezone: string
  canBook: boolean
  onBook: () => void
  onEdit: () => void
  onClose: () => void
  onOpenVisit: (id: string) => void
}) {
  const t = useTranslations("booking")
  const modules = useOrgModules()
  const whatsapp = whatsAppLink(card.phone)
  const facts = [
    { label: t("clientsFactVisits"), value: String(card.visits) },
    { label: t("clientsFactMissed"), value: String(card.missed) },
    { label: t("clientsFactLast"), value: card.lastVisit ? dayOf(card.lastVisit) : "—" },
    { label: t("clientsFactNext"), value: card.nextVisit ? momentOf(card.nextVisit) : "—" },
  ]
  return (
    <CrmSection className="overflow-hidden p-0 sm:p-0" data-testid="booking-client-card" aria-label={card.name}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4 sm:p-5">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className={`grid h-12 w-12 shrink-0 place-items-center rounded-full text-base font-bold ${avatarStyle(card.id)}`}>{initials(card.name)}</span>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">{card.name}</h2>
            <p className="text-sm text-muted-foreground tabular-nums">{card.phone ? shownPhone(card.phone) : t("clientsNoPhone")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canBook ? <Button onClick={onBook}><CalendarPlus aria-hidden="true" className="h-4 w-4" />{t("clientsBook")}</Button> : null}
          {whatsapp ? <Button variant="outline" asChild><a href={whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle aria-hidden="true" className="h-4 w-4" />{t("clientsWrite")}</a></Button> : null}
          {card.canEdit ? <Button variant="outline" onClick={onEdit}><Pencil aria-hidden="true" className="h-4 w-4" />{t("clientsEdit")}</Button> : null}
          <Button variant="ghost" size="icon" aria-label={t("clientsClose")} onClick={onClose}><X className="h-4 w-4" /></Button>
        </div>
      </div>
      <dl className="grid grid-cols-2 border-b border-border lg:grid-cols-4">
        {facts.map((fact) => (
          <div key={fact.label} className="border-border px-4 py-3 odd:border-r lg:border-r lg:last:border-r-0 sm:px-5">
            <dd className="text-lg font-semibold tabular-nums">{fact.value}</dd>
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
          </div>
        ))}
      </dl>
      <div className="grid lg:grid-cols-2">
        <section className="p-4 sm:p-5" aria-label={t("clientsVisits")}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientsVisits")}</h3>
          {card.visitsList.length === 0 ? <p className="text-sm text-muted-foreground">{t("clientsNoVisits")}</p> : (
            <ul className="divide-y divide-border">
              {card.visitsList.map((visit) => (
                <li key={visit.id}>
                  <button type="button" onClick={() => onOpenVisit(visit.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-2 text-left sm:grid-cols-[6.5rem_minmax(0,1fr)_auto] text-sm hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="col-span-2 text-xs text-muted-foreground tabular-nums sm:col-span-1">{visit.state === "upcoming" ? momentOf(visit.startsAt) : dayOf(visit.startsAt)}</span>
                    <span className="min-w-0">
                      <span className="block break-words">{visit.title}{visit.hostName ? ` · ${visit.hostName}` : ""}</span>
                      {visit.bookedAs ? <span className="block break-words text-xs text-muted-foreground">{t("clientsBookedAs", { name: visit.bookedAs })}</span> : null}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATE_STYLE[visit.state]}`}>{t(`clientsState_${visit.state}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="border-t border-border p-4 sm:p-5 lg:border-l lg:border-t-0" aria-label={t("clientsDetails")}>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("clientsDetails")}</h3>
          <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("clientsPhone")}</dt><dd className="tabular-nums">{card.phone ? shownPhone(card.phone) : "—"}</dd>
            <dt className="text-muted-foreground">{t("clientsEmail")}</dt><dd className="break-all">{card.email ?? "—"}</dd>
            <dt className="text-muted-foreground">{t("clientsCame")}</dt><dd>{t(`clientsOrigin_${card.origin}`)}</dd>
            <DetailRows details={card.details} timezone={timezone} />
            <dt className="text-muted-foreground">{t("clientsNote")}</dt><dd className="whitespace-pre-line">{card.note ?? "—"}</dd>
          </dl>
          {/* The same card in the CRM, where the organisation has it and this person may open it. */}
          {card.canLink && modules.has(card.type === "contact" ? "crm" : "sales") ? (
            <Button className="mt-3" variant="outline" size="sm" asChild>
              <Link href={`/${card.type === "contact" ? "contacts" : "leads"}/${encodeURIComponent(card.id)}`}>{t(card.type === "contact" ? "clientsOpenContact" : "clientsOpenLead")}</Link>
            </Button>
          ) : null}
        </section>
      </div>
    </CrmSection>
  )
}

/** The optional details, only those somebody filled: an empty row of «—» for each would bury the number. */
function DetailRows({ details, timezone }: { details: BookingClientDetails; timezone: string }) {
  const t = useTranslations("booking")
  const locale = useLocale()
  const favourite = useFavouriteLabel()
  const valueText = useOwnValueText()
  const filled = Object.entries(details.customFields).filter(([, value]) => !isEmptyOwnValue(value))
  const own = useQuery({
    queryKey: ["booking-client-own-fields"], enabled: filled.length > 0, retry: false,
    queryFn: ({ signal }) => fetch(`${CLIENTS_API}/own-fields`, { signal, cache: "no-store" }).then((response) => response.json()).then(readOwnFieldsAccess),
  })
  const { birthday, instagram, heardFrom, preferredHost } = details
  const inDays = birthday ? nextBirthday(birthday, dateInputValueInTimezone(new Date(), timezone)).inDays : null
  const term = "text-muted-foreground"
  return <>
    {birthday ? <><dt className={term}>{t("clientsBirthday")}</dt><dd>{birthdayText(birthday, locale)}{inDays !== null && inDays <= 7 ? <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">{inDays === 0 ? t("birthdaysToday") : inDays === 1 ? t("birthdaysTomorrow") : t("birthdaysIn", { count: inDays })}</span> : null}</dd></> : null}
    {instagram ? <><dt className={term}>{t("clientsInstagram")}</dt><dd><a className="break-all text-primary hover:underline" href={`https://www.instagram.com/${encodeURIComponent(instagram)}/`} target="_blank" rel="noopener noreferrer">@{instagram}</a></dd></> : null}
    {heardFrom ? <><dt className={term}>{t("clientsHeard")}</dt><dd>{t(`clientsHeard_${heardFrom}`)}</dd></> : null}
    {preferredHost ? <><dt className={term}>{favourite ?? t("clientsPreferredHost")}</dt><dd>{preferredHost.name}</dd></> : null}
    {(own.data?.fields ?? []).filter((def) => filled.some(([field]) => field === def.fieldName)).map((def) => (
      <Fragment key={def.id}><dt className={`break-words ${term}`}>{def.fieldLabel}</dt><dd className="whitespace-pre-line break-words">{valueText(def, details.customFields[def.fieldName] as OwnFieldValue)}</dd></Fragment>
    ))}
  </>
}

function ClientDialog({ mode, client, initialName, hosts, onClose, onSaved, onOpenExisting, onBookExisting }: {
  mode: "new" | "edit"
  client?: ClientCard
  initialName?: string
  hosts: { id: string; name: string }[]
  onClose: () => void
  onSaved: (client: ClientRef, mode: "new" | "edit") => void
  onOpenExisting: (client: ClientRef) => void
  onBookExisting: (client: ClientRef, phone: string | null, email: string | null) => void
}) {
  const t = useTranslations("booking")
  const [form, setForm] = useState({ name: client?.name ?? initialName ?? "", phone: client?.phone ?? "", email: client?.email ?? "", note: client?.note ?? "" })
  const before = client?.details ?? NO_DETAILS
  const [extra, setExtra] = useState<ClientExtra>({
    birthday: birthdayDraft(before.birthday), instagram: before.instagram ?? "", heardFrom: before.heardFrom ?? "", preferredHostUserId: before.preferredHost?.id ?? "",
  })
  const mayDetail = mode === "new" || client!.canEditDetails
  // A contact keeps the organisation's own fields; a client who is still a lead starts with their defaults.
  const own = useOwnFieldsForm({ open: mayDetail, api: CLIENTS_API, recordId: client?.type === "contact" ? client.id : undefined, stored: client?.details.customFields, idPrefix: "booking-client-own" })
  const [opened, setOpened] = useState<boolean | null>(null)
  const held = Boolean(before.birthday || before.instagram || before.heardFrom || before.preferredHost || Object.keys(before.customFields).length)
  // Open by itself when there is something in it, or something a new client may not be saved without.
  const extraOpen = opened ?? (held || (mode === "new" && own.fields.some((def) => def.isRequired)))
  const [problem, setProblem] = useState<"birthday" | "instagram" | null>(null)
  const [nameMissing, setNameMissing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [existing, setExisting] = useState<{ client: ClientRef | null; visible: boolean } | null>(null)

  /** The details that differ from what the card has, or the name of the field that is not right. */
  function changedDetails(): { ok: true; body: Record<string, unknown> } | { ok: false; field: "birthday" } {
    if (!mayDetail) return { ok: true, body: {} }
    const birthday = birthdayOf(extra.birthday)
    if (!birthday.ok) return { ok: false, field: "birthday" }
    const first = birthdayDraft(before.birthday)
    const sameDay = first.day === extra.birthday.day && first.month === extra.birthday.month && first.year === extra.birthday.year
    const instagram = extra.instagram.trim()
    return {
      ok: true,
      body: {
        ...(sameDay ? {} : { birthday: birthday.birthday }),
        ...(instagram !== (before.instagram ?? "") ? { instagram: instagram || null } : {}),
        ...(extra.heardFrom !== (before.heardFrom ?? "") ? { heardFrom: extra.heardFrom || null } : {}),
        ...(extra.preferredHostUserId !== (before.preferredHost?.id ?? "") ? { preferredHostUserId: extra.preferredHostUserId || null } : {}),
      },
    }
  }

  async function save(skipWorth = false) {
    if (!form.name.trim()) { setNameMissing(true); return }
    setError(""); setExisting(null); setProblem(null)
    const details = changedDetails()
    if (!details.ok) { setProblem(details.field); setOpened(true); return }
    // A card being edited is asked about its own fields only when they, or a lead's first details, are touched.
    const asksOwn = mayDetail && (mode === "new" || own.touched || (client!.type === "lead" && Object.keys(details.body).length > 0))
    const ownCheck = asksOwn ? own.check(skipWorth) : { go: true as const, customFields: undefined }
    if (!ownCheck.go) { setOpened(true); if (ownCheck.error) setError(ownCheck.error); return }
    setBusy(true)
    const more = { ...details.body, ...(ownCheck.customFields ? { customFields: ownCheck.customFields } : {}) }
    const body = mode === "new"
      ? { name: form.name, phone: form.phone || null, email: form.email || null, note: form.note || null, ...more }
      : {
        ...(form.name !== client!.name ? { name: form.name } : {}),
        ...(form.phone !== (client!.phone ?? "") ? { phone: form.phone || null } : {}),
        ...(form.email !== (client!.email ?? "") ? { email: form.email || null } : {}),
        ...(form.note !== (client!.note ?? "") ? { note: form.note || null } : {}),
        ...more,
      }
    try {
      const response = await fetch(mode === "new" ? "/api/v1/bookings/clients" : `/api/v1/bookings/clients/${client!.type}/${encodeURIComponent(client!.id)}`, {
        method: mode === "new" ? "POST" : "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
      const result = await response.json().catch(() => null) as { data?: { client: ClientRef }; code?: string; existing?: ClientRef | null; visible?: boolean; field?: string; ownField?: OwnFieldProblem } | null
      if (response.ok && result?.data?.client) { onSaved(result.data.client, mode); return }
      if (result?.code === "CLIENT_EXISTS") {
        setExisting({ client: result.existing ?? null, visible: result.visible === true })
        return
      }
      if (result?.ownField) { setOpened(true); setError(own.refused(result.ownField)); return }
      if (result?.field === "birthday" || result?.field === "instagram") { setOpened(true); setProblem(result.field); return }
      setError(t(result?.code === "CONTACT_LIMIT" ? "clientsLimit" : result?.code === "FORBIDDEN" ? "clientsForbidden" : result?.code === "INVALID" ? "clientsInvalid" : "clientsSaveFailed"))
    } catch {
      setError(t("clientsSaveFailed"))
    } finally {
      setBusy(false)
    }
  }

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => { setForm((current) => ({ ...current, [key]: event.target.value })); if (key === "name") setNameMissing(false); if (key === "phone") setExisting(null) },
  })

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <form onSubmit={(event) => { event.preventDefault(); void save() }}>
        <DialogHeader>
          <DialogTitle>{mode === "new" ? t("clientsNewTitle") : t("clientsEditTitle")}</DialogTitle>
          {mode === "new" ? <DialogDescription>{t("clientsNewHint")}</DialogDescription> : null}
        </DialogHeader>
        <DialogContent>
          <OwnFieldsWorthNotice form={own} />
          <div className="space-y-4" data-testid="booking-client-dialog">
            <div className="space-y-1.5">
              <Label htmlFor="booking-client-name">{t("clientsFieldName")} *</Label>
              <Input id="booking-client-name" autoFocus placeholder={t("clientsFieldNamePlaceholder")} aria-invalid={nameMissing} className={nameMissing ? "border-destructive" : ""} {...field("name")} />
              {nameMissing ? <p className="text-xs text-destructive" data-testid="field-problem">{t("clientsNameRequired")}</p> : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="booking-client-phone">{t("clientsFieldPhone")}</Label>
                <Input id="booking-client-phone" inputMode="tel" placeholder="+994 50 123 45 67" {...field("phone")} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="booking-client-email">{t("clientsFieldEmail")}</Label>
                <Input id="booking-client-email" type="email" placeholder={t("clientsOptional")} {...field("email")} />
              </div>
            </div>
            {existing ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="booking-client-exists">
                <span>
                  {existing.client ? t("clientsExists", { name: existing.client.name }) : t("clientsExistsPlain")}
                  {existing.client && !existing.visible ? <span className="mt-1 block text-xs">{t("clientsExistsHidden")}</span> : null}
                </span>
                {!existing.client ? null : existing.visible
                  ? <Button type="button" variant="outline" size="sm" onClick={() => onOpenExisting(existing.client!)}>{t("clientsOpenExisting")}</Button>
                  : <Button type="button" variant="outline" size="sm" onClick={() => onBookExisting(existing.client!, form.phone.trim() || null, form.email.trim() || null)}>{t("clientsBook")}</Button>}
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="booking-client-note">{t("clientsFieldNote")}</Label>
              <textarea id="booking-client-note" rows={2} placeholder={t("clientsFieldNotePlaceholder")} className="block w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" {...field("note")} />
            </div>
            {mayDetail ? (
              <BookingClientExtra
                open={extraOpen}
                onToggle={() => setOpened(!extraOpen)}
                value={extra}
                onChange={(next) => { setExtra(next); setProblem(null) }}
                hosts={before.preferredHost && !hosts.some((host) => host.id === before.preferredHost!.id) ? [...hosts, before.preferredHost] : hosts}
                own={own}
                problem={problem}
                disabled={busy}
              />
            ) : null}
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          </div>
        </DialogContent>
        <DialogFooter>
          {own.worth.length > 0 ? <OwnFieldsWorthButtons form={own} disabled={busy} onSave={() => void save(true)} /> : <>
            <Button type="button" variant="outline" onClick={onClose}>{t("clientsCancel")}</Button>
            <Button type="submit" disabled={busy}>{mode === "new" ? t("clientsSave") : t("clientsSaveChanges")}</Button>
          </>}
        </DialogFooter>
      </form>
    </Dialog>
  )
}
