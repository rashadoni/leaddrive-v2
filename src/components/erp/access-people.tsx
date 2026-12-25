"use client"

/**
 * «Kim nə edir» — who does what in «Склад» and «Бухгалтерия» (ERP card 023, rules u1-A-87, u1-A-88): a person, one of six
 * jobs, and at once what it lets them do, what stays closed and what they will see. The rights themselves are in
 * lib/erp/access.ts: this screen says what that file decides and nothing of its own.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Check, Loader2, Lock, Search } from "lucide-react"
import { toast } from "sonner"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { GuideButton, GuidePanel, useScreenGuide } from "@/components/erp/screen-guide"
import { Badge, BLOCK, Picture, Tag, Tile } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ERP_PROFILES, rightsOfProfile, type ErpProfile, type ErpRights } from "@/lib/erp/access"
import type { AccessPerson } from "@/lib/erp/access-store"
import { fold } from "@/lib/erp/nomenclature"
import { cn } from "@/lib/utils"

/** In the order a person looks for them; the drawing of each job. */
const JOBS: readonly { profile: ErpProfile; picture: string; from: "warehouse" | "modules" | "documents" }[] = [
  { profile: "storekeeper", picture: "warehouse", from: "modules" }, { profile: "accountant", picture: "accounting", from: "modules" },
  { profile: "chief", picture: "chart", from: "warehouse" }, { profile: "sales", picture: "sale", from: "warehouse" },
  { profile: "viewer", picture: "acquaintance", from: "documents" }, { profile: "administrator", picture: "settings", from: "modules" },
]

/** What a job lets a person do now: only what the program has already. */
const CAN: readonly (readonly [string, (may: ErpRights) => boolean])[] = [
  ["receive", (may) => may.stock], ["sell", (may) => may.sell], ["move", (may) => may.stock], ["stock", (may) => may.reads.warehouse],
  ["eqaime", (may) => may.reads.accounting && may.stock], ["seeBooks", (may) => may.reads.accounting && !may.stock],
  ["accounts", (may) => may.accounts], ["settings", (may) => may.settings], ["people", (may) => may.people],
]
const CANNOT: readonly (readonly [string, (may: ErpRights) => boolean])[] = [
  ["documents", (may) => !may.stock && !may.sell], ["otherDocuments", (may) => may.sell && !may.stock],
  ["prices", (may) => !may.cost && !may.salePrices], ["cost", (may) => !may.cost && may.salePrices], ["money", (may) => !may.reads.accounting],
  ["accounts", (may) => !may.accounts], ["settings", (may) => !may.settings], ["people", (may) => !may.people],
]
/** The first four things on this person's screen. */
const SEES: readonly (readonly [string, (may: ErpRights) => boolean])[] = [
  ["receive", (may) => may.stock], ["sale", (may) => may.sell], ["eqaime", (may) => may.reads.accounting], ["transfer", (may) => may.stock],
  ["count", (may) => may.stock], ["stock", (may) => may.reads.warehouse], ["party", (may) => may.reads.warehouse], ["turnover", (may) => may.reads.warehouse],
]
const LIST = 10

