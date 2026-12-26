"use client"

/**
 * «AI fayl göndərir» — the organization's one switch for the inbox AI and the library «Materiallar»
 * (lib/inbox/materials/ai-files; mock-up docs/mockups/ai-agent-sales-gaps/files.html, owner 2026-12-23 «Давай»).
 *
 * It stands under «AI müştərini xatırlayır» for the same reason: it changes the AI of every channel at once. The
 * switch saves at the press. Below it the administrator writes as a customer would and sees what follows — on the
 * company's own files, by the functions the live reply asks (ai-files-example); nothing is sent to anybody.
 *
 * Not drawn at all for somebody the setting does not answer to (GET under `settings` read).
 */
import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { BellRing, Check, Paperclip } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { MaterialPicture } from "@/components/inbox/materials/material-picture"
import { MATERIAL_CHANNEL_NAMES } from "@/components/inbox/materials/material-words"
import { filesExample, type ExampleEvent, type ExampleState } from "@/lib/inbox/materials/ai-files-example"
import { MATERIAL_CHANNELS, type MaterialChannel } from "@/lib/inbox/materials/limits"
import type { MaterialView } from "@/lib/inbox/materials/store"
import { cn } from "@/lib/utils"

const URL = "/api/v1/settings/inbox-ai-files"
type Saved = "idle" | "saving" | "saved" | "failed"

const STATE_TONE: Record<ExampleState, string> = {
  sent: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300",
  offered: "bg-orange-50 text-orange-800 dark:bg-orange-950/40 dark:text-orange-300",
  failed: "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300",
  not_here: "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300",
  other: "text-muted-foreground",
}

