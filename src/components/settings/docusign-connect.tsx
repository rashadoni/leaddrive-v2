"use client"

/**
 * «Настройки → Интеграции»: the organization's own DocuSign (src/lib/esign/docusign/config.ts).
 *
 * Three states, one thing to do in each: not connected — the four details from DocuSign; waiting — the person
 * agrees at DocuSign once and comes back; connected — the account's name. The key is never shown again.
 */
import { useCallback, useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { ExternalLink, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

type Connection = { state: "connected" | "consent"; environment: "demo" | "production"; accountName: string; consentUrl?: string }
const EMPTY = { integrationKey: "", userId: "", privateKey: "", accountId: "", environment: "production" as "demo" | "production" }
const URL_ = "/api/v1/integrations/esign-provider"

export function DocuSignConnect({ orgId }: { orgId?: string | null }) {
  const t = useTranslations("docusign")
  const [loaded, setLoaded] = useState(false)
  const [connection, setConnection] = useState<Connection | null>(null)
  const [redirectUri, setRedirectUri] = useState("")
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ field: string | null; text: string } | null>(null)
  const [removing, setRemoving] = useState(false)

  const call = useCallback(
    (method: string, body?: unknown) =>
      fetch(URL_, {
        method,
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(orgId ? { "x-organization-id": String(orgId) } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    [orgId],
  )
  const load = useCallback(async () => {
    try {
      const res = await call("GET")
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) return
      setConnection(json.data.docusign ?? null)
      setRedirectUri(json.data.redirectUri ?? "")
      setLoaded(true)
    } catch {
      // The row stays without its button: nothing can be changed by a person the server does not answer.
    }
  }, [call])
  useEffect(() => {
    void load()
  }, [load])

  const failure = (json: { code?: string; field?: string; count?: number } | null) => {
    if (json?.code === "FIELD" && json.field) return { field: json.field, text: t(`field.${json.field}` as never) }
    if (json?.code === "DOCUSIGN_ACCESS") return { field: null, text: t("errAccess") }
    if (json?.code === "DOCUSIGN_UNAVAILABLE") return { field: null, text: t("errUnavailable") }
    if (json?.code === "DOCUSIGN_IN_USE") return { field: null, text: t("errInUse", { count: json.count ?? 0 }) }
    return { field: null, text: t("errOther") }
  }
  const send = async (body: unknown) => {
    setBusy(true)
    setError(null)
    try {
      const res = await call("POST", body)
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(failure(json))
        return
      }
      if (json.data.state === "consent" && connection?.state === "consent") setError({ field: null, text: t("stillWaiting") })
      setForm(EMPTY)
      setOpen(false)
      await load()
    } catch {
      setError({ field: null, text: t("errOther") })
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    setError(null)
    try {
      const res = await call("DELETE")
      if (res.ok) {
        setConnection(null)
        return
      }
      setError(failure(await res.json().catch(() => null)))
    } catch {
      setError({ field: null, text: t("errOther") })
    }
  }

  const field = (name: "integrationKey" | "userId" | "accountId", optional = false) => (
    <div>
      <Label htmlFor={`docusign-${name}`} className="text-xs">
        {t(`label.${name}` as never)}
        {optional ? ` ${t("optional")}` : ""}
      </Label>
      <Input
        id={`docusign-${name}`}
        value={form[name]}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
        placeholder="00000000-0000-0000-0000-000000000000"
        autoComplete={NO_AUTOFILL}
        aria-invalid={error?.field === name}
        className={`h-9 font-mono text-sm ${error?.field === name ? "border-destructive" : ""}`}
      />
      <p className={`mt-1 text-xs ${error?.field === name ? "text-destructive" : "text-muted-foreground"}`}>{error?.field === name ? error.text : t(`where.${name}` as never)}</p>
    </div>
  )

  return (
    <div data-testid="esign-docusign-row" className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <p className="text-sm font-medium">DocuSign</p>
          <p className="text-xs text-muted-foreground">
            {connection?.state === "connected"
              ? t("connectedHint", { account: connection.accountName || "DocuSign" })
              : connection?.state === "consent"
                ? t("consentHint")
                : t("offHint")}
          </p>
          {connection?.environment === "demo" && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{t("demoNote")}</p>}
        </div>
        {loaded && (
          <div className="flex flex-wrap items-center gap-2">
            {connection?.state === "connected" && (
              <span className="flex items-center gap-1 text-xs font-medium text-green-600">
                <span className="inline-block h-2 w-2 rounded-full bg-green-500" />
                {t("connected")}
              </span>
            )}
            {connection?.state === "consent" && connection.consentUrl && (
              <>
                <Button size="sm" onClick={() => window.open(connection.consentUrl, "_blank", "noopener")}>
                  <ExternalLink className="mr-1 h-3.5 w-3.5" />
                  {t("giveConsent")}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => send({ provider: "docusign", recheck: true })}>
                  {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                  {t("check")}
                </Button>
              </>
            )}
            {!open && (
              <Button size="sm" variant={connection ? "ghost" : "outline"} onClick={() => { setError(null); setOpen(true) }}>
                {connection ? t("change") : t("connect")}
              </Button>
            )}
            {connection && !open && (
              <Button size="sm" variant="ghost" className="text-red-600" onClick={() => setRemoving(true)}>
                {t("disconnect")}
              </Button>
            )}
          </div>
        )}
      </div>
      {error && !error.field && <p className="mt-2 text-sm text-destructive" data-testid="docusign-error">{error.text}</p>}

      {open && (
        <form
          className="mt-3 space-y-3 border-t pt-3"
          data-testid="docusign-form"
          onSubmit={(e) => {
            e.preventDefault()
            void send({ provider: "docusign", creds: form })
          }}
        >
          <p className="text-sm text-muted-foreground">{t("intro")}</p>
          <div>
            <p className="text-xs font-medium">{t("redirectLabel")}</p>
            <code className="mt-1 block break-all rounded bg-muted px-2 py-1 text-xs">{redirectUri}</code>
            <p className="mt-1 text-xs text-muted-foreground">{t("redirectWhere")}</p>
          </div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("environment")}>
            {(["production", "demo"] as const).map((value) => (
              <Button key={value} type="button" size="sm" role="radio" aria-checked={form.environment === value} variant={form.environment === value ? "default" : "outline"} onClick={() => setForm({ ...form, environment: value })}>
                {t(`env.${value}` as never)}
              </Button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {field("integrationKey")}
            {field("userId")}
          </div>
          <div>
            <Label htmlFor="docusign-privateKey" className="text-xs">{t("label.privateKey")}</Label>
            <Textarea
              id="docusign-privateKey"
              value={form.privateKey}
              onChange={(e) => setForm({ ...form, privateKey: e.target.value })}
              placeholder="-----BEGIN RSA PRIVATE KEY-----"
              rows={5}
              spellCheck={false}
              autoComplete={NO_AUTOFILL}
              className={`font-mono text-xs ${error?.field === "privateKey" ? "border-destructive" : ""}`}
            />
            <p className={`mt-1 text-xs ${error?.field === "privateKey" ? "text-destructive" : "text-muted-foreground"}`}>{error?.field === "privateKey" ? error.text : t("where.privateKey")}</p>
          </div>
          {field("accountId", true)}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => { setOpen(false); setForm(EMPTY); setError(null) }}>
              {t("cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
              {t("connect")}
            </Button>
          </div>
        </form>
      )}
      <ConfirmDialog open={removing} onOpenChange={setRemoving} title={t("disconnectTitle")} description={t("disconnectText")} confirmLabel={t("disconnect")} onConfirm={remove} />
    </div>
  )
}