export function AccessPeople() {
  const t = useTranslations("erpWork.access")
  const problemText = useErpProblem()
  const guide = useScreenGuide("access")
  const [people, setPeople] = useState<AccessPerson[] | null>(null)
  const [me, setMe] = useState("")
  const [failed, setFailed] = useState("")
  const [chosen, setChosen] = useState("")
  const [job, setJob] = useState<ErpProfile | null>(null)
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState("")
  const [all, setAll] = useState(false)
  /** On a phone the jobs stand under the list: a person pressed there brings them up. */
  const jobs = useRef<HTMLElement>(null)

  const choose = useCallback((person: AccessPerson | undefined) => { setChosen(person?.id ?? ""); setJob(person?.profile ?? null); setFailed("") }, [])
  useEffect(() => {
    let live = true
    erpRequest<{ people: AccessPerson[]; me: string }>("/access").then((answer) => {
      if (!live) return
      setPeople(answer.people)
      setMe(answer.me)
      const first = answer.people.find((one) => !one.byRole && one.id !== answer.me && !one.profile) ?? answer.people.find((one) => !one.byRole && one.id !== answer.me)
      choose(first ?? answer.people[0])
    }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [choose, problemText])

  const person = people?.find((one) => one.id === chosen) ?? null
  const waiting = people?.filter((one) => !one.profile).length ?? 0
  const found = useMemo(() => {
    if (!people) return []
    const words = fold(search)
    if (words) return people.filter((one) => fold(`${one.name} ${one.email}`).includes(words))
    // Whoever has a job stands first; the rest of a big company opens on demand.
    return all || people.length <= LIST ? people : people.filter((one, index) => one.profile || one.id === chosen || index < LIST)
  }, [all, chosen, people, search])
  /** Whose job is not changed here: an administrator's comes with the role, one's own — by another administrator. */
  const fixed = person ? (person.byRole ? "byRole" : person.id === me ? "own" : null) : null

  const save = async (profile: ErpProfile | null) => {
    if (!person) return
    setBusy(true)
    setFailed("")
    try {
      const { person: saved } = await erpRequest<{ person: AccessPerson }>(`/access/${encodeURIComponent(person.id)}`, { method: "PUT", body: { profile } })
      setPeople((before) => before?.map((one) => (one.id === saved.id ? saved : one)) ?? before)
      setJob(saved.profile)
      toast.success(saved.profile ? t("saved", { name: saved.name, job: t(`jobs.${saved.profile}.name`) }) : t("taken", { name: saved.name }))
    } catch (error) {
      setFailed(problemText(error))
    } finally {
      setBusy(false)
    }
  }

  const may = job ? rightsOfProfile(job) : null
  const first = person?.name.split(" ")[0] ?? ""
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="access-people">
      <Link href="/accounting/settings" className="inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300"><ArrowLeft className="size-4" aria-hidden /> {t("back")}</Link>
      <section className={cn(BLOCK, "flex items-center gap-4")}>
        <Picture name="team" from="kabinet" size="lg" />
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold leading-tight md:text-3xl">{t("title")}</h1>
          <p className="leading-snug text-muted-foreground">{t("text")}</p>
          <GuideButton guide={guide} />
        </div>
      </section>
      <GuidePanel guide={guide} />
      {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="access-failed">{failed}</p>}
      {!people ? !failed && <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div> : (
        <div className="grid items-start gap-4 @[56rem]:grid-cols-[20rem_minmax(0,1fr)]">
          <section className={BLOCK}>
            <div className="mb-3 flex items-center justify-between gap-3"><h2 className="text-lg font-bold">{t("people")}</h2>{waiting > 0 && <Tag tone="hot" testId="access-waiting">{t("waiting", { count: waiting })}</Tag>}</div>
            {people.length > LIST && (
              <label className="relative mb-2 block"><Search className="absolute left-3 top-3 size-5 text-muted-foreground" aria-hidden />
                <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("search")} aria-label={t("search")} className="h-11 rounded-xl pl-10" data-testid="access-search" /></label>
            )}
            <ul className="grid gap-1" data-testid="access-list">
              {found.map((one) => (
                <li key={one.id}>
                  <button type="button" aria-pressed={one.id === chosen} onClick={() => { choose(one); if (window.innerWidth < 1024) requestAnimationFrame(() => jobs.current?.scrollIntoView?.({ block: "start", behavior: "smooth" })) }} data-person={one.id}
                    className={cn("flex w-full items-center gap-3 rounded-2xl border-2 border-transparent p-2.5 text-left transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", one.id === chosen && "border-primary bg-primary/8")}>
                    <Badge name={one.name} round />
                    <span className="min-w-0">
                      <b className="block break-words leading-snug">{one.name}</b>
                      <span className={cn("block text-sm leading-snug", one.profile || one.readsByRole ? "text-muted-foreground" : "font-semibold text-orange-800 dark:text-orange-300")}>{one.profile ? t(`jobs.${one.profile}.name`) : t(one.readsByRole ? "reads" : "none")}</span>
                    </span>
                  </button>
                </li>
              ))}
              {found.length === 0 && <li className="px-2 py-4 text-muted-foreground">{t("notFound")}</li>}
            </ul>
            {!search && found.length < people.length && <Button variant="ghost" className="mt-1 min-h-10 text-orange-800 dark:text-orange-300" onClick={() => setAll(true)} data-testid="access-all">{t("all", { count: people.length })}</Button>}
            <div className="mt-3 rounded-2xl bg-muted/60 p-4">
              <b className="block leading-snug">{t("missing")}</b><span className="block text-sm text-muted-foreground">{t("missingText")}</span>
              <Link href="/settings/users" className="mt-1.5 inline-flex min-h-9 items-center text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300">{t("addPerson")}</Link>
            </div>
          </section>

          {person && (
            <section ref={jobs} className={cn(BLOCK, "@container scroll-mt-20")} data-testid="access-person">
              <div className="mb-4 flex items-center gap-3.5"><Badge name={person.name} round /><div className="min-w-0"><h2 className="break-words text-xl font-bold leading-tight">{t("what", { name: first })}</h2><p className="text-muted-foreground">{t(fixed ? `fixed.${fixed}` : "press")}</p></div></div>
              <div className="grid grid-cols-2 gap-2.5 @[46rem]:grid-cols-3" role="group" aria-label={t("what", { name: first })}>
                {JOBS.map((one) => (
                  <Tile key={one.profile} picture={one.picture} from={one.from} name={t(`jobs.${one.profile}.name`)} text={t(`jobs.${one.profile}.text`)} on={job === one.profile}
                    onPress={() => { if (!fixed) setJob(one.profile) }} testId={`job-${one.profile}`} stacked />
                ))}
              </div>
              {may && job && (
                <div className="mt-4 grid items-start gap-3.5 @[34rem]:grid-cols-2 @[52rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_15.5rem]">
                  <List title={t("can")} items={CAN.filter(([, holds]) => holds(may)).map(([id]) => t(`deeds.${id}`))} testId="access-can" />
                  {job !== "administrator" && <List closed title={t("cannot")} items={CANNOT.filter(([, holds]) => holds(may)).slice(0, 5).map(([id]) => t(`closed.${id}`))} testId="access-cannot" />}
                  <div className="@max-[34rem]:hidden" aria-hidden>
                    <p className="mb-2 font-bold">{t("sees")}</p>
                    <div className="grid grid-cols-[3rem_minmax(0,1fr)] overflow-hidden rounded-2xl border bg-muted">
                      <div className="grid content-start gap-2 bg-[#17130f] px-1.5 py-3"><span className="h-6 rounded-lg bg-primary" />{may.reads.accounting && <span className="h-6 rounded-lg bg-white/10" />}</div>
                      <div className="grid gap-2 p-2.5"><b className="text-sm">{t("section")}</b>
                        <div className="grid grid-cols-2 gap-1.5">{SEES.filter(([, holds]) => holds(may)).slice(0, 4).map(([id]) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <span key={id} className="grid justify-items-center gap-1 rounded-xl bg-white px-1 py-2 text-center text-xs font-bold leading-tight text-[#26221e]"><img src={`/icons/warehouse/${id}.svg`} alt="" width={26} height={26} />{t(`tiles.${id}`)}</span>
                        ))}</div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {!fixed && (
                <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Button size="lg" className="min-h-12 max-sm:w-full" disabled={busy || !job || job === person.profile} onClick={() => void save(job)} data-testid="access-save">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("save")}</Button>
                  {person.profile && <Button variant="ghost" className="min-h-11 text-orange-800 dark:text-orange-300" disabled={busy} onClick={() => void save(null)} data-testid="access-take">{t("take")}</Button>}
                  <span className="text-sm text-muted-foreground" data-testid="access-now">{person.profile ? t("now", { job: t(`jobs.${person.profile}.name`) }) : t(person.readsByRole ? "nowReads" : "nowNone")}</span>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function List({ title, items, closed = false, testId }: { title: string; items: readonly string[]; closed?: boolean; testId: string }) {
  const Mark = closed ? Lock : Check
  return (
    <div className="h-full rounded-2xl bg-muted/60 p-4" data-testid={testId}>
      <p className="mb-3 font-bold">{title}</p>
      <ul className="grid gap-2.5">
        {items.map((one) => (
          <li key={one} className={cn("flex items-center gap-2.5 font-semibold leading-snug", closed && "text-muted-foreground")}>
            <span className={cn("grid size-6.5 shrink-0 place-items-center rounded-full", closed ? "bg-foreground/8" : "bg-emerald-600/12 text-emerald-700 dark:text-emerald-300")}><Mark className="size-3.5" aria-hidden /></span>{one}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** A profile the program does not know is never offered: the two lists name the same six. */
export const OFFERED_PROFILES: readonly ErpProfile[] = JOBS.map((one) => one.profile).filter((one) => ERP_PROFILES.includes(one))
