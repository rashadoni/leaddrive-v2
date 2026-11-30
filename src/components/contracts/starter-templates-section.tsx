"use client"

/**
 * «Hazır şablonlar» on the templates page (owner 2026-11-30): the ready-made
 * contract templates every organization has (src/lib/clm/starter-templates.ts).
 * The wizard uses them as they are; here a person takes a copy into the
 * organization's own library to change its wording — the copy is an ordinary
 * template from then on.
 */
import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { CopyPlus, FileText, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"

interface StarterCard {
  key: string
  name: string
  description: string
  clauseCount: number
}

export function StarterTemplatesSection({ onCopied }: { onCopied: () => void }) {
  const t = useTranslations("contractTemplates")
  const locale = useLocale()
  const lang = locale === "ru" || locale === "en" ? locale : "az"
  const [starters, setStarters] = useState<StarterCard[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/v1/contract-templates/starters?lang=${lang}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled && Array.isArray(json?.data?.starters)) setStarters(json.data.starters as StarterCard[])
      })
      // The section is an offer: when it cannot load, the page is the library as it was.
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [lang])

  const copy = async (key: string) => {
    setBusy(key)
    try {
      const res = await fetch("/api/v1/contract-templates/starters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        toast.error(t("starterCopyError"))
        return
      }
      toast.success(t("starterCopied"))
      onCopied()
    } catch {
      toast.error(t("starterCopyError"))
    } finally {
      setBusy(null)
    }
  }

  if (starters.length === 0) return null

  return (
    <section className="mt-8 space-y-3" data-testid="starter-templates">
      <div>
        <h2 className="text-base font-semibold">{t("startersTitle")}</h2>
        <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{t("startersHint")}</p>
      </div>
      <div className="space-y-2">
        {starters.map((starter) => (
          <div
            key={starter.key}
            className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            data-testid={`starter-template-${starter.key}`}
          >
            <div className="flex min-w-0 items-start gap-3">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-sm font-medium">{starter.name}</p>
                <p className="text-xs text-muted-foreground">{starter.description}</p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-3">
              <span className="text-xs text-muted-foreground">
                {starter.clauseCount} {t("clausesCount")}
              </span>
              <Button variant="outline" size="sm" onClick={() => copy(starter.key)} disabled={busy !== null} data-testid={`starter-copy-${starter.key}`}>
                {busy === starter.key ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <CopyPlus className="mr-1.5 h-3.5 w-3.5" />}
                {t("starterCopy")}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
