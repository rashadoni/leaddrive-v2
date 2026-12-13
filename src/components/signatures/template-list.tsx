"use client"

/** «Şablonlar»: PDFs with their places, one press from a new document. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { FileStack, Loader2, Send, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"

interface Template { id: string; title: string; pages: number; places: number; each: boolean; signers: string[]; mayDelete: boolean }

export function TemplateList() {
  const t = useTranslations("signatures")
  const router = useRouter()
  const [rows, setRows] = useState<Template[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Template | null>(null)
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/signatures/templates")
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.data) return setFailed(true)
      setFailed(false)
      setRows(body.data.templates)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const use = async (template: Template) => {
    if (busy) return
    setBusy(template.id)
    try {
      const res = await fetch(`/api/v1/signatures/templates/${template.id}/use`, { method: "POST" })
      const body = await res.json().catch(() => null)
      if (res.ok && body?.data?.id) return router.push(`/signatures/${body.data.id}`)
      toast.error(t("templateUseFailed"))
    } catch {
      toast.error(t("templateUseFailed"))
    }
    setBusy(null)
  }
  const who = (template: Template) => {
    if (template.each) return t("templateEach", { count: template.signers.length })
    return template.signers.map((name) => name || t("otherSide")).join(", ")
  }

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader title={t("templates")} description={<p className="text-sm text-muted-foreground"><Link href="/signatures" className="text-primary hover:underline">{t("title")}</Link> / {t("templatesText")}</p>} />
      {failed ? (
        <div className="space-y-3 rounded-xl border bg-card p-10 text-center"><p className="text-sm text-muted-foreground">{t("loadFailed")}</p><Button type="button" variant="outline" size="sm" onClick={() => void load()}>{t("retry")}</Button></div>
      ) : !rows ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
      ) : rows.length === 0 ? (
        <div className="rounded-xl border bg-card px-6 py-12 text-center" data-testid="templates-empty"><FileStack className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden /><p className="mt-3 font-semibold">{t("templatesEmpty")}</p><p className="mx-auto mt-1 max-w-xl text-sm text-muted-foreground">{t("templatesEmptyText")}</p></div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((template) => (
            <li key={template.id} className="flex flex-col rounded-xl border bg-card p-5" data-testid={`template-${template.id}`}>
              <div className="flex items-start gap-3">
                <FileStack className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1"><h2 className="break-words font-semibold">{template.title}</h2><p className="mt-0.5 text-xs text-muted-foreground">{t("pagesCount", { count: template.pages })} · {t("placesCount", { count: template.places })}</p></div>
                {template.mayDelete && <Hint text={t("templateDelete")}><Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={t("templateDelete")} onClick={() => setDeleting(template)}><Trash2 /></Button></Hint>}
              </div>
              <p className="mb-4 mt-3 break-words text-sm">{who(template)}</p>
              <Button type="button" variant="outline" className="mt-auto w-full" disabled={busy !== null} onClick={() => void use(template)} data-testid={`template-use-${template.id}`}>{busy === template.id ? <Loader2 className="animate-spin" /> : <Send />} {t("templateUse")}</Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        title={t("templateDeleteTitle", { name: deleting?.title ?? "" })}
        description={t("templateDeleteText")}
        confirmLabel={t("templateDelete")}
        onConfirm={async () => {
          const res = await fetch(`/api/v1/signatures/templates/${deleting!.id}`, { method: "DELETE" })
          if (!res.ok) throw new Error(t("deleteFailed"))
          setDeleting(null)
          await load()
        }}
      />
    </div>
  )
}
