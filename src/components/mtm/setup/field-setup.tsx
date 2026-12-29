"use client"

/**
 * «Настройка модуля»: a few questions with pictures, and beside them the menu they make — drawn by the same function
 * that draws the real one, so the two cannot differ. Nothing is written until «Собрать модуль»; the rules of what an
 * answer means are in lib/mtm/field-setup.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowRight, Check, Loader2 } from "lucide-react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { MtmPageHeader } from "@/components/mtm/page-header"
import { Button } from "@/components/ui/button"
import { notifyMtmSettingsChanged, type MtmNavOrgSettings } from "@/hooks/use-mtm-org-settings"
import { accessibleNavItems, orgFromSession, type NavItem, type NavOrgSettingKey } from "@/lib/nav-items"
import {
  answered, fieldSetupChanges, fieldSetupStart, FIELD_PROFILES, FIELD_PROFILE_IDS, FIELD_SECTIONS, FIELD_SIZES, FIELD_SWITCHED_SECTIONS, FIELD_WATCH, FIELD_WHO, FIELD_WORK,
  pickProfile, sectionsNow, sectionsOf, toggleWho, type FieldSection, type FieldSetupSettings, type FieldSetupState, type FieldSwitchedSection, type FieldWho,
} from "@/lib/mtm/field-setup"
import { companyVisitRule, SPECIAL_RULE_PRIORITY, visitActionsAfterSwitch, visitSwitchState, type VisitSwitchRule } from "@/lib/mtm/visit-action-switches"
import { cn } from "@/lib/utils"
import { SetupPicture } from "./setup-picture"

type Loaded = { now: FieldSetupSettings & { workdayAutoCloseHour: number; photoRequired: boolean }; rule: VisitSwitchRule | null; rulesOff: boolean }
type Step = "profile" | "who" | "work" | "team" | "check"
const STEPS: readonly Step[] = ["profile", "who", "work", "team", "check"]
/** The two answers that are also buttons of a visit on the phone. */
const BUTTONS = [["photo", "PHOTO"], ["present", "PRESENTATION"]] as const

const SECTION_HREF = (id: FieldSection) => `/mtm/${id}`
const flip = <T,>(all: readonly T[], list: readonly T[], id: T) => all.filter((one) => one === id ? !list.includes(id) : list.includes(one))

async function read(): Promise<Loaded> {
  const [settings, policies] = await Promise.all(["/api/v1/mtm/settings", "/api/v1/mtm/visit-policies"].map(async (url) => {
    const response = await fetch(url, { cache: "no-store" })
    const body = await response.json().catch(() => null)
    if (!response.ok || !body?.success) throw new Error(url)
    return body.data
  }))
  return { now: settings, rule: companyVisitRule((policies.policies ?? []) as VisitSwitchRule[]), rulesOff: policies.featureDisabled === true }
}

async function write(url: string, method: string, body: unknown) {
  const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(url)
}

