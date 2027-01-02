"use client"

/**
 * «Настройки → Ключи ИИ» (owner, 2027-01-02, by the approved mockup docs/mockups/ai-keys): what each service does, in
 * the words of the work, and whose account it runs on. A call to the order line is shown by its three steps, with
 * the key under the steps it pays for; everything else is a card, and a part of the CRM lights up its keys.
 *
 * No amount is shown here or sent to this page: LeadDrive sets its own price for each client. The page itself is
 * opened per client, in the tenant's card (`AI_OWN_KEYS_FEATURE`); a key entered before keeps working when it is closed.
 */
import { useEffect, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Cloud, Ear, FileSearch, Image as ImageIcon, MessageCircle, MessagesSquare, Mic, Search, Volume2, type LucideIcon } from "lucide-react"

import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AI_USES, PROVIDER_KEY_SOURCE, PROVIDER_USES, type AiUseId, type SELF_KEY_PROVIDERS } from "@/lib/ai/gateway/features"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

type Provider = (typeof SELF_KEY_PROVIDERS)[number]
type KeyRow = { provider: string; keyHint: string; lastCheckedAt: string | null }
type KeysState = { platformAllowed: boolean; keys: KeyRow[]; providers: { provider: Provider; uses: AiUseId[] }[] }
type T = ReturnType<typeof useTranslations>

const NAME: Record<Provider, string> = {
  anthropic: "Claude", gemini: "Gemini", openai: "OpenAI", voyage: "Voyage", google_vision: "Google Vision", google_speech: "Google Cloud", openrouter: "OpenRouter",
}
const CARDS: { id: Provider; icon: LucideIcon }[] = [
  { id: "anthropic", icon: MessagesSquare }, { id: "gemini", icon: Mic }, { id: "openai", icon: ImageIcon }, { id: "voyage", icon: Search }, { id: "google_vision", icon: FileSearch },
]
/** The steps of a call and who does them; names of models are names, what each does is in the messages. */
const STEPS: { id: "hears" | "answers" | "speaks"; icon: LucideIcon; who: [string, string][] }[] = [
  { id: "hears", icon: Ear, who: [["Fish", "fish"], ["Microsoft", "microsoft"], ["OpenAI Astra", "astra"]] },
  { id: "answers", icon: MessageCircle, who: [["OpenAI Terra", "terra"]] },
  { id: "speaks", icon: Volume2, who: [["Google Sulafat", "sulafat"]] },
]

function Plate({ icon: Icon }: { icon: LucideIcon }) {
  return <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-orange-50 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300"><Icon className="h-6 w-6" aria-hidden="true" /></span>
}

function menuLabel(tNav: T, id: AiUseId) {
  const label = AI_USES[id].label
  return "nav" in label ? tNav(label.nav) : tNav(`groups.${label.group}`)
}

