"use client"

import { useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Check, ShieldCheck, X } from "lucide-react"
import { Button } from "@/components/ui/button"

function Card({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 text-card-foreground shadow-sm">{children}</div>
    </main>
  )
}

export function ConsentRefused({ title, text, back }: { title: string; text: string; back: string }) {
  return (
    <Card>
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{text}</p>
      <Link href="/" className="mt-5 inline-block text-sm font-medium underline">{back}</Link>
    </Card>
  )
}

/** What the person reads before their assistant sees anything: which assistant, as whom, what it gets and what it does not. */
export function ConsentView({ app, person, company, mayWrite, request }: {
  app: "claude" | "chatgpt" | "local"; person: string; company: string; mayWrite: boolean; request: Record<string, string>
}) {
  const t = useTranslations("mcpConnect.consent")
  const reasons = useTranslations("mcpConnect.consent.reasons")
  const [busy, setBusy] = useState(false)
  // Off until the person ticks it: reading is what they came for, creating is a second permission.
  const [write, setWrite] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  async function answer(allow: boolean) {
    setBusy(true)
    setProblem(null)
    try {
      const response = await fetch("/api/v1/mcp-connect/consent", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ request, allow, write }),
      })
      const body = await response.json().catch(() => null) as { data?: { redirect?: string }; code?: string } | null
      if (response.ok && body?.data?.redirect) {
        window.location.assign(body.data.redirect)
        return
      }
      setProblem(body?.code && reasons.has(body.code) ? reasons(body.code) : t("failed"))
    } catch {
      setProblem(t("failed"))
    }
    setBusy(false)
  }

  return (
    <Card>
      <h1 className="text-lg font-semibold">{t("title", { app: t(`apps.${app}`) })}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t("as", { person, company })}</p>
      <ul className="mt-5 space-y-3 text-sm">
        <li className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />{t("sees")}</li>
        <li className="flex gap-2"><X className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />{t(mayWrite ? "cannotChange" : "cannot")}</li>
        <li className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />{t(`goesTo.${app}`)}</li>
      </ul>
      {mayWrite && (
        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={write} disabled={busy} onChange={(event) => setWrite(event.target.checked)} />
          <span><span className="font-medium">{t("write")}</span><span className="mt-0.5 block text-xs text-muted-foreground">{t("writeHint")}</span></span>
        </label>
      )}
      <p className="mt-5 text-xs text-muted-foreground">{t("onlyIfYou")}</p>
      {problem && <p role="alert" className="mt-4 text-sm text-red-600">{problem}</p>}
      <div className="mt-6 flex gap-3">
        <Button className="flex-1" disabled={busy} onClick={() => void answer(true)}>{t("allow")}</Button>
        <Button className="flex-1" variant="outline" disabled={busy} onClick={() => void answer(false)}>{t("refuse")}</Button>
      </div>
    </Card>
  )
}
