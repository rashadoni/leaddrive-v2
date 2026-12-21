"use client"

/**
 * «Сообщать клиенту в WhatsApp» in the loyalty builder (owner 2026-12-04,
 * mockup «клиент видит баллы» — «Да, делай»). One switch and what it needs:
 * the number the messages go from, the three texts' status at Meta, what went
 * out in 30 days, the price, a test to oneself and what a member receives.
 *
 * The server decides everything (`/api/v1/loyalty-whatsapp`); this card only
 * shows its answer. Turning it on sends nothing to anybody.
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { MotionCard } from "@/components/ui/motion"
import { Button } from "@/components/ui/button"

type Lang = "az" | "ru" | "en"
type TemplateKind = "earned" | "spent" | "card"

interface Preview {
  earned: string
  spent: string
  button: string
  footer: string
}

export interface LoyaltyWhatsAppState {
  enabled: boolean
  channelConfigId: string | null
  language: Lang
  numbers: Array<{ id: string; name: string }>
  templates: Array<{ kind: TemplateKind; status: string; category: string | null }>
  stats: { sent: number; delivered: number; stopped: number }
  testPhone: string | null
  previews: Record<Lang, Preview>
}

const TEMPLATE_WORDS: Record<TemplateKind, { name: string; when: string }> = {
  earned: { name: "tplEarned", when: "tplEarnedWhen" },
  spent: { name: "tplSpent", when: "tplSpentWhen" },
  card: { name: "tplCard", when: "tplCardWhen" },
}

const LANG_WORD: Record<Lang, string> = { az: "langAz", ru: "langRu", en: "langEn" }

/** Meta's status in our words, and how loud to say it. */
export function templateStatusView(status: string): { key: string; tone: "ok" | "wait" | "bad" | "none" } {
  switch (status) {
    case "APPROVED":
      return { key: "statusApproved", tone: "ok" }
    case "PENDING":
    case "IN_APPEAL":
      return { key: "statusPending", tone: "wait" }
    case "REJECTED":
    case "DISABLED":
      return { key: "statusRejected", tone: "bad" }
    case "PAUSED":
      return { key: "statusPaused", tone: "bad" }
    default:
      return { key: "statusMissing", tone: "none" }
  }
}

const TONE_CLASS: Record<"ok" | "wait" | "bad" | "none", string> = {
  ok: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
  wait: "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300",
  bad: "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300",
  none: "bg-muted text-muted-foreground",
}

const TEST_ERROR: Record<string, string> = {
  NO_PHONE: "testNoPhone",
  TEMPLATE_PENDING: "testPending",
  NO_NUMBER: "testNoNumber",
}