export function AiKeysBoard() {
  const t = useTranslations("aiKeys")
  const tNav = useTranslations("nav")
  const locale = useLocale()
  const [keys, setKeys] = useState<KeysState | null>(null)
  const [state, setState] = useState<"loading" | "ready" | "closed" | "error">("loading")
  const [part, setPart] = useState<AiUseId | null>(null)
  const [editing, setEditing] = useState<Provider | null>(null)
  const [removing, setRemoving] = useState<Provider | null>(null)

  useEffect(() => {
    const ac = new AbortController()
    fetch("/api/v1/settings/ai-keys", { signal: ac.signal })
      .then(async (res) => {
        if (res.status === 403) return setState("closed")
        if (!res.ok) return setState("error")
        setKeys((await res.json()).data)
        setState("ready")
      })
      .catch(() => { if (!ac.signal.aborted) setState("error") })
    return () => ac.abort()
  }, [])

  async function remove() {
    if (!removing) return
    const res = await fetch(`/api/v1/settings/ai-keys?provider=${removing}`, { method: "DELETE" })
    if (!res.ok) throw new Error(t("saveFailed"))
    setKeys((await res.json()).data)
  }

  const head = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(keys?.platformAllowed === false ? "leadOwnOnly" : "lead")}</p>
      </div>
      <HelpButton slug="ai-own-key" variant="label" />
    </div>
  )
  if (state !== "ready" || !keys) {
    return <div className="space-y-6">{head}{state === "loading"
      ? <div className="h-64 animate-pulse rounded-2xl bg-muted" />
      : <p role="status" className="rounded-2xl border bg-card p-6 text-sm">{t(state === "closed" ? "closed" : "loadFailed")}</p>}</div>
  }

  const own = (id: Provider) => keys.keys.find((k) => k.provider === id) ?? null
  const usesOf = (id: Provider) => keys.providers.find((p) => p.provider === id)?.uses ?? []
  const line = usesOf("openrouter").length > 0
  // First what this company uses; what none of its modules calls stands last.
  const cards = [...CARDS].sort((a, b) => Number(!usesOf(a.id).length) - Number(!usesOf(b.id).length))
  const parts = [...new Set(CARDS.flatMap(({ id }) => usesOf(id)))]
  const date = (iso: string) => new Date(iso).toLocaleDateString(locale === "en" ? "en-GB" : "ru-RU")

  const whose = (id: Provider) => {
    const key = own(id)
    const [tone, word] = key ? ["bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300", "yours"]
      : keys.platformAllowed ? ["bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200", "leaddrive"] : ["bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-300", "none"]
    return (
      <span className="min-w-0 text-sm">
        <span data-whose={word} className={`inline-flex items-center gap-2 rounded-full px-3 py-1 font-semibold ${tone}`}><i className="h-2 w-2 rounded-full bg-current" />{t(`whose.${word}`)}</span>
        {key && <span className="mt-1 block break-words text-xs text-muted-foreground">{t("hint", { hint: key.keyHint })}{key.lastCheckedAt ? ` · ${t("checked", { date: date(key.lastCheckedAt) })}` : ""}</span>}
      </span>
    )
  }
  const actions = (id: Provider) => (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" className="min-h-11" onClick={() => setEditing(id)} aria-label={`${t(own(id) ? "change" : "put")}: ${NAME[id]}`}>{t(own(id) ? "change" : "put")}</Button>
      {own(id) && <Button type="button" variant="ghost" className="min-h-11 text-muted-foreground" onClick={() => setRemoving(id)} aria-label={`${t("back")}: ${NAME[id]}`}>{t("back")}</Button>}
    </div>
  )
  const pay = (id: Provider, place: string): ReactNode => (
    <div data-testid={`ai-key-${id}`} className={`flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border border-t-0 bg-card p-4 ${place}`}>
      <p className="text-sm text-muted-foreground"><b className="block text-base text-foreground">{NAME[id]}</b>{t(`covers.${id}`)}</p>
      {whose(id)}
      {actions(id)}
    </div>
  )
  const step = ({ id, icon, who }: (typeof STEPS)[number], place: string, arrow: boolean) => (
    <div className={`relative border border-b-0 bg-card p-4 @4xl:row-start-1 ${place}`}>
      <div className="mb-3 flex items-center gap-3"><Plate icon={icon} /><div className="min-w-0"><h3 className="text-base font-semibold">{t(`steps.${id}.title`)}</h3><p className="text-sm leading-5 text-muted-foreground">{t(`steps.${id}.what`)}</p></div></div>
      <ul className={`grid gap-2 ${who.length > 1 ? "@xl:grid-cols-3" : ""}`}>
        {who.map(([name, what]) => <li key={name} className="rounded-xl bg-muted/60 px-3 py-2 text-sm text-muted-foreground"><b className="block text-foreground">{name}</b>{t(`who.${what}`)}</li>)}
      </ul>
      {arrow && <i aria-hidden="true" className="absolute -right-[1.6rem] top-9 hidden h-3.5 w-3.5 rotate-45 border-r-[3px] border-t-[3px] border-orange-600 @4xl:block" />}
      <div className="absolute inset-x-4 bottom-0 border-b border-dashed" />
    </div>
  )

  return (
    <div className="@container space-y-8">
      {head}
      {line && (
        <section aria-labelledby="ai-keys-call">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4"><h2 id="ai-keys-call" className="text-lg font-semibold">{t("call")}</h2><p className="text-sm text-muted-foreground">{t("callHint")}</p></div>
          <div className="grid @4xl:grid-cols-[2fr_1fr_1fr] @4xl:gap-x-9">
            {step(STEPS[0], "rounded-t-2xl", true)}
            {step(STEPS[1], "@4xl:rounded-t-2xl", true)}
            {pay("openrouter", "@4xl:col-span-2 @4xl:row-start-2")}
            {step(STEPS[2], "mt-4 rounded-t-2xl @4xl:col-start-3 @4xl:mt-0", false)}
            {pay("google_speech", "@4xl:col-start-3 @4xl:row-start-2")}
          </div>
        </section>
      )}
      <section aria-labelledby="ai-keys-rest">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4"><h2 id="ai-keys-rest" className="text-lg font-semibold">{t(line ? "rest" : "all")}</h2><p className="text-sm text-muted-foreground">{t("restHint")}</p></div>
        {parts.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-2">
            {[null, ...parts].map((id) => (
              <button key={id ?? "all"} type="button" data-crm-filter="" data-state={part === id ? "active" : "inactive"} aria-pressed={part === id} onClick={() => setPart(id)}
                className="min-h-11 rounded-full px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{id ? menuLabel(tNav, id) : t("allParts")}</button>
            ))}
          </div>
        )}
        <div className="grid gap-4 @2xl:grid-cols-2 @4xl:grid-cols-6">
          {cards.map(({ id, icon }, i) => {
            const uses = usesOf(id), hit = part ? uses.includes(part) : null
            return (
              <article key={id} data-testid={`ai-key-${id}`} data-lit={hit ?? undefined}
                className={`flex flex-col gap-3 rounded-2xl border bg-card p-4 transition-opacity motion-reduce:transition-none ${i < 3 ? "@4xl:col-span-2" : "@4xl:col-span-3"} ${i === 4 ? "@2xl:col-span-2" : ""} ${hit ? "border-orange-600 ring-2 ring-orange-600" : hit === false ? "opacity-40" : ""}`}>
                <div className="flex items-center gap-3"><Plate icon={icon} /><h3 className="text-base font-semibold">{NAME[id]}</h3></div>
                <p className="text-sm leading-6">{t(`what.${id}`)}</p>
                {uses.length ? (
                  <ul className="flex flex-wrap gap-1.5">{uses.map((use) => <li key={use} className="rounded-lg bg-muted px-2 py-1 text-xs">{menuLabel(tNav, use)}</li>)}</ul>
                ) : <p className="text-xs text-muted-foreground">{t("notUsed", { modules: PROVIDER_USES[id].map((use) => menuLabel(tNav, use)).join(", ") })}</p>}
                {(uses.length > 0 || own(id)) && <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t pt-3">{whose(id)}{actions(id)}</div>}
              </article>
            )
          })}
        </div>
      </section>
      <p className="text-xs text-muted-foreground">{t("foot")}</p>
      {editing && <KeyDialog key={editing} provider={editing} t={t} onClose={() => setEditing(null)} onSaved={(next) => { setKeys(next); setEditing(null) }} />}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => { if (!open) setRemoving(null) }}
        onConfirm={remove}
        title={t("removeTitle", { provider: removing ? NAME[removing] : "" })}
        description={t(keys.platformAllowed ? "removeBack" : "removeOff", { provider: removing ? NAME[removing] : "" })}
        confirmLabel={t("back")}
      />
    </div>
  )
}

