"use client"

/**
 * «Müraciətlər» as cards (owner 2026-12-27, mock-up docs/mockups/service-desk): the one customer who has waited longest
 * with one button, how the promises are kept, four shelves and the team. The board and the table are the same requests
 * seen another way and stand behind the switch. Every figure is counted by src/lib/ticketing/desk.ts from the loaded queue.
 */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowRight, Loader2, Pencil, Search, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Bar, Pill, Ring } from "@/components/person-card/kit"
import { BIG_BUTTON, DESK_BUTTON, Face, PANEL, RING_COLOR, Shelf, TimeLeft, Words } from "@/components/support/desk/parts"
import { DESK_SHELVES, byUrgency, deskTime, isDone, keptPromise, onShelf, waitingForUs, type DeskItem, type DeskShelf } from "@/lib/ticketing/desk"
import { cn } from "@/lib/utils"

export interface DeskRequest extends DeskItem {
  ticketNumber: string
  subject: string
  requesterName?: string | null
  companyName?: string | null
  assigneeName?: string | null
  source?: string | null
  lastWord?: string | null
}

const PICTURE: Record<DeskShelf, string> = { first: "documents/deadline", us: "modules/omni", them: "documents/waiting", done: "documents/thanks" }
const SHOWN = 12

export function DeskHome({ requests, found, query, onQuery, now, team, me, mayWrite, newIds, takingId, categoryOf, channelOf, onOpen, onTake, onEdit, switcher }: {
  requests: DeskRequest[]
  /** What the search found, over every request and not only the loaded ones. Null — nothing is being looked for. */
  found: DeskRequest[] | null
  query: string
  onQuery: (value: string) => void
  now: number
  team: Array<{ id: string; name: string }>
  me?: string
  mayWrite: boolean
  newIds: Set<string>
  takingId: string | null
  categoryOf: (item: DeskRequest) => string
  channelOf: (item: DeskRequest) => string
  onOpen: (id: string) => void
  onTake: (item: DeskRequest) => void
  onEdit: (item: DeskRequest) => void
  switcher: React.ReactNode
}) {
  const t = useTranslations("serviceDesk")
  const [picked, setPicked] = useState<DeskShelf | null>(null)
  const [skipped, setSkipped] = useState(0)
  const [more, setMore] = useState(false)

  const waiting = waitingForUs(requests, now)
  const main = waiting.length ? waiting[skipped % waiting.length] : null
  const promise = keptPromise(requests, now)
  const late = promise.open - promise.kept
  const count = (shelf: DeskShelf) => requests.filter((item) => onShelf(item, shelf, now)).length
  // Nothing burns: the first shelf would be an empty page.
  const shelf: DeskShelf = picked ?? (count("first") ? "first" : "us")
  const lying = found ?? requests.filter((item) => onShelf(item, shelf, now)).sort(shelf === "done" ? (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() : byUrgency)
  const shown = more ? lying : lying.slice(0, SHOWN)
  const who = (item: DeskRequest) => item.requesterName || item.companyName || t("someone")

  const take = (item: DeskRequest, big?: boolean) => (
    <Button type="button" variant="outline" data-testid={`desk-take-${item.id}`} disabled={takingId !== null} onClick={() => onTake(item)} className={big ? cn(BIG_BUTTON, "px-5") : DESK_BUTTON}>
      {takingId === item.id && <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}{t(big ? "home.takeMine" : "home.take")}
    </Button>
  )

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="desk-home">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {main ? (
          <section data-testid="desk-main" data-tour-id="tickets-list" className="grid content-start gap-3 rounded-[22px] bg-orange-50 p-5 sm:p-6 dark:bg-orange-500/10">
            <p className="text-sm font-bold text-orange-800 dark:text-orange-300">{t("home.main")}{waiting.length > 1 && <span className="tabular-nums"> · {(skipped % waiting.length) + 1} / {waiting.length}</span>}</p>
            <h2 className="text-balance text-xl font-extrabold leading-tight tracking-tight sm:text-2xl">{who(main)}: {main.subject}</h2>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <TimeLeft time={deskTime(main, now)} />
              <span className="flex flex-wrap gap-1.5"><Pill>{channelOf(main)}</Pill><Pill>{categoryOf(main)}</Pill></span>
            </div>
            {main.lastWord && <Words tone="plain"><span className="line-clamp-3">{main.lastWord}</span></Words>}
            <div className="flex flex-wrap items-center gap-2.5">
              <Button type="button" data-crm-accent="" data-testid="desk-answer-main" onClick={() => onOpen(main.id)} className={BIG_BUTTON}><Send aria-hidden />{t("home.answer")}</Button>
              {main.assignedTo
                ? <span className="flex items-center gap-2 font-semibold"><Face name={main.assigneeName} size="sm" />{main.assignedTo === me ? t("home.yours") : main.assigneeName}</span>
                : mayWrite && take(main, true)}
              {waiting.length > 1 && <button type="button" data-testid="desk-next" onClick={() => setSkipped((n) => n + 1)} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">{t("home.next")}<ArrowRight aria-hidden className="h-[18px] w-[18px]" /></button>}
            </div>
          </section>
        ) : (
          <section data-testid="desk-calm" data-tour-id="tickets-list" className="grid content-center gap-1.5 rounded-[22px] bg-emerald-50 p-6 dark:bg-emerald-500/10">
            <p className="text-sm font-bold text-emerald-800 dark:text-emerald-300">{t("home.calm")}</p>
            <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">{t("home.nobodyWaits")}</h2>
          </section>
        )}
        <section className={cn(PANEL, "grid content-start gap-3")} data-testid="desk-promise" data-tour-id="tickets-sla">
          <h2 className="text-lg font-bold">{t("home.promise")}</h2>
          {promise.open === 0 ? <p className="text-[15px] text-muted-foreground">{t("home.noOpen")}</p> : (
            <div className="flex items-center gap-4">
              <Ring percent={(promise.kept / promise.open) * 100} color={RING_COLOR[late ? "warn" : "good"]} size={104} label={t("home.keptLabel", { kept: promise.kept, open: promise.open })}><span className="text-lg font-extrabold tabular-nums">{promise.kept} / {promise.open}</span></Ring>
              <p className="text-[15px] leading-relaxed">{t("home.kept", { kept: promise.kept })}{late > 0 && <> <b className="text-red-700 dark:text-red-300">{t("home.late", { n: late })}</b></>}</p>
            </div>
          )}
        </section>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {DESK_SHELVES.map((key) => <Shelf key={key} testId={`desk-shelf-${key}`} picture={PICTURE[key]} count={count(key)} label={t(`shelf.${key}`)} pressed={!found && shelf === key} onClick={() => { setPicked(key); setMore(false); if (query) onQuery("") }} />)}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-lg font-bold">{found ? t("home.found", { n: found.length }) : t(`shelf.${shelf}`)}</h2>
        <label className="relative w-full sm:w-72">
          <span className="sr-only">{t("home.search")}</span>
          <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted-foreground" />
          <input data-testid="desk-search" type="search" value={query} onChange={(event) => onQuery(event.target.value)} placeholder={t("home.search")} className="h-11 w-full rounded-xl border bg-card pl-10 pr-3 text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
        </label>
        <div data-tour-id="tickets-kanban-toggle">{switcher}</div>
      </div>

      <div className={cn("grid items-start gap-4", team.length > 0 && "xl:grid-cols-[minmax(0,1fr)_300px]")}>
        <div className="grid gap-3" data-testid="desk-cards">
          {lying.length === 0 && (
            <div className={cn(PANEL, "flex flex-wrap items-center gap-3 text-[15px] text-muted-foreground")}>{found ? t("home.notFound") : t("home.empty")}{found && <Button type="button" variant="outline" className={DESK_BUTTON} onClick={() => onQuery("")}><X aria-hidden />{t("home.clear")}</Button>}</div>
          )}
          {shown.map((item) => (
            <article key={item.id} data-testid="desk-card" data-request={item.id} className={cn("relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 rounded-[20px] bg-card p-4 shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)] transition-shadow motion-reduce:transition-none hover:ring-2 hover:ring-orange-200 dark:border dark:shadow-none md:grid-cols-[auto_minmax(0,1fr)_auto_auto]", newIds.has(item.id) && "ring-2 ring-orange-300 dark:ring-orange-500/60")}>
              <Face name={who(item)} />
              <div className="min-w-0">
                <button type="button" onClick={() => onOpen(item.id)} className="flex min-h-11 w-full items-center rounded text-left text-base font-bold leading-snug after:absolute after:inset-0 after:rounded-[20px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"><span className="truncate">{item.subject}</span></button>
                <p className="-mt-2 truncate text-sm text-muted-foreground"><span className="font-medium text-foreground/80">{who(item)}</span>{item.lastWord ? ` · ${item.lastWord}` : ` · ${item.ticketNumber}`}</p>
              </div>
              <TimeLeft time={deskTime(item, now)} className="max-md:col-span-2" />
              <div className="relative z-10 flex items-center gap-2 max-md:col-span-2 max-md:[&>button:last-child]:flex-1">
                {item.assignedTo ? <Face name={item.assigneeName} size="sm" /> : mayWrite && !isDone(item.status) ? take(item) : <Face size="sm" title={t("nobody")} />}
                {mayWrite && <button type="button" aria-label={t("home.edit", { number: item.ticketNumber })} title={t("home.edit", { number: item.ticketNumber })} onClick={() => onEdit(item)} className="grid h-11 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Pencil aria-hidden className="h-4 w-4" /></button>}
                <Button type="button" variant={onShelf(item, "us", now) ? "default" : "outline"} onClick={() => onOpen(item.id)} className={DESK_BUTTON}>{onShelf(item, "us", now) ? t("home.answer") : t("home.open")}</Button>
              </div>
            </article>
          ))}
          {lying.length > SHOWN && !more && <Button type="button" variant="outline" className={cn(DESK_BUTTON, "justify-self-start")} onClick={() => setMore(true)}>{t("home.more", { n: lying.length - SHOWN })}</Button>}
        </div>
        {team.length > 0 && <TeamLoad team={team} requests={requests} />}
      </div>
    </div>
  )
}

/** Who holds how much. The bar is measured by the busiest of them: it shows whom to spare, not a norm nobody set. */
function TeamLoad({ team, requests }: { team: Array<{ id: string; name: string }>; requests: DeskRequest[] }) {
  const t = useTranslations("serviceDesk")
  const held = team.map((person) => ({ ...person, n: requests.filter((item) => item.assignedTo === person.id && !isDone(item.status)).length })).sort((a, b) => b.n - a.n)
  const busiest = Math.max(1, ...held.map((person) => person.n))
  const rows = held.slice(0, 7)
  return (
    <section className={PANEL} data-testid="desk-team">
      <h2 className="mb-1 text-lg font-bold">{t("home.team")}</h2>
      <ul className="divide-y">
        {rows.map((person) => (
          <li key={person.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 py-2.5">
            <Face name={person.name} size="sm" />
            <span className="grid min-w-0 gap-1.5"><span className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-semibold leading-tight">{person.name}</span><span className="text-sm text-muted-foreground">{t("home.holds", { n: person.n })}</span></span><Bar percent={(person.n / busiest) * 100} className={person.n === busiest && person.n > 2 ? "bg-orange-600" : undefined} /></span>
          </li>
        ))}
      </ul>
      <a href="/support/skill-routing" className="mt-1 inline-flex min-h-11 items-center font-semibold text-orange-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-orange-300">{t("home.whoDoesWhat")}</a>
    </section>
  )
}
