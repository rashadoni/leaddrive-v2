"use client"

/**
 * Sending an approved WhatsApp template from the inbox.
 *
 * Meta lets a business answer freely for 24 hours after the customer's last message; after that only
 * an approved template goes through. Until now the inbox could only report the refusal — the
 * operator had no way to send one and the customer went unanswered (Nərmin, Zeytun Pharmastore).
 *
 * The dialog shows the templates of THIS conversation's number, the sentence each one makes once
 * its placeholders are filled, and says plainly that the customer's answer is what reopens the free
 * window. The preview is built by the same reader that stores the sent message, so what the
 * operator approves is what the thread will show.
 */

import { useEffect, useMemo, useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Plus, Send } from "lucide-react"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { WhatsAppTemplateCreateDialog } from "@/components/channels/whatsapp-template-create-dialog"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  missingTemplateValues,
  renderTemplateMessage,
  templateValueCount,
  type TemplateShape,
} from "@/lib/whatsapp-template-text"

export interface InboxTemplate extends TemplateShape {
  valueCount: number
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The stored conversation: whose templates these are and where the reply goes. */
  conversationId: string
  /** The recipient the composer would use. */
  to: string
  headers: Record<string, string>
  /** Reload the thread once the template is with the customer. */
  onSent: () => void
}

type Loaded = {
  templates: InboxTemplate[]
  windowOpen: boolean | null
  hoursSince: number | null
  /** The number these templates belong to — a new one is written for it, not for the company. */
  channelConfigId: string | null
  /** Whether this person may submit a template to Meta (the channel-settings permission). */
  mayCreate: boolean
}