export function LoyaltyWhatsAppCard() {
  const t = useTranslations("slice2.loyaltyWhatsApp")
  const [state, setState] = useState<LoyaltyWhatsAppState | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testNote, setTestNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [previewLang, setPreviewLang] = useState<Lang | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/loyalty-whatsapp", { cache: "no-store" })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) throw new Error(String(res.status))
      setState(json.data as LoyaltyWhatsAppState)
      setLoadFailed(false)
    } catch {
      setLoadFailed(true)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const save = useCallback(
    async (body: { enabled?: boolean; channelConfigId?: string | null }) => {
      setSaving(true)
      setError(null)
      try {
        const res = await fetch("/api/v1/loyalty-whatsapp", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success) {
          setError(json?.code === "NO_NUMBER" ? t("errNoNumber") : t("saveFailed"))
          return
        }
        setState(json.data as LoyaltyWhatsAppState)
        setTestNote(null)
      } catch {
        setError(t("saveFailed"))
      } finally {
        setSaving(false)
      }
    },
    [t],
  )

  const sendTest = useCallback(async () => {
    if (!state) return
    setTesting(true)
    setTestNote(null)
    try {
      const res = await fetch("/api/v1/loyalty-whatsapp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelConfigId: state.channelConfigId }),
      })
      const json = await res.json().catch(() => null)
      if (res.ok && json?.success) {
        setTestNote({ ok: true, text: t("testSent", { phone: String(json.data?.phone ?? "") }) })
      } else {
        setTestNote({ ok: false, text: t(TEST_ERROR[String(json?.code)] ?? "testFailed") })
      }
    } catch {
      setTestNote({ ok: false, text: t("testFailed") })
    } finally {
      setTesting(false)
    }
  }, [state, t])

  const noNumber = !!state && state.numbers.length === 0
  const on = !!state?.enabled && !noNumber
  const lang: Lang = previewLang ?? state?.language ?? "az"
  const preview = state?.previews[lang]
  const previewLangs: Lang[] = state?.language === "en" ? ["az", "ru", "en"] : ["az", "ru"]

  const toggle = () => {
    if (!state || saving || noNumber) return
    if (on) {
      void save({ enabled: false })
      return
    }
    void save({ enabled: true, channelConfigId: state.channelConfigId ?? state.numbers[0]?.id ?? null })
  }

  return (
    <MotionCard
      className="rounded-xl border-2 border-orange-200 bg-card p-4 dark:border-orange-900/60"
      data-testid="loyalty-whatsapp-card"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold">{t("title")}</h2>
            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-700 dark:bg-orange-950/40 dark:text-orange-300">
              {t("badgeNew")}
            </span>
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("hint")}</p>
        </div>
        <button
          data-crm-color-role="toggle"
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={t("title")}
          aria-disabled={!state || noNumber || saving}
          onClick={toggle}
          className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition ${
            on ? "bg-primary" : "bg-muted-foreground/30"
          } ${!state || noNumber ? "cursor-not-allowed opacity-50" : ""}`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[22px]" : "left-0.5"}`}
          />
        </button>
      </div>

      {!state && !loadFailed && (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        </div>
      )}
      {loadFailed && !state && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-red-700 dark:text-red-300">
          {t("loadFailed")}
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {t("retry")}
          </Button>
        </div>
      )}
      {error && <p className="mt-3 text-xs text-red-700 dark:text-red-300" role="alert">{error}</p>}

      {noNumber && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <span className="min-w-0 flex-1">{t("noNumber")}</span>
          <Button asChild size="sm">
            <Link href="/settings/channels">{t("connectNumber")}</Link>
          </Button>
        </div>
      )}

      {state && !noNumber && !on && (
        <p className="mt-3 rounded-lg bg-muted px-3 py-2 text-xs leading-5 text-muted-foreground" data-testid="loyalty-whatsapp-off">
          {t("off")}
        </p>
      )}

      {state && on && (
        <div className="mt-4 flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["statSent", state.stats.sent],
                ["statDelivered", state.stats.delivered],
                ["statStopped", state.stats.stopped],
              ] as const
            ).map(([key, value]) => (
              <div key={key} className="rounded-lg bg-muted px-3 py-2">
                <div className="text-xs text-muted-foreground">{t(key)}</div>
                <div className="text-lg font-bold tabular-nums">{value}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="loyalty-whatsapp-number" className="text-xs font-semibold">
              {t("numberLabel")}
            </label>
            <select
              id="loyalty-whatsapp-number"
              value={state.channelConfigId ?? ""}
              disabled={saving}
              onChange={(event) => {
                if (event.target.value) void save({ channelConfigId: event.target.value })
              }}
              className="h-9 w-full rounded-md border border-input bg-card px-3 text-sm"
            >
              {!state.channelConfigId && <option value="">{t("numberChoose")}</option>}
              {state.numbers.map((number) => (
                <option key={number.id} value={number.id}>
                  {number.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">{t("numberHint")}</p>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="text-xs font-semibold">{t("messagesLabel")}</div>
            <div className="divide-y rounded-lg border">
              {(["earned", "spent", "card"] as const).map((kind) => {
                const template = state.templates.find((row) => row.kind === kind)
                const view = templateStatusView(template?.status ?? "MISSING")
                const marketing = template?.category === "MARKETING"
                return (
                  <div key={kind} className="flex flex-wrap items-center gap-3 px-3 py-2" data-testid={`loyalty-template-${kind}`}>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{t(TEMPLATE_WORDS[kind].name)}</div>
                      <div className="text-xs text-muted-foreground">{t(TEMPLATE_WORDS[kind].when)}</div>
                      {marketing && <div className="mt-0.5 text-xs text-amber-800 dark:text-amber-300">{t("marketingCategory")}</div>}
                    </div>
                    <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE_CLASS[view.tone]}`}>
                      {t(view.key)}
                    </span>
                  </div>
                )
              })}
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {t("templatesHint", { language: t(LANG_WORD[state.language] ?? "langAz") })}
            </p>
            {state.templates.some((row) => templateStatusView(row.status).tone === "bad") && (
              <p className="text-xs text-red-700 dark:text-red-300">{t("rejectedHint")}</p>
            )}
          </div>

          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs leading-5">
            <span className="font-semibold">{t("priceTitle")}</span> {t("price")}
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="outline" onClick={() => void sendTest()} disabled={testing}>
              {testing && <Loader2 className="animate-spin" />}
              {t("sendTest")}
            </Button>
            {testNote && (
              <span
                className={`text-xs font-medium ${testNote.ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}
                role="status"
              >
                {testNote.text}
              </span>
            )}
          </div>
        </div>
      )}

      {state && !noNumber && preview && (
        <div className="mt-4 flex flex-col gap-2" data-testid="loyalty-whatsapp-preview">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-muted-foreground">{t("previewTitle")}</div>
            <div className="flex gap-1" role="group" aria-label={t("previewTitle")}>
              {previewLangs.map((code) => (
                <Button
                  key={code}
                  size="sm"
                  variant={code === lang ? "selected" : "outline"}
                  aria-pressed={code === lang}
                  onClick={() => setPreviewLang(code)}
                >
                  {code.toUpperCase()}
                </Button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2 rounded-xl bg-stone-100 p-3 dark:bg-stone-900">
            {(["earned", "spent"] as const).map((kind) => (
              <div key={kind} className="max-w-[320px] overflow-hidden rounded-lg rounded-tl-none bg-card shadow-sm">
                <div className="px-3 pb-1.5 pt-2 text-sm leading-5">{preview[kind]}</div>
                <div className="px-3 pb-2 text-xs text-muted-foreground">{preview.footer}</div>
                <div className="border-t py-2 text-center text-sm font-semibold text-sky-700 dark:text-sky-300">{preview.button}</div>
              </div>
            ))}
          </div>
          <p className="text-xs leading-5 text-muted-foreground">{t("previewNote")}</p>
        </div>
      )}
    </MotionCard>
  )
}
