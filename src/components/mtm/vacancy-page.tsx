"use client"

/**
 * A vacancy on a candidate's phone, `/is/<token>` (docs/mockups/personnel-hiring): what is offered, and four things to give —
 * a name, a number, a resume if there is one, and leave to keep them. The same card HR see while they write it.
 */
import { useEffect, useRef, useState, type FormEvent } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PhoneInput } from "@/components/ui/phone-input"
import { FieldProblem, PROBLEM_FIELD } from "@/components/contracts/field-problem"
import { VacancyAdvertCard } from "@/components/mtm/hiring-advert"
import { HiringPicture } from "@/components/mtm/hiring-parts"
import { prepareDemoFormSolution, type DemoFormSolutionPayload } from "@/lib/demo-center/form-challenge-client"
import { cn } from "@/lib/utils"
import { CANDIDATE_NAME_MAX, RESUME_MAX_BYTES } from "@/lib/mtm/hiring"
import type { VacancyAdvert } from "@/lib/mtm/hiring-store"

const LOCALES = ["az", "ru", "en"] as const
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.docx,.doc,application/pdf,image/*"
type Field = "name" | "phone" | "consent" | "file"

export function VacancyPageView({ token, advert, source }: { token: string; advert: VacancyAdvert | null; source: string }) {
  const t = useTranslations("vacancyPage"), locale = useLocale(), api = `/api/v1/public/vacancy/${encodeURIComponent(token)}`
  const [form, setForm] = useState({ name: "", phone: "+994", website: "" }), [consent, setConsent] = useState(false), [file, setFile] = useState<File | null>(null)
  const [problem, setProblem] = useState<{ field: Field | null; text: string } | null>(null), [state, setState] = useState<"form" | "sending" | "sent" | "gone">(advert ? "form" : "gone")
  const check = useRef<Promise<DemoFormSolutionPayload | null> | null>(null), pick = useRef<HTMLInputElement>(null)
  useEffect(() => { if (advert) check.current = prepareDemoFormSolution(api) }, [advert, api])
  const at = (field: Field) => (problem?.field === field ? problem.text : null), wrong = (field: Field, key: string = field) => setProblem({ field, text: t(`problems.${key}`) })

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (state !== "form") return
    if (!/\p{L}.*\p{L}/u.test(form.name.trim())) return wrong("name")
    if (form.phone.replace(/\D/g, "").length < 9) return wrong("phone")
    if (!consent) return wrong("consent")
    setProblem(null); setState("sending")
    try {
      const body = new FormData()
      body.set("input", JSON.stringify({ name: form.name, phone: form.phone, website: form.website, consent, source, challenge: await check.current }))
      if (file) body.set("file", file)
      const response = await fetch(api, { method: "POST", body }), answer = await response.json().catch(() => null) as { success?: boolean; code?: string; problem?: string } | null
      if (response.ok && answer?.success) { setState("sent"); return }
      setState(answer?.code === "GONE" ? "gone" : "form")
      if (answer?.code === "CHECK_AGAIN") check.current = prepareDemoFormSolution(api)
      const [field, what] = (answer?.problem ?? "").split(":")
      if (field === "file") wrong("file", `file_${what}`)
      else if (field === "name" || field === "phone" || field === "consent") wrong(field)
      else setProblem({ field: null, text: t(answer?.code === "SLOW_DOWN" ? "problems.slow" : "problems.again") })
    } catch { setState("form"); setProblem({ field: null, text: t("problems.again") }) }
  }

  return <main className="min-h-dvh bg-stone-100 px-4 pb-16 pt-4 text-foreground dark:bg-stone-950" lang={locale} data-testid="vacancy-page"><div className="mx-auto grid max-w-md gap-4">
    <nav className="flex justify-end gap-1" aria-label="AZ RU EN">{LOCALES.map((one) => <a key={one} data-crm-color-role="toggle" href={`?m=${source}&lang=${one}`} hrefLang={one} aria-current={one === locale ? "true" : undefined} className={cn("grid min-h-11 min-w-11 place-items-center rounded-xl text-sm font-bold uppercase", one === locale ? "bg-foreground text-background" : "text-muted-foreground hover:bg-card")}>{one}</a>)}</nav>
    {state === "gone" || !advert ? <section className="grid justify-items-center gap-2 rounded-[1.25rem] bg-card px-5 py-10 text-center" data-testid="vacancy-gone"><HiringPicture name="archive" className="h-16 w-16" /><h1 className="mt-2 text-2xl font-extrabold leading-tight">{t("gone")}</h1><p className="text-muted-foreground">{t("goneHow")}</p></section>
      : state === "sent" ? <section className="grid justify-items-center gap-2 rounded-[1.25rem] bg-card px-5 py-10 text-center" role="status" data-testid="vacancy-sent"><HiringPicture name="ok" className="h-16 w-16" /><h1 className="mt-2 text-2xl font-extrabold leading-tight">{t("thanks")}</h1><p>{t("received", { company: advert.company })}</p></section>
      : <><VacancyAdvertCard advert={advert} />
        <form className="grid gap-4 rounded-[1.25rem] bg-card p-4 sm:p-5" noValidate onSubmit={(event) => void send(event)} data-testid="vacancy-form">
          <div className="space-y-1"><label htmlFor="apply-name" className="block font-semibold">{t("name")}</label><Input id="apply-name" name="name" autoComplete="name" maxLength={CANDIDATE_NAME_MAX} className={cn("min-h-12 rounded-xl text-base", at("name") && PROBLEM_FIELD)} value={form.name} onChange={(event) => { setForm({ ...form, name: event.target.value }); setProblem(null) }} />{at("name") ? <FieldProblem text={at("name")!} /> : null}</div>
          <div className="space-y-1 [&_select]:min-h-12 [&_select]:rounded-xl"><label htmlFor="apply-phone" className="block font-semibold">{t("phone")}</label><PhoneInput id="apply-phone" name="phone" className="min-h-12 rounded-xl text-base" autoComplete="tel" value={form.phone} onValueChange={(phone) => { setForm((now) => ({ ...now, phone })); setProblem(null) }} />{at("phone") ? <FieldProblem text={at("phone")!} /> : null}</div>
          <div className="space-y-1"><input ref={pick} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} data-testid="apply-file" onChange={(event) => { const picked = event.target.files?.[0] ?? null; setProblem(null); if (picked && picked.size > RESUME_MAX_BYTES) { setFile(null); wrong("file", "file_large") } else setFile(picked) }} />
            <Button type="button" variant="outline" className="h-auto min-h-14 w-full justify-start gap-3 whitespace-normal rounded-2xl pl-2 text-left text-base" onClick={() => pick.current?.click()}><HiringPicture name={file ? "ok" : "pdf"} className="h-10 w-10" /><span className="min-w-0 break-words">{file ? file.name : t("file")}</span></Button>{at("file") ? <FieldProblem text={at("file")!} /> : <p className="text-sm text-muted-foreground">{t("fileOptional")}</p>}</div>
          <div><label className="grid cursor-pointer grid-cols-[1.5rem_minmax(0,1fr)] gap-3 text-[15px] leading-snug"><input type="checkbox" className="mt-0.5 h-5 w-5 accent-orange-600" checked={consent} onChange={(event) => { setConsent(event.target.checked); setProblem(null) }} data-testid="apply-consent" /><span>{t("consent")}</span></label>{at("consent") ? <FieldProblem text={at("consent")!} /> : null}</div>
          {/* A person never sees this field; a script fills it. */}<input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" value={form.website} onChange={(event) => setForm({ ...form, website: event.target.value })} />
          {problem && !problem.field ? <p role="alert" className="font-semibold text-destructive" data-testid="apply-error">{problem.text}</p> : null}
          <Button type="submit" className="min-h-14 w-full rounded-2xl text-base" disabled={state === "sending"} data-testid="apply-send">{t(state === "sending" ? "sending" : "send")}</Button></form></>}
  </div></main>
}