export function WhatsAppTemplateDialog({ open, onOpenChange, conversationId, to, headers, onSent }: Props) {
  const t = useTranslations("inboxV2")
  const tc = useTranslations("common")
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState(false)
  const [pickedName, setPickedName] = useState<string | null>(null)
  const [values, setValues] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    setError(null)
    fetch(`/api/v1/inbox/conversations/${conversationId}/whatsapp-templates`, { headers })
      .then((res) => res.json())
      .then((json) => {
        if (!alive) return
        const data = json?.data as Loaded | undefined
        setLoaded(data ?? { templates: [], windowOpen: null, hoursSince: null, channelConfigId: null, mayCreate: false })
      })
      .catch(() => { if (alive) setError(t("templatesLoadFailed")) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversationId])

  useEffect(() => {
    if (!open) { setPickedName(null); setValues([]); setError(null); setCreating(false) }
  }, [open])

  // A template just written: Meta holds it as PENDING, and the list says so beside the number.
  useEffect(() => {
    if (!open || reload === 0) return
    fetch(`/api/v1/inbox/conversations/${conversationId}/whatsapp-templates`, { headers })
      .then((res) => res.json())
      .then((json) => setLoaded((json?.data as Loaded | undefined) ?? null))
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload])

  const picked = useMemo(
    () => loaded?.templates.find((template) => template.name === pickedName) ?? null,
    [loaded, pickedName],
  )
  const missing = picked ? missingTemplateValues(picked, values) : []
  const preview = picked ? renderTemplateMessage(picked, values) : ""

  async function send() {
    if (!picked || missing.length || sending) return
    setSending(true)
    setError(null)
    try {
      const res = await fetch("/api/v1/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          to,
          body: "",
          channel: "whatsapp",
          conversationId,
          template: {
            name: picked.name,
            language: picked.language,
            values: values.slice(0, templateValueCount(picked)),
          },
        }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) {
        setError(typeof json?.error === "string" ? json.error : t("templateSendFailed"))
        return
      }
      onOpenChange(false)
      onSent()
    } catch {
      setError(t("templateSendFailed"))
    } finally {
      setSending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} widthClassName="max-w-[44rem]">
      <DialogHeader>
        <DialogTitle>{t("templateDialogTitle")}</DialogTitle>
      </DialogHeader>
      <DialogContent>
        {/* Why the operator is here at all, in words: free text is refused, a template is not. */}
        <p className="text-xs text-muted-foreground" data-testid="inbox-template-window-note">
          {loaded?.windowOpen === false
            ? t("templateWindowClosed", { hours: loaded.hoursSince ?? 24 })
            : t("templateWindowOpen")}
        </p>
        {loading && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> {tc("loading")}
          </div>
        )}
        {!loading && loaded && loaded.templates.length === 0 && (
          <div className="space-y-2 py-6" data-testid="inbox-template-none">
            <p className="text-sm text-muted-foreground">
              {loaded.mayCreate ? t("templateCreateFromInbox") : t("templatesNone")}
            </p>
            {loaded.mayCreate && loaded.channelConfigId && (
              <Button type="button" data-testid="inbox-template-create-open" onClick={() => setCreating(true)}>
                <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                {t("templateCreateNew")}
              </Button>
            )}
          </div>
        )}
        {!loading && loaded && loaded.templates.length > 0 && (
          <div className="space-y-3">
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {loaded.templates.map((template) => (
                <button
                  key={`${template.name}:${template.language}`}
                  type="button"
                  data-testid="inbox-template-option"
                  data-template-name={template.name}
                  aria-pressed={template.name === pickedName}
                  onClick={() => { setPickedName(template.name); setValues([]) }}
                  className={cn(
                    "w-full rounded-lg border px-3 py-2 text-left transition-colors",
                    template.name === pickedName ? "border-primary bg-primary/5" : "border-border/60 hover:bg-muted",
                  )}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                    {template.name}
                    <span className="rounded-full bg-muted px-1.5 py-px text-[10px] font-medium uppercase text-muted-foreground">
                      {template.language}
                    </span>
                    {template.category && (
                      <span className="rounded-full bg-muted px-1.5 py-px text-[10px] font-medium text-muted-foreground">
                        {template.category}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-[11px] text-muted-foreground">
                    {template.bodyText || ""}
                  </div>
                </button>
              ))}
            </div>
            {picked && templateValueCount(picked) > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-foreground">{t("templateValues")}</div>
                {Array.from({ length: templateValueCount(picked) }, (_, index) => (
                  <input
                    key={index}
                    data-testid="inbox-template-value"
                    data-index={index}
                    className="w-full rounded-md border border-border/60 bg-background px-2.5 py-1.5 text-sm"
                    placeholder={t("templateValuePlaceholder", { number: index + 1 })}
                    value={values[index] ?? ""}
                    onChange={(event) => {
                      const next = [...values]
                      next[index] = event.target.value
                      setValues(next)
                    }}
                  />
                ))}
              </div>
            )}
            {picked && (
              <div className="rounded-lg border border-border/60 bg-muted/40 p-3" data-testid="inbox-template-preview">
                <div className="text-[11px] font-semibold text-foreground">{t("templatePreview")}</div>
                <div className="mt-1 whitespace-pre-wrap text-sm text-foreground">{preview}</div>
              </div>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="mt-2 rounded-md bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300" data-testid="inbox-template-error">
            {error}
          </p>
        )}
      </DialogContent>
      <DialogFooter>
        {loaded?.mayCreate && loaded.channelConfigId && loaded.templates.length > 0 && (
          <Button
            type="button"
            variant="outline"
            className="mr-auto"
            data-testid="inbox-template-create-open"
            onClick={() => setCreating(true)}
          >
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
            {t("templateCreateNew")}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{tc("cancel")}</Button>
        <Button
          type="button"
          data-testid="inbox-template-send"
          disabled={!picked || missing.length > 0 || sending}
          onClick={() => { void send() }}
        >
          {sending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
          {t("templateSend")}
        </Button>
      </DialogFooter>
      {loaded?.channelConfigId && (
        <WhatsAppTemplateCreateDialog
          open={creating}
          onOpenChange={setCreating}
          channelConfigId={loaded.channelConfigId}
          headers={headers}
          onSubmitted={() => setReload((count) => count + 1)}
        />
      )}
    </Dialog>
  )
}
