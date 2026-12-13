"use client"

/** A kind of request, as an administrator sets it: what the form asks and who decides, in turn. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { ArrowDown, ArrowUp, Check, Loader2, Plus, RotateCcw, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"
import { TypeIcon } from "@/components/requests/shared"
import { Problem } from "@/components/signatures/shared"
import { typedNumber } from "@/lib/clm/contract-documents"
import { amountLabel, typeLabel } from "@/lib/requests/text"
import { effectiveAfter, FIELD_MODES, FIELD_NAMES, isReadyKey, MAX_STEP_USERS, MAX_STEPS, NEW_TYPE, STEP_ROLES, typeProblems, type RequestType, type TypeStep } from "@/lib/requests/types"

interface Person { id: string; name: string; role: string }
interface Setup { types: RequestType[]; outcomes?: { payment: boolean; purchase: boolean }; currency: string; mayManage: boolean; people: Person[] }
/** A threshold is kept as typed until it is saved. */
interface DraftStep extends Omit<TypeStep, "above"> { above: string; limited: boolean }
interface Draft extends Omit<RequestType, "steps"> { steps: DraftStep[] }

const toDraft = (type: RequestType): Draft => ({ ...type, steps: type.steps.map((step) => ({ ...step, above: step.above ? String(step.above) : "", limited: Boolean(step.above) })) })
const fromDraft = (draft: Draft): RequestType => ({
  ...draft,
  name: draft.name?.trim() || null,
  steps: draft.steps.map(({ who, userIds, role, above, limited }) => ({ who, ...(who === "user" ? { userIds: userIds ?? [] } : {}), ...(who === "role" ? { role } : {}), above: limited ? typedNumber(above) : null })),
})
export const NEW_KEY = "new"

