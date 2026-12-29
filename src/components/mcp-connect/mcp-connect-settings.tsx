"use client"

import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Check, Copy, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { formatDate } from "@/lib/format-date"
import type { ConnectionView } from "@/lib/mcp/connections"

/** Where Claude keeps connectors, whatever its menu calls them this month. */
const CLAUDE_CONNECTORS = "https://claude.ai/customize/connectors"

/** Names of the modules are the ones the client's card in the CRM already uses. */
const WALL: Record<string, string> = { booking: "meetings", omnichannel: "omni", voip: "calls", mtm: "field", analytics: "reports", "public-sector": "publicSector", ai: "davinci" }

type State = { opened: boolean; enabled: boolean; write: boolean; modules: Array<{ id: string; open: boolean }>; address: string; connections: ConnectionView[] }

/** «Settings → MCP Connect»: the company's switch, how to connect, and who is connected now. */
export function McpConnectSettings() {
  const t = useTranslations("mcpConnect.settings")
  const wall = useTranslations("moduleWall.modules")
  const apps = useTranslations("mcpConnect.consent.apps")
  const locale = useLocale()
  const [state, setState] = useState<State | null>(null)
  const [problem, setProblem] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<"address" | "guide" | null>(null)
  const [asking, setAsking] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/v1/settings/mcp-connect")
      if (!response.ok) throw new Error()
      setState((await response.json() as { data: State }).data)
      setProblem(false)
    } catch {
      setProblem(true)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  async function send(url: string, init: RequestInit) {
    setBusy(true)
    try {
      const response = await fetch(url, init)
      if (!response.ok) throw new Error()
      await load()
    } catch {
      setProblem(true)
    } finally {
      setBusy(false)
      setAsking(null)
    }
  }

  const turn = (next: { enabled: boolean; write?: boolean; closed?: string[] }) => send("/api/v1/settings/mcp-connect", {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next),
  })
  const end = (id: string) => send(`/api/v1/settings/mcp-connect/connections/${id}`, { method: "DELETE" })

  const moduleName = (id: string) => id === "settings" ? t("settingsModule") : wall(`${WALL[id] ?? id}.name`)
  const turnModule = (modules: State["modules"], id: string, open: boolean) =>
    turn({ enabled: true, closed: modules.filter((one) => (one.id === id ? !open : !one.open)).map((one) => one.id) })

  async function copy(what: "address" | "guide", text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(what)
      setTimeout(() => setCopied(null), 2000)
    } catch { /* the text stays selectable */ }
  }
  const claudeSteps = (address: string) => [t("claude1"), t("claude2", { address }), t("claude3"), t("claude4")]
  const guide = (address: string) => [...claudeSteps(address).map((step, index) => `${index + 1}. ${step}`), "", t("claudeCompany")].join("\n")

  const day = (value: string) => formatDate(value, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">MCP Connect</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
      </div>
      {problem && <p role="alert" className="text-sm text-red-600">{t("failed")}</p>}
      {state && !state.opened && <p className="rounded-xl border bg-card p-5 text-sm">{t("notOpened")}</p>}
      {state?.opened && (
        <>
          <section className="rounded-xl border bg-card p-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-semibold">{t("switch")}</h2>
                <p className="mt-1 text-sm text-muted-foreground">{state.enabled ? t("isOn") : t("isOff")}</p>
              </div>
              <Switch aria-label={t("switch")} checked={state.enabled} disabled={busy} onCheckedChange={(on) => void turn({ enabled: on })} />
            </div>
            {state.enabled && (
              <div className="mt-4 flex items-center justify-between gap-4 border-t pt-4">
                <div>
                  <h3 className="text-sm font-semibold">{t("write")}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{state.write ? t("writeOn") : t("writeOff")}</p>
                </div>
                <Switch aria-label={t("write")} checked={state.write} disabled={busy} onCheckedChange={(on) => void turn({ enabled: true, write: on })} />
              </div>
            )}
            <p className="mt-4 border-t pt-4 text-xs text-muted-foreground">{t("privacy")}</p>
          </section>

          {state.enabled && (
            <section className="rounded-xl border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold">{t("modulesTitle", { open: state.modules.filter((one) => one.open).length, all: state.modules.length })}</h2>
                {state.modules.some((one) => !one.open) && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void turn({ enabled: true, closed: [] })}>{t("modulesAll")}</Button>
                )}
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{t("modulesText")}</p>
              <ul className="mt-3 grid gap-x-8 sm:grid-cols-2">
                {state.modules.map((one) => (
                  <li key={one.id} className="flex min-h-11 items-center justify-between gap-4 border-b py-2">
                    <span className="min-w-0 text-sm">{moduleName(one.id)}</span>
                    <Switch aria-label={moduleName(one.id)} checked={one.open} disabled={busy} onCheckedChange={(open) => void turnModule(state.modules, one.id, open)} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {state.enabled && (
            <section className="rounded-xl border bg-card p-5">
              <h2 className="font-semibold">{t("howTitle")}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{t("howText")}</p>
              <div className="mt-3 flex items-center gap-2">
                <code className="min-w-0 flex-1 select-all break-all rounded-md bg-muted px-3 py-2 text-sm">{state.address}</code>
                <Button variant="outline" size="sm" onClick={() => void copy("address", state.address)}>
                  {copied === "address" ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}{copied === "address" ? t("copied") : t("copy")}
                </Button>
              </div>
              <h3 className="mt-5 text-sm font-semibold">{t("claudeTitle")}</h3>
              <ol className="mt-2 list-decimal space-y-2 break-words pl-5 text-sm">
                {claudeSteps(state.address).map((step) => <li key={step}>{step}</li>)}
              </ol>
              <p className="mt-2 text-sm text-muted-foreground">{t("claudeCompany")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button asChild size="sm">
                  <a href={CLAUDE_CONNECTORS} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1 h-4 w-4" />{t("claudeOpen")}</a>
                </Button>
                <Button variant="outline" size="sm" onClick={() => void copy("guide", guide(state.address))}>
                  {copied === "guide" ? <Check className="mr-1 h-4 w-4" /> : <Copy className="mr-1 h-4 w-4" />}{copied === "guide" ? t("copied") : t("copyGuide")}
                </Button>
              </div>
              <p className="mt-5 border-t pt-4 text-sm">{t("chatgpt")}</p>
            </section>
          )}

          <section className="rounded-xl border bg-card p-5">
            <h2 className="font-semibold">{t("connected", { count: state.connections.length })}</h2>
            {state.connections.length === 0 && <p className="mt-1 text-sm text-muted-foreground">{t("nobody")}</p>}
            <ul className="divide-y">
              {state.connections.map((one) => (
                <li key={one.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{one.person} · {apps(one.app as "claude")}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(one.canWrite ? "mayWrite" : "readsOnly")} · {one.lastUsedAt ? t("used", { day: day(one.lastUsedAt), calls: one.calls }) : t("neverUsed")}
                    </p>
                  </div>
                  {asking === one.id ? (
                    <div className="flex gap-2">
                      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void end(one.id)}>{t("endSure")}</Button>
                      <Button size="sm" variant="outline" onClick={() => setAsking(null)}>{t("keep")}</Button>
                    </div>
                  ) : <Button size="sm" variant="outline" onClick={() => setAsking(one.id)}>{t("end")}</Button>}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  )
}