export function FieldSetup() {
  const t = useTranslations("mtmSetup")
  const nav = useTranslations("nav")
  const { data: session } = useSession()
  const user = session?.user
  const org = useMemo(() => orgFromSession(user), [user])
  const admin = org.role === "admin" || org.role === "superadmin"
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState<"load" | "save" | null>(null)
  const [state, setState] = useState<FieldSetupState | null>(null)
  const [step, setStep] = useState<Step>("profile")
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState(false)
  const top = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    setFailed(null)
    try {
      const next = await read()
      const defaults = { legacyPhotoRequired: next.now.photoRequired }
      const start = fieldSetupStart(next.now, { photo: visitSwitchState(next.rule, "PHOTO", defaults).shown, present: visitSwitchState(next.rule, "PRESENTATION", defaults).shown })
      setLoaded(next)
      setState(start)
      // Somebody who has been here came to change a thing or two: everything is on the last step.
      setStep(start.profile ? "check" : "profile")
    } catch {
      setFailed("load")
    }
  }, [])
  useEffect(() => { if (admin) void load() }, [admin, load])

  const menuOf = useCallback((sections: Record<FieldSection, boolean>): NavItem[] => accessibleNavItems({
    ...org,
    orgSettings: Object.fromEntries((Object.keys(FIELD_SWITCHED_SECTIONS) as FieldSwitchedSection[]).map((id) => [FIELD_SWITCHED_SECTIONS[id] as NavOrgSettingKey, sections[id]])),
    hiddenFieldSections: FIELD_SECTIONS.filter((id) => !sections[id]),
  }).filter((item) => item.group === "Route & Field"), [org])

  if (user && !admin) return <div className="space-y-5"><MtmPageHeader title={t("title")} description={t("adminOnly")} /></div>
  if (failed === "load") return (
    <div className="space-y-5">
      <MtmPageHeader title={t("title")} description={t("loadFailed")} />
      <Button type="button" variant="outline" onClick={() => void load()}>{t("retry")}</Button>
    </div>
  )
  if (!loaded || !state) return (
    <div className="space-y-5" aria-busy="true">
      <MtmPageHeader title={t("title")} description={t("subtitle")} />
      <div className="h-96 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
    </div>
  )

  const { now, rule, rulesOff } = loaded
  const orders = org.modules?.pharmacy_phone_orders === true
  const sections = sectionsOf(state, now), before = sectionsNow(now)
  const menu = menuOf(sections)
  const all = menuOf(Object.fromEntries(FIELD_SECTIONS.map((id) => [id, true])) as Record<FieldSection, boolean>)
  const shownBefore = new Set(menuOf(before).map((item) => item.href))
  const label = (id: FieldSection) => nav(all.find((item) => item.href === SECTION_HREF(id))?.tKey ?? id)
  const offered = FIELD_SECTIONS.filter((id) => all.some((item) => item.href === SECTION_HREF(id)))
  const works = FIELD_WORK.filter((id) => id !== "promo" || state.who.includes("med"))
  const at = STEPS.indexOf(step)
  const ready = step === "profile" ? state.profile !== null : step !== "who" || state.who.length > 0
  const answer = (next: FieldSetupState) => { setDone(false); setState(answered(state, next, now)) }
  const go = (next: Step) => { setDone(false); setFailed(null); setStep(next); top.current?.scrollIntoView?.({ block: "start" }) }

  const changes = fieldSetupChanges(state, now)
  const defaults = { legacyPhotoRequired: now.photoRequired }
  const buttons = rulesOff ? [] : BUTTONS.filter(([work, key]) => visitSwitchState(rule, key, defaults).shown !== state.work.includes(work))
  const added = offered.filter((id) => sections[id] && !before[id]), removed = offered.filter((id) => !sections[id] && before[id])
  const rules = [
    ...("alertOutOfZone" in changes || "agentCheckInOutsideZone" in changes ? [t(state.watch.includes("zone") ? "rule.zoneOn" : "rule.zoneOff")] : []),
    ...("customerEtaLinksEnabled" in changes ? [t(changes.customerEtaLinksEnabled ? "rule.etaOn" : "rule.etaOff")] : []),
    ...("workdayAutoCloseEnabled" in changes ? [t(changes.workdayAutoCloseEnabled ? "rule.closeOn" : "rule.closeOff", { hour: now.workdayAutoCloseHour })] : []),
    ...("taskSelfCreate" in changes || "taskSelfRecurring" in changes ? [t(sections.tasks ? "rule.tasksOn" : "rule.tasksOff")] : []),
    ...buttons.map(([work]) => t(`rule.${work}${state.work.includes(work) ? "On" : "Off"}`)),
  ]

  const save = async () => {
    if (saving) return
    setSaving(true)
    setFailed(null)
    try {
      // The phone's buttons first: if they are refused, nothing says the module is set up.
      if (buttons.length) {
        let current = rule
        for (const [work, key] of buttons) current = { ...(current ?? { teamId: null, visitType: "DEFAULT", priority: SPECIAL_RULE_PRIORITY, effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: null, isActive: true, actions: [] }), actions: visitActionsAfterSwitch(current, key, { shown: state.work.includes(work) }, defaults) }
        if (rule?.id) await write(`/api/v1/mtm/visit-policies/${rule.id}`, "PUT", { actions: current!.actions })
        else await write("/api/v1/mtm/visit-policies", "POST", { ...current, name: t("ruleName") })
      }
      if (Object.keys(changes).length) await write("/api/v1/mtm/settings", "PUT", changes)
      const next: MtmNavOrgSettings = { fieldMenuHidden: FIELD_SECTIONS.filter((id) => !(id in FIELD_SWITCHED_SECTIONS) && !sections[id]) }
      for (const id of Object.keys(FIELD_SWITCHED_SECTIONS) as FieldSwitchedSection[]) next[FIELD_SWITCHED_SECTIONS[id]] = sections[id]
      notifyMtmSettingsChanged(next)
      setDone(true)
      top.current?.scrollIntoView?.({ block: "start" })
      // What the server holds now is where the next change starts from. The save itself stands even if this read fails.
      await read().then(setLoaded).catch(() => setLoaded({ ...loaded, now: { ...now, ...changes } }))
    } catch {
      setFailed("save")
    } finally {
      setSaving(false)
    }
  }

  const tile = (key: string, who: FieldWho, title: string, text: string, on: boolean, press: () => void, single = false) => (
    <button key={key} type="button" data-crm-color-role="toggle" data-choice={key} aria-pressed={single ? undefined : on} role={single ? "radio" : undefined} aria-checked={single ? on : undefined} onClick={press}
      className={cn("relative grid content-start gap-2 rounded-2xl border-2 bg-card p-3.5 text-left transition-colors hover:border-primary", on ? "border-primary bg-primary/5" : "border-border")}>
      <SetupPicture who={who} />
      {on ? <span className="absolute right-5 top-5 grid h-7 w-7 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="h-4 w-4" aria-hidden /></span> : null}
      <span><b className="block text-base leading-tight">{title}</b><span className="mt-1 block text-sm leading-5 text-muted-foreground">{text}</span></span>
    </button>
  )
  const chip = (key: string, title: string, text: string, on: boolean, press: () => void, single = false) => (
    <button key={key} type="button" data-crm-color-role="toggle" data-choice={key} aria-pressed={single ? undefined : on} role={single ? "radio" : undefined} aria-checked={single ? on : undefined} onClick={press}
      className={cn("flex min-h-[58px] items-center gap-3 rounded-2xl border-2 bg-card px-3.5 py-2.5 text-left transition-colors hover:border-primary", on ? "border-primary bg-primary/5" : "border-border")}>
      <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-border")}>{on ? <Check className="h-3.5 w-3.5" aria-hidden /> : null}</span>
      <span className="min-w-0"><b className="block text-[15px] leading-tight">{title}</b>{text ? <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{text}</span> : null}</span>
    </button>
  )
  const grid = "grid gap-3 @[480px]:grid-cols-2"
  const head = (id: string) => <div><h2 className="text-2xl font-extrabold leading-tight">{t(`heads.${id}.title`)}</h2><p className="mt-1.5 text-[15px] leading-6 text-muted-foreground">{t(`heads.${id}.text`)}</p></div>
  const first: Array<[string, string | null]> = [
    ["places", "/mtm/customers"], ["agents", "/mtm/agents"], ["route", "/mtm/routes"],
    ...(state.work.includes("order") ? [orders ? ["orders", "/mtm/agents"] : ["ordersAsk", null]] as Array<[string, string | null]> : []),
    ...(sections.planograms ? [["planogram", "/mtm/planograms"]] as Array<[string, string]> : []),
    ...(sections.merchandising ? [["goods", "/mtm/merchandising"]] as Array<[string, string]> : []),
    ...(sections.products ? [["products", "/mtm/products"]] as Array<[string, string]> : []),
    ...(state.watch.includes("eta") ? [["sms", "/mtm/settings?open=customerEta"]] as Array<[string, string]> : []),
  ]

  return (
    <div ref={top} className="scroll-mt-4 space-y-5">
      <MtmPageHeader title={t("title")} description={t("subtitle")} help="mtm-settings" />
      <div className="@container">
        <div className="grid items-start gap-5 @[860px]:grid-cols-[minmax(0,1fr)_300px]">
          <section className="@container min-w-0 rounded-[20px] border border-border bg-card p-5 shadow-sm sm:p-6" data-testid="field-setup-step" data-step={step}>
            <ol className="mb-5 flex gap-1.5" aria-label={t("progress", { at: at + 1, count: STEPS.length })}>
              {STEPS.map((id, index) => (
                <li key={id} className="flex-1">
                  <button type="button" data-crm-color-role="toggle" disabled={index > at && !(state.profile && state.who.length)} aria-current={index === at ? "step" : undefined} aria-label={t(`heads.${id}.title`)} onClick={() => go(id)} className="block w-full py-4">
                    <span className={cn("block h-1.5 rounded-full", index <= at ? "bg-primary" : "bg-muted")} />
                  </button>
                </li>
              ))}
            </ol>

            {step === "profile" ? <div className="space-y-5">{head("profile")}<div role="radiogroup" aria-label={t("heads.profile.title")} className={grid}>
              {FIELD_PROFILE_IDS.map((id) => tile(id, FIELD_PROFILES[id][0], t(`profile.${id}`), t(`profile.${id}Text`), state.profile === id, () => { if (state.profile !== id) answer(pickProfile(state, id)) }, true))}
            </div></div> : null}

            {step === "who" ? <div className="space-y-5">{head("who")}<div className={grid}>
              {FIELD_WHO.map((id) => tile(id, id, t(`who.${id}`), t(`who.${id}Text`), state.who.includes(id), () => answer(toggleWho(state, id))))}
            </div></div> : null}

            {step === "work" ? <div className="space-y-5">{head("work")}<div className={grid}>
              {works.map((id) => chip(id, t(`work.${id}`), t(id === "order" && !orders ? "work.orderAsk" : `work.${id}Text`), state.work.includes(id), () => answer({ ...state, work: flip(FIELD_WORK, state.work, id) })))}
            </div></div> : null}

            {step === "team" ? <div className="space-y-5">{head("team")}
              <div role="radiogroup" aria-label={t("heads.team.title")} className="grid gap-3 @[480px]:grid-cols-3">{FIELD_SIZES.map((id) => chip(id, t(`team.${id}`), "", state.size === id, () => answer({ ...state, size: id }), true))}</div>
              <h3 className="text-lg font-extrabold">{t("watch.title")}</h3>
              <div className={grid}>{FIELD_WATCH.map((id) => chip(id, t(`watch.${id}`), t(`watch.${id}Text`, { hour: now.workdayAutoCloseHour }), state.watch.includes(id), () => answer({ ...state, watch: flip(FIELD_WATCH, state.watch, id) })))}</div>
            </div> : null}

            {step === "check" && done ? <div className="space-y-5" data-testid="field-setup-done">{head("done")}
              <ol className="grid gap-2">{first.map(([id, href], index) => {
                const body = <><span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-sm font-bold">{index + 1}</span><span className="min-w-0 flex-1 text-[15px] font-semibold leading-snug">{t(`first.${id}`)}</span>{href ? <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /> : null}</>
                const look = "flex min-h-14 items-center gap-3 rounded-2xl border border-border px-3.5 py-2.5"
                return <li key={id}>{href ? <Link href={href} className={cn(look, "hover:border-primary")}>{body}</Link> : <div className={look}>{body}</div>}</li>
              })}</ol>
            </div> : null}

            {step === "check" && !done ? <div className="space-y-5">{head("check")}
              <div className={grid} data-testid="field-setup-sections">{offered.map((id) => chip(id, label(id), t(`section.${id}`), sections[id], () => setState({ ...state, own: { ...state.own, [id]: !sections[id] } })))}</div>
              {added.length || removed.length || rules.length ? <div className="rounded-2xl bg-muted/60 p-4 text-[15px] leading-6" data-testid="field-setup-changes">
                <h3 className="font-extrabold">{t("check.changes")}</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {added.length ? <li>{t("check.added", { list: added.map(label).join(", ") })}</li> : null}
                  {removed.length ? <li>{t("check.removed", { list: removed.map(label).join(", ") })}</li> : null}
                  {rules.map((text) => <li key={text}>{text}</li>)}
                </ul>
              </div> : null}
              <p className="text-sm leading-6 text-muted-foreground">{t("check.kept")}</p>
            </div> : null}

            {failed === "save" ? <p role="alert" className="mt-5 rounded-xl border border-l-4 border-border border-l-red-500 p-3 text-sm">{t("saveFailed")}</p> : null}
            <div className="mt-6 flex flex-wrap justify-between gap-3">
              {at > 0 ? <Button type="button" variant="outline" className="h-12 px-5 text-[15px]" onClick={() => go(STEPS[at - 1])}>{t("back")}</Button> : <span />}
              {step !== "check" ? <Button type="button" data-crm-accent="" className="h-12 px-6 text-[15px]" disabled={!ready} onClick={() => go(STEPS[at + 1])}>{t("next")}<ArrowRight aria-hidden /></Button>
                : done ? <Button asChild data-crm-accent="" className="h-12 px-6 text-[15px]"><Link href="/mtm">{t("open")}</Link></Button>
                : <Button type="button" data-crm-accent="" className="h-12 px-6 text-[15px]" disabled={saving || !state.profile || !state.who.length} onClick={() => void save()}>{saving ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check aria-hidden />}{t("build")}</Button>}
            </div>
          </section>

          <aside className="rounded-[20px] bg-sidebar-bg p-5 text-white @[860px]:sticky @[860px]:top-4" data-testid="field-setup-menu" aria-label={t("menu.title")}>
            <h2 className="text-lg font-extrabold">{t("menu.title")}</h2>
            <p className="mt-0.5 text-sm text-white/70" aria-live="polite">{state.profile ? t("menu.count", { shown: menu.length, all: all.length }) : t("menu.empty")}</p>
            {state.profile ? <ul className="mt-4 border-l-2 border-white/15">{menu.map((item) => {
              const Icon = item.icon
              return <li key={item.href} data-href={item.href} className={cn("flex items-center gap-2.5 py-1.5 pl-3 text-[15px]", shownBefore.has(item.href) ? "text-white/85" : "font-semibold text-white")}><Icon className="h-4 w-4 shrink-0 text-white/60" aria-hidden />{nav(item.tKey)}</li>
            })}</ul> : null}
          </aside>
        </div>
      </div>
    </div>
  )
}