const REFUSED: Record<string, string> = { KEY_REFUSED: "refused", KEY_MALFORMED: "malformed", PROVIDER_UNREACHABLE: "unreachable" }

function KeyDialog({ provider, t, onClose, onSaved }: { provider: Provider; t: T; onClose: () => void; onSaved: (next: KeysState) => void }) {
  const [value, setValue] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  // A service account is a file's text: a one-line field would drop its line breaks, and the key with them.
  const file = provider === "google_speech"
  const source = PROVIDER_KEY_SOURCE[provider]

  async function save() {
    setSaving(true)
    setError("")
    try {
      const res = await fetch("/api/v1/settings/ai-keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider, key: value }) })
      const json = await res.json().catch(() => ({}))
      if (res.ok) return onSaved(json.data)
      setError(t(REFUSED[json?.code] ?? "saveFailed", { provider: NAME[provider] }))
    } catch {
      setError(t("saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  const field = { value, autoComplete: NO_AUTOFILL, spellCheck: false, autoFocus: true, "aria-describedby": "ai-key-after", "aria-invalid": !!error, id: "ai-key-value" } as const
  const look = "w-full rounded-xl border border-input bg-background px-3 py-2.5 font-mono text-base sm:text-sm"
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <form onSubmit={(event) => { event.preventDefault(); if (value.trim() && !saving) void save() }}>
        <DialogHeader><DialogTitle>{t("own", { provider: NAME[provider] })}</DialogTitle></DialogHeader>
        <DialogContent className="space-y-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>{t("open")} <a href={source.url} target="_blank" rel="noopener noreferrer" className="font-medium text-foreground underline underline-offset-2">{new URL(source.url).host}</a></li>
            <li>{t(file ? "stepFile" : provider === "google_vision" ? "stepVision" : "stepKey")}</li>
            <li>{t(file ? "pasteFile" : "pasteKey", { prefix: source.prefix })}</li>
          </ol>
          <div>
            <label htmlFor="ai-key-value" className="mb-1.5 block text-sm font-semibold">{t(file ? "fileLabel" : "keyLabel")}</label>
            {file ? <textarea {...field} rows={6} className={look} onChange={(e) => setValue(e.target.value)} />
              : <input {...field} type="text" className={look} onChange={(e) => setValue(e.target.value)} />}
            {error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
          </div>
          <p id="ai-key-after" className="flex gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"><Cloud className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t("after")}</p>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>{t("cancel")}</Button>
          <Button type="submit" disabled={!value.trim() || saving}>{t(saving ? "checking" : "save")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
