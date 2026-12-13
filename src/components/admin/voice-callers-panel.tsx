"use client"

import { useTranslations } from "next-intl"
import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"

type Caller = { id: string; callerE164: string; lineE164: string; label: string | null }
type Line = { e164: string; holder: string }
type Data = { callers: Caller[]; lines: Line[] }
type Problem = "invalid" | "taken" | "channel" | "generic"

const PROBLEMS: Record<string, Problem> = { invalid_number: "invalid", caller_taken: "taken", no_channel: "channel" }

/**
 * Phones whose calls on another client's number this client takes (owner,
 * 2026-12-13: a demo without a number of its own). Nothing to offer while no
 * other client holds a number, so then the card is not drawn.
 */
export function VoiceCallersPanel({ tenantId }: { tenantId: string }) {
  const t = useTranslations("voiceLineNumbers")
  const [data, setData] = useState<Data | null>(null)
  const [phone, setPhone] = useState("")
  const [label, setLabel] = useState("")
  const [line, setLine] = useState("")
  const [problem, setProblem] = useState<Problem | null>(null)
  const [holder, setHolder] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const url = `/api/v1/admin/tenants/${tenantId}/voice-callers`

  const apply = (body: { data?: Partial<Data> }) => {
    // Anything but the panel's own answer shows as nothing to offer, never a crash of the tenant page.
    setData({ callers: Array.isArray(body.data?.callers) ? body.data.callers : [], lines: Array.isArray(body.data?.lines) ? body.data.lines : [] })
  }
  const load = useCallback(async () => {
    const response = await fetch(url, { cache: "no-store" })
    if (response.ok) apply(await response.json())
  }, [url])
  useEffect(() => { void load() }, [load])

  if (!data || (!data.lines.length && !data.callers.length)) return null
  const chosen = line || data.lines[0]?.e164 || ""
  const holderOf = (e164: string) => data.lines.find((item) => item.e164 === e164)?.holder

  async function add() {
    setBusy(true); setProblem(null); setHolder(null)
    try {
      const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone, line: chosen, label: label || undefined }) })
      const body = await response.json().catch(() => ({}))
      if (response.ok) { apply(body); setPhone(""); setLabel(""); return }
      setProblem(PROBLEMS[String(body.error)] ?? "generic")
      setHolder(body.holder ?? null)
    } finally { setBusy(false) }
  }
  async function remove(id: string) {
    setBusy(true)
    try {
      const response = await fetch(`${url}?callerId=${encodeURIComponent(id)}`, { method: "DELETE" })
      if (response.ok) apply(await response.json())
    } finally { setBusy(false) }
  }

  return (
    <Card className="p-5">
      <h3 className="mb-1 text-base font-semibold">{t("callersTitle")}</h3>
      <p className="mb-4 text-xs text-muted-foreground">{t("callersHint")}</p>
      <div className="space-y-2">
        {data.callers.length === 0 ? <p className="text-sm text-muted-foreground">{t("callersNone")}</p>
          : data.callers.map((row) => (
            <div key={row.id} className="flex items-center justify-between rounded-lg border border-zinc-200 px-3 py-2 dark:border-zinc-700">
              <div className="min-w-0">
                <div className="text-sm font-semibold tabular-nums">{row.callerE164}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {row.label ?? t("noLabel")} · {t("callersOnLine", { line: row.lineE164, holder: holderOf(row.lineE164) ?? "—" })}
                </div>
              </div>
              <Button size="sm" variant="outline" className="text-red-600" disabled={busy} onClick={() => void remove(row.id)}>{t("remove")}</Button>
            </div>
          ))}
      </div>
      {data.lines.length ? (
        <div className="mt-4 space-y-2">
          {data.lines.length > 1 ? (
            <select value={chosen} aria-label={t("callersLine")} onChange={(event) => setLine(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              {data.lines.map((item) => <option key={item.e164} value={item.e164}>{item.e164} · {item.holder}</option>)}
            </select>
          ) : null}
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
            <Input value={phone} placeholder="050 123 45 67" aria-label={t("callersPhone")} onChange={(event) => setPhone(event.target.value)} />
            <Input value={label} placeholder={t("callersLabelPlaceholder")} aria-label={t("label")} onChange={(event) => setLabel(event.target.value)} />
            <Button disabled={busy || phone.trim().length < 5} onClick={() => void add()}>{t("add")}</Button>
          </div>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-2 text-xs text-red-600">
          {problem === "taken" ? t("callersTaken", { holder: holder ?? "—" }) : problem === "channel" ? t("callersNoChannel")
            : problem === "invalid" ? t("invalid") : t("generic")}
        </p>
      ) : null}
    </Card>
  )
}