export function AiFilesCard() {
  const t = useTranslations("aiFiles")
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [state, setState] = useState<Saved>("idle")
  const [materials, setMaterials] = useState<MaterialView[] | null>(null)
  const [channel, setChannel] = useState<MaterialChannel>("whatsapp")
  const [text, setText] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [accepted, setAccepted] = useState(false)
  const [refused, setRefused] = useState(false)

  useEffect(() => {
    let alive = true
    const read = (address: string) => fetch(address).then(async (res) => (res.ok ? (await res.json())?.data : null)).catch(() => null)
    void Promise.all([read(URL), read("/api/v1/inbox/materials")]).then(([setting, library]) => {
      if (!alive) return
      if (typeof setting?.enabled !== "boolean") setUnavailable(true)
      else setEnabled(setting.enabled)
      setMaterials(Array.isArray(library?.materials) ? library.materials : [])
    })
    return () => { alive = false }
  }, [])

  // Questions on the company's own files, and one nobody has a file for.
  const questions = useMemo(() => [...(materials ?? []).slice(0, 3).map((material) => t("askHave", { name: material.name })), t("askAbsent")], [materials, t])
  const asked = text ?? questions[0]
  const example = useMemo(
    () => filesExample({ enabled: enabled === true, materials: materials ?? [], channel, text: asked, accepted, refused }),
    [enabled, materials, channel, asked, accepted, refused],
  )

  if (unavailable) return null

  const change = async (next: boolean) => {
    if (enabled === null || state === "saving") return
    const before = enabled
    setEnabled(next)
    setState("saving")
    const res = await fetch(URL, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) }).catch(() => null)
    if (res?.ok) setState("saved")
    else { setEnabled(before); setState("failed") }
  }
  const ask = (next: string) => { if (next.trim()) { setText(next.trim()); setAccepted(false) } }

  const on = enabled === true
  const count = materials?.length ?? 0
  const teamText = (event: Extract<ExampleEvent<MaterialView>, { kind: "team" }>) =>
    t(`team.${event.because}`, { name: event.material?.name ?? "", channel: MATERIAL_CHANNEL_NAMES[channel] })

  return (
    <section className="@container rounded-2xl border bg-card p-5 shadow-sm" data-testid="ai-files-card" aria-busy={enabled === null}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-orange-100 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300">
            <Paperclip className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
              {t("title")}
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{t("everyChannel")}</span>
            </h2>
            <p className="text-sm text-muted-foreground">{t("text")}</p>
          </div>
        </div>
        {enabled === null ? (
          <div className="h-6 w-32 animate-pulse rounded bg-muted" />
        ) : (
          <div className="flex shrink-0 flex-col items-end gap-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <Switch id="ai-files-switch" checked={on} disabled={state === "saving"} onCheckedChange={(next) => void change(next)} aria-label={t("title")} />
              <span data-testid="ai-files-state">{on ? t("on") : t("off")}</span>
            </label>
            <span role="status" data-testid="ai-files-saved" className={cn(
              "min-h-4 text-xs",
              state === "saved" && "text-emerald-700 dark:text-emerald-400",
              state === "failed" && "text-red-700 dark:text-red-400",
              (state === "idle" || state === "saving") && "text-transparent",
            )}>
              {state === "failed" ? t("failed") : state === "saved" ? t("saved") : "·"}
            </span>
          </div>
        )}
      </div>

      {enabled !== null && materials !== null && (
        <>
          <p data-testid="ai-files-now" className={cn(
            "mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-sm font-medium",
            on && count > 0 ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
              : on ? "bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200" : "bg-muted text-muted-foreground",
          )}>
            <span>{on ? (count > 0 ? t("nowOn", { count }) : t("nowEmpty")) : t("nowOff")}</span>
            <Link href="/inbox/materials" className="font-semibold text-orange-700 underline-offset-2 hover:underline dark:text-orange-300">{t("openLibrary")}</Link>
          </p>

          <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-6 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] @3xl:grid-rows-[auto_1fr]">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold">{t("tryTitle")}</h3>
              <p className="text-sm text-muted-foreground">{t("tryText")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {questions.map((question) => (
                  <button key={question} type="button" aria-pressed={asked === question} onClick={() => ask(question)} data-testid="ai-files-question" className={cn(
                    "max-w-full rounded-full border px-3 py-1.5 text-left text-sm [overflow-wrap:anywhere]",
                    asked === question ? "border-orange-500 bg-orange-50 font-medium text-orange-900 dark:bg-orange-950/40 dark:text-orange-200" : "hover:bg-muted",
                  )}>{question}</button>
                ))}
              </div>
              <form className="mt-3 flex flex-col gap-2 sm:flex-row" onSubmit={(event) => { event.preventDefault(); ask(draft) }}>
                <Input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={t("askOwn")} aria-label={t("askOwn")} maxLength={300} data-testid="ai-files-own" className="min-w-0 flex-1" />
                <Button type="submit" variant="outline" disabled={!draft.trim()} className="h-10" data-testid="ai-files-ask">{t("askButton")}</Button>
              </form>
              <label className="mt-3 flex w-fit cursor-pointer items-center gap-2 text-sm">
                <input type="checkbox" checked={refused} onChange={(event) => setRefused(event.target.checked)} className="h-4 w-4 accent-orange-600" data-testid="ai-files-refused" />
                {t("ifRefused")}
              </label>
            </div>

            {/* Beside both on a wide page; right under the question on a phone. */}
            <div className="flex min-w-0 flex-col self-start rounded-2xl bg-[#efeae2] p-4 @3xl:sticky @3xl:top-4 @3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 dark:bg-muted/40">
              <p className="text-sm font-semibold">{t("phoneTitle")}</p>
              <div role="group" aria-label={t("phoneTitle")} className="mt-2 flex flex-wrap gap-1">
                {MATERIAL_CHANNELS.map((name) => (
                  <button key={name} type="button" aria-pressed={channel === name} onClick={() => { setChannel(name); setAccepted(false) }} className={cn(
                    "rounded-full px-2.5 py-1 text-xs font-medium",
                    channel === name ? "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900" : "bg-white/70 text-neutral-700 hover:bg-white dark:bg-card/70 dark:text-neutral-200",
                  )}>{MATERIAL_CHANNEL_NAMES[name]}</button>
                ))}
              </div>
              <div className="mt-4 flex flex-col gap-1.5" data-testid="ai-files-phone">
                {example.events.map((event, index) => {
                  switch (event.kind) {
                    case "customer":
                      return <div key={index} className="max-w-[88%] self-start rounded-xl bg-white px-3 py-2 text-sm shadow-sm [overflow-wrap:anywhere] dark:bg-card">{event.text}</div>
                    case "accept":
                      return (
                        <button key={index} type="button" onClick={() => setAccepted(true)} data-testid="ai-files-accept" className="self-start rounded-xl border-2 border-dashed border-orange-400 bg-white px-3 py-2 text-sm font-medium text-orange-800 hover:bg-orange-50 dark:bg-card dark:text-orange-300">
                          {event.text}
                        </button>
                      )
                    case "answer":
                      return <div key={index} className="max-w-[92%] self-end rounded-xl bg-[#dcf8c6] px-3 py-2 text-sm text-neutral-900 shadow-sm [overflow-wrap:anywhere]">{event.text}</div>
                    case "plain":
                      return <div key={index} className="max-w-[92%] self-end rounded-xl border border-dashed border-neutral-400 px-3 py-2 text-sm italic text-neutral-700 dark:text-neutral-300">{t("plain")}</div>
                    case "file":
                      return event.failed ? (
                        <div key={index} className="max-w-[92%] self-end rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
                          <b>{event.material.name}</b><br />{t("notDelivered")}
                        </div>
                      ) : event.material.kind === "link" ? (
                        <div key={index} className="max-w-[92%] self-end rounded-xl bg-[#dcf8c6] px-3 py-2 text-sm text-neutral-900 shadow-sm [overflow-wrap:anywhere]">
                          {event.material.name}<br /><span className="text-sky-800 underline">{event.material.linkUrl}</span>
                        </div>
                      ) : (
                        <div key={index} className="w-[72%] self-end overflow-hidden rounded-xl bg-[#dcf8c6] p-1 text-xs text-neutral-900 shadow-sm">
                          <MaterialPicture kind={event.material.kind} src={event.material.thumbUrl} className="aspect-[16/10] w-full rounded-lg" />
                          {event.material.kind !== "image" && <p className="truncate px-1.5 py-1 font-medium">{event.material.name}</p>}
                        </div>
                      )
                    case "team":
                      return (
                        <div key={index} className="mt-1 flex items-start gap-2 self-stretch rounded-xl bg-white/80 px-3 py-2 text-xs dark:bg-card/80" data-testid="ai-files-team">
                          <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
                          <span className="min-w-0 [overflow-wrap:anywhere]">{event.because !== "off" && <><b>{t("teamTitle")}</b><br /></>}{teamText(event)}</span>
                        </div>
                      )
                  }
                })}
              </div>
              <p className="mt-4 text-xs text-muted-foreground">{t("phoneNote")}</p>
            </div>

            <div className="min-w-0 space-y-6">
              <div className="border-t pt-5">
                <h3 className="text-sm font-semibold">{t("seenTitle")}</h3>
                <p className="text-sm text-muted-foreground">{on ? (example.seen.length > 0 ? t("seenText") : t("seenNone")) : t("seenOff")}</p>
                {example.seen.length > 0 && (
                  <ul className="mt-2 divide-y" data-testid="ai-files-seen">
                    {example.seen.map(({ material, state: mark }) => (
                      <li key={material.id} data-state={mark} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 py-2 @lg:grid-cols-[auto_minmax(0,1fr)_auto]">
                        <MaterialPicture kind={material.kind} src={material.thumbUrl} className="h-10 w-14 shrink-0 rounded-md [&_span]:h-5 [&_span]:w-5" />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium [overflow-wrap:anywhere]">{material.name}</span>
                          <span className="line-clamp-2 text-xs text-muted-foreground">{material.whenToSend}</span>
                        </span>
                        <span className={cn("col-start-2 w-fit rounded-full text-xs font-medium @lg:col-start-3", mark !== "other" && "px-2 py-0.5", STATE_TONE[mark])}>{t(`state.${mark}`)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="border-t pt-5">
                <h3 className="text-sm font-semibold">{t("sureTitle")}</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {(["sure1", "sure2", "sure3", "sure4"] as const).map((key) => (
                    <li key={key} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-400" />
                      <span className="min-w-0">{t(key)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
