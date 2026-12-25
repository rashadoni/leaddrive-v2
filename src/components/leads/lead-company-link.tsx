"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Building2, Link2, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { CompanyPicker, type PickedCompany } from "@/components/companies/company-picker"
import { nameQuoted } from "@/lib/name-in-quotes"

interface LeadCompanyLinkProps {
  leadId: string
  orgId?: string | null
  companyName: string | null
  company: PickedCompany | null
  /** The person may change the lead (and its company field). */
  editable: boolean
  onChanged: () => void
}

/**
 * The lead's company on its page (src/lib/leads/lead-company.ts). A linked card is a link to the
 * company; a name with no card offers to link it — an existing card, or a new one made from the name.
 */
export function LeadCompanyLink({ leadId, orgId, companyName, company, editable, onChanged }: LeadCompanyLinkProps) {
  const t = useTranslations("leadCompany")
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<PickedCompany | null>(null)
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  // The link sits inside the «Lead information» card, whose backdrop blur makes it the box a fixed
  // dialog is placed in: rendered there, the window opened inside the card (fanumsec, 2026-12-07).
  // The dialog goes to <body>.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null)
  useEffect(() => { setPortalTarget(document.body) }, [])

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(orgId ? { "x-organization-id": String(orgId) } : {}),
  }

  const begin = () => {
    setChosen(null)
    setText(companyName ?? "")
    setError("")
    setOpen(true)
  }

  const readError = async (res: Response, fallback: string) => {
    const body = await res.json().catch(() => null)
    if (body?.code === "company_not_found") return t("companyGone")
    if (res.status === 403) return t("forbidden")
    return typeof body?.message === "string" ? body.message : typeof body?.error === "string" ? body.error : fallback
  }

  const link = async (target: PickedCompany | null) => {
    const res = await fetch(`/api/v1/leads/${leadId}`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ companyId: target?.id ?? null }),
    })
    if (!res.ok) throw new Error(await readError(res, t("failed")))
  }

  const save = async () => {
    if (!chosen) return
    setBusy(true)
    setError("")
    try {
      await link(chosen)
      setOpen(false)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failed"))
    } finally {
      setBusy(false)
    }
  }

  const createAndLink = async () => {
    const name = text.trim()
    if (!name) return
    setBusy(true)
    setError("")
    try {
      const res = await fetch("/api/v1/companies", { method: "POST", headers, body: JSON.stringify({ name }) })
      if (!res.ok) throw new Error(await readError(res, t("createFailed")))
      const body = await res.json()
      const created = body?.data as PickedCompany | undefined
      if (!created?.id) throw new Error(t("createFailed"))
      await link({ id: created.id, name: created.name })
      setOpen(false)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : t("createFailed"))
    } finally {
      setBusy(false)
    }
  }

  const unlink = async () => {
    setBusy(true)
    setError("")
    try {
      await link(null)
      onChanged()
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failed"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1" data-testid="lead-company">
        {company ? (
          <Link href={`/companies/${company.id}`} className="font-medium text-primary hover:underline" data-testid="lead-company-link">
            {company.name}
          </Link>
        ) : (
          companyName ? <span className="font-medium">{companyName}</span> : null
        )}
        {editable && !company && (
          <Button type="button" size="sm" variant="outline" className="h-9 gap-1.5 px-3 text-sm" onClick={begin} data-testid="lead-company-begin">
            <Link2 className="h-3.5 w-3.5" /> {t("link")}
          </Button>
        )}
        {editable && company && (
          <>
            <button type="button" className="text-[13px] font-normal text-muted-foreground hover:text-foreground hover:underline" onClick={begin}>
              {t("change")}
            </button>
            <button type="button" className="text-[13px] font-normal text-muted-foreground hover:text-foreground hover:underline" onClick={unlink} disabled={busy} data-testid="lead-company-unlink">
              {t("unlink")}
            </button>
          </>
        )}
        {!open && error && <span className="text-xs text-red-600">{error}</span>}
      </span>

      {portalTarget && createPortal(
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Building2 className="h-5 w-5" /> {t("title")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("explain")}</p>
            <div>
              <Label htmlFor="lead-company-pick">{t("pick")}</Label>
              <CompanyPicker id="lead-company-pick" orgId={orgId} selected={chosen} onSelect={setChosen} text={text} onTextChange={setText} />
            </div>
            {!chosen && text.trim() && (
              <Button type="button" variant="outline" size="sm" className="gap-1" onClick={createAndLink} disabled={busy} data-testid="lead-company-create">
                <Plus className="h-3.5 w-3.5" /> {t("create", { name: text.trim(), quoted: nameQuoted(text.trim()) })}
              </Button>
            )}
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button type="button" onClick={save} disabled={!chosen || busy} data-testid="lead-company-save">{t("save")}</Button>
        </DialogFooter>
      </Dialog>,
      portalTarget,
      )}
    </>
  )
}