export function TypeSettings({ typeKey }: { typeKey: string }) {
  const t = useTranslations("requests")
  const locale = useLocale()
  const router = useRouter()
  const [setup, setSetup] = useState<Setup | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saved, setSaved] = useState("")
  const [failed, setFailed] = useState(false)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const isNew = typeKey === NEW_KEY

  const load = useCallback(async () => {
    setFailed(false)
    try {
      const res = await fetch("/api/v1/requests/types")
      const body = await res.json()
      if (!res.ok || !body?.data) return setFailed(true)
      const data = body.data as Setup
      setSetup(data)
      const type = isNew ? { ...NEW_TYPE, key: NEW_KEY, name: "" } : data.types.find((one) => one.key === typeKey)
      const next = type ? toDraft(type) : null
      setDraft(next)
      setSaved(JSON.stringify(next))
    } catch {
      setFailed(true)
    }
  }, [typeKey, isNew])
  useEffect(() => { void load() }, [load])

  if (failed || !setup || (setup && (!setup.mayManage || !draft))) {
    return (
      <div className="flex-1 p-6">
        {!failed && !setup ? <Loader2 className="mx-auto mt-16 h-6 w-6 animate-spin text-muted-foreground" /> : (
          <div className="mx-auto mt-16 max-w-md space-y-3 text-center">
            <p className="font-semibold">{t(failed ? "loadFailed" : !setup?.mayManage ? "typesAdminOnly" : "typeMissing")}</p>
            {failed ? <Button type="button" variant="outline" onClick={() => void load()}>{t("retry")}</Button> : <Button asChild variant="outline"><Link href="/requests">{t("title")}</Link></Button>}
          </div>
        )}
      </div>
    )
  }
  const now = draft!
  const type = fromDraft(now)
  const ready = isReadyKey(now.key)
  const names = new Map(setup.people.map((person) => [person.id, person.name]))
  const badSum = (step: DraftStep) => step.limited && !((typedNumber(step.above) ?? 0) > 0)
  const noPeople = (step: DraftStep) => step.who === "user" && !(step.userIds ?? []).some((id) => names.has(id))
  const problems = typeProblems(type)
  const blocked = problems.length > 0 || now.steps.some((step) => badSum(step) || noPeople(step))
  const changed = JSON.stringify(now) !== saved
  const title = isNew ? t("typeNew") : typeLabel(locale, { typeKey: now.key, typeName: setup.types.find((one) => one.key === now.key)?.name ?? null })
  const setStep = (index: number, next: Partial<DraftStep>) => setDraft((d) => d && { ...d, steps: d.steps.map((step, i) => (i === index ? { ...step, ...next } : step)) })
  const move = (index: number, by: number) => setDraft((d) => {
    if (!d) return d
    const steps = [...d.steps]
    ;[steps[index], steps[index + by]] = [steps[index + by], steps[index]]
    return { ...d, steps }
  })

  const save = async () => {
    if (busy) return
    setTried(true)
    if (blocked) return
    setBusy(true)
    try {
      const { key: _key, ...body } = type
      const clean = { ...body, steps: body.steps.map((step) => (step.userIds ? { ...step, userIds: step.userIds.filter((id) => names.has(id)) } : step)) }
      const res = await fetch(isNew ? "/api/v1/requests/types" : `/api/v1/requests/types/${encodeURIComponent(now.key)}`, { method: isNew ? "POST" : "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(clean) })
      const answer = await res.json().catch(() => null)
      if (res.ok) {
        toast.success(t("saved"))
        if (isNew) router.replace(`/requests/types/${answer.data.key}`)
        else await load()
        setTried(false)
      } else toast.error(t(answer?.code === "TOO_MANY_TYPES" ? "tooManyTypes" : "saveFailed"))
    } catch {
      toast.error(t("saveFailed"))
    }
    setBusy(false)
  }
  const remove = async () => {
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/requests/types/${encodeURIComponent(now.key)}`, { method: "DELETE" })
      if (!res.ok) toast.error(t("saveFailed"))
      else if (ready) { toast.success(t("restored")); await load() }
      else { toast.success(t("typeDeleted")); router.replace("/requests/types/expense") }
    } catch {
      toast.error(t("saveFailed"))
    }
    setConfirming(false)
    setBusy(false)
  }
  const stepLine = (one: RequestType) => one.steps.map((step) => `${step.who === "manager" ? t("who_manager") : step.who === "role" ? t(`role_${step.role}`) : (step.userIds ?? []).map((id) => names.get(id)).filter(Boolean).join(` ${t("or")} `)}${step.above ? ` (${t("aboveSum", { sum: amountLabel(locale, step.above, setup.currency) })})` : ""}`).join(" → ")

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader
        title={title}
        description={<p className="text-sm text-muted-foreground"><Link href="/requests" className="text-primary hover:underline">{t("title")}</Link> / {t("types")} / {title}</p>}
        actions={
          <>
            {!isNew && <Hint text={t(ready ? "restoreHint" : "typeDeleteHint")}><Button type="button" variant="outline" disabled={busy} onClick={() => setConfirming(true)} data-testid="type-remove">{ready ? <RotateCcw /> : <Trash2 />} {t(ready ? "restore" : "typeDelete")}</Button></Hint>}
            <Button type="button" disabled={busy || (!changed && !isNew)} onClick={() => void save()} data-testid="type-save">{busy ? <Loader2 className="animate-spin" /> : <Check />} {t("save")}</Button>
          </>
        }
      />
      {confirming && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
          <span className="flex-1">{t(ready ? "restoreAsk" : "typeDeleteAsk")}</span>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void remove()} data-testid="type-remove-yes">{t(ready ? "restore" : "typeDelete")}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>{t("cancel")}</Button>
        </div>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border bg-card p-5">
          <div>
            <h2 className="font-semibold">{t("asksTitle")}</h2>
            <p className="text-xs text-muted-foreground">{t("asksText")}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="type-name">{t("typeName")}</Label>
            <Input id="type-name" maxLength={80} value={now.name ?? ""} placeholder={ready ? typeLabel(locale, { typeKey: now.key, typeName: null }) : t("typeNamePlaceholder")} onChange={(e) => setDraft({ ...now, name: e.target.value })} />
            {tried && problems.some((p) => p.code === "NAME_REQUIRED") && <Problem text={t("problem_required")} />}
          </div>
          <ul className="divide-y border-t">
            {FIELD_NAMES.map((name) => (
              <li key={name} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="text-sm font-medium">{t(`set_${name}`)}</span>
                <span className="flex gap-1" role="group" aria-label={t(`set_${name}`)}>
                  {FIELD_MODES.map((mode) => (
                    <Button key={mode} type="button" size="sm" variant={now.fields[name] === mode ? "selected" : "outline"} aria-pressed={now.fields[name] === mode} onClick={() => setDraft({ ...now, fields: { ...now.fields, [name]: mode } })} data-testid={`type-${name}-${mode}`}>{t(`mode_${mode}`)}</Button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-4 rounded-xl border bg-card p-5">
          <div>
            <h2 className="font-semibold">{t("decidesTitle")}</h2>
            <p className="text-xs text-muted-foreground">{t("decidesText")}</p>
          </div>
          <ol className="space-y-3">
            {now.steps.map((step, index) => (
              <li key={index} className="space-y-2.5 rounded-lg border p-3" data-testid={`type-step-${index}`}>
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold">{index + 1}</span>
                  <div className="min-w-0 flex-1">
                    <Select value={step.who} aria-label={t("decidesTitle")} className="h-9" onChange={(e) => { const who = e.target.value as TypeStep["who"]; setStep(index, { who, userIds: [], role: who === "role" ? "manager" : undefined }) }} data-testid={`type-who-${index}`}>
                      <option value="manager">{t("who_manager")}</option>
                      <option value="user">{t("who_user")}</option>
                      <option value="role">{t("who_role")}</option>
                    </Select>
                  </div>
                  {index > 0 && <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={t("stepUp")} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>}
                  {index < now.steps.length - 1 && <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={t("stepDown")} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>}
                  {now.steps.length > 1 && <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={t("stepRemove")} onClick={() => setDraft({ ...now, steps: now.steps.filter((_, i) => i !== index) })}><Trash2 className="h-4 w-4" /></Button>}
                </div>
                {step.who === "manager" && <p className="text-xs text-muted-foreground">{t("who_manager_text")}</p>}
                {step.who === "role" && (
                  <Select value={step.role} aria-label={t("who_role")} className="h-9" onChange={(e) => setStep(index, { role: e.target.value })}>
                    {STEP_ROLES.map((role) => <option key={role} value={role}>{t(`role_${role}`)}</option>)}
                  </Select>
                )}
                {step.who === "user" && (
                  <div className="space-y-2">
                    {(step.userIds ?? []).length > 0 && (
                      <ul className="flex flex-wrap gap-2">
                        {(step.userIds ?? []).filter((id) => names.has(id)).map((id) => (
                          <li key={id} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-sm">{names.get(id)}<button type="button" aria-label={t("personRemove", { name: names.get(id) ?? "" })} onClick={() => setStep(index, { userIds: (step.userIds ?? []).filter((one) => one !== id) })}><X className="h-3.5 w-3.5 text-muted-foreground" /></button></li>
                        ))}
                      </ul>
                    )}
                    {(step.userIds ?? []).length < MAX_STEP_USERS && (
                      <Select value="" aria-label={t("who_user")} className="h-9" onChange={(e) => { if (e.target.value) setStep(index, { userIds: [...(step.userIds ?? []), e.target.value] }) }} data-testid={`type-person-${index}`}>
                        <option value="">{t((step.userIds ?? []).length > 0 ? "personMore" : "personAdd")}</option>
                        {setup.people.filter((person) => !(step.userIds ?? []).includes(person.id)).map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
                      </Select>
                    )}
                    {(step.userIds ?? []).length > 1 && <p className="text-xs text-muted-foreground">{t("anyOne")}</p>}
                    {tried && noPeople(step) && <Problem text={t("problem_person")} />}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant={step.limited ? "outline" : "selected"} aria-pressed={!step.limited} onClick={() => setStep(index, { limited: false })}>{t("always")}</Button>
                  <Button type="button" size="sm" variant={step.limited ? "selected" : "outline"} aria-pressed={step.limited} onClick={() => setStep(index, { limited: true })} data-testid={`type-limited-${index}`}>{t("aboveOnly")}</Button>
                  {step.limited && <span className="flex items-center gap-1.5 text-sm"><Input className="h-9 w-28 text-right tabular-nums" inputMode="decimal" value={step.above} aria-label={t("aboveOnly")} onChange={(e) => setStep(index, { above: e.target.value })} data-testid={`type-above-${index}`} /> {setup.currency}</span>}
                </div>
                {badSum(step) && (tried || step.above.trim() !== "") && <Problem text={t("problem_bad_amount")} />}
                {!badSum(step) && problems.some((p) => p.code === "ABOVE_WITHOUT_AMOUNT" && p.step === index) && <Problem text={t("problem_aboveWithoutAmount")} />}
              </li>
            ))}
          </ol>
          {tried && !now.steps.some(badSum) && problems.some((p) => p.code === "NO_STEP_ALWAYS") && <Problem text={t("problem_noStepAlways")} />}
          {now.steps.length < MAX_STEPS && <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...now, steps: [...now.steps, { who: "user", userIds: [], above: "", limited: false }] })} data-testid="type-step-add"><Plus /> {t("stepAdd")}</Button>}
          <div className="divide-y border-t">
            {(["payment", "purchase"] as const).filter((after) => setup.outcomes?.[after]).map((after) => {
              const possible = effectiveAfter(after, now.fields) !== "none"
              return (
                <div key={after} className="flex items-center justify-between gap-3 py-3">
                  <label htmlFor={`type-after-${after}`} className="text-sm"><span className="font-medium">{t(`setAfter_${after}`)}</span><span className="block text-xs text-muted-foreground">{t(possible ? `setAfter_${after}_text` : `setAfter_${after}_needs`)}</span></label>
                  <Switch id={`type-after-${after}`} disabled={!possible} checked={possible && now.after === after} onCheckedChange={(on) => setDraft({ ...now, after: on ? after : "none" })} data-testid={`type-after-${after}`} />
                </div>
              )
            })}
            <div className="flex items-center justify-between gap-3 py-3">
              <label htmlFor="type-remind" className="text-sm"><span className="font-medium">{t("remind")}</span><span className="block text-xs text-muted-foreground">{t("remindText")}</span></label>
              <Switch id="type-remind" checked={now.remindDaily} onCheckedChange={(remindDaily) => setDraft({ ...now, remindDaily })} />
            </div>
            <div className="flex items-center justify-between gap-3 py-3">
              <label htmlFor="type-active" className="text-sm"><span className="font-medium">{t("offered")}</span><span className="block text-xs text-muted-foreground">{t("offeredText")}</span></label>
              <Switch id="type-active" checked={now.isActive} onCheckedChange={(isActive) => setDraft({ ...now, isActive })} />
            </div>
            <p className="pt-3 text-xs text-muted-foreground">{t("deputyText")} <Link href="/settings/approval-delegates" className="text-primary hover:underline">{t("deputyLink")}</Link></p>
          </div>
        </section>
      </div>
      <section className="rounded-xl border bg-card p-5">
        <h2 className="font-semibold">{t("otherTypes")}</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {setup.types.filter((one) => one.key !== now.key).map((one) => (
            <Link key={one.key} href={`/requests/types/${one.key}`} className="flex items-start gap-3 rounded-lg border p-3 hover:bg-muted/40" data-testid={`type-link-${one.key}`}>
              <TypeIcon typeKey={one.key} />
              <span className="min-w-0"><span className="block truncate text-sm font-semibold">{typeLabel(locale, { typeKey: one.key, typeName: one.name })}</span><span className="line-clamp-2 block text-xs text-muted-foreground">{one.isActive ? stepLine(one) : t("notOffered")}</span></span>
            </Link>
          ))}
          {!isNew && <Link href={`/requests/types/${NEW_KEY}`} className="flex items-start gap-3 rounded-lg border p-3 hover:bg-muted/40" data-testid="type-link-new"><Plus className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden /><span><span className="block text-sm font-semibold">{t("typeNew")}</span><span className="block text-xs text-muted-foreground">{t("typeNewText")}</span></span></Link>}
        </div>
      </section>
    </div>
  )
}
