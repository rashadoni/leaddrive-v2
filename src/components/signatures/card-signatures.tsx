"use client"

/** «İmzaya göndərilən sənədlər» on a company's, a person's or a deal's card. Nothing is drawn for who cannot open «İmzalar». */
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { FileText, Loader2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Problem, STATUS_CLASS, StatusDot } from "@/components/signatures/shared"
import { useDayText } from "@/components/signatures/signature-list"
import { useSignUpload } from "@/components/signatures/use-upload"
import { useOrgModules } from "@/lib/client/use-org-modules"
import { checkPermission, type Role } from "@/lib/permissions"
import type { SignRow } from "@/lib/sign-docs/view"

export function CardSignatures(card: { companyId?: string; contactId?: string; dealId?: string }) {
  const t = useTranslations("signatures")
  const day = useDayText()
  const { data: session } = useSession()
  const role = ((session?.user as { role?: string } | undefined)?.role || "viewer") as Role
  const shown = useOrgModules().has("approvals") && checkPermission(role, "signatures", "read")
  const maySend = shown && checkPermission(role, "signatures", "write")
  const [rows, setRows] = useState<SignRow[] | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const { upload, busy, problem, problemFile } = useSignUpload(card)
  const { companyId, contactId, dealId } = card
  useEffect(() => {
    if (!shown) return
    let stale = false
    const query = new URLSearchParams(companyId ? { companyId } : contactId ? { contactId } : { dealId: dealId ?? "" })
    fetch(`/api/v1/signatures?${query}`)
      .then(async (res) => (res.ok ? (await res.json()).data.rows : []))
      .then((data) => { if (!stale) setRows(data) })
      .catch(() => { if (!stale) setRows([]) })
    return () => { stale = true }
  }, [shown, companyId, contactId, dealId])
  if (!shown || rows === null || (rows.length === 0 && !maySend)) return null

  return (
    <section className="rounded-xl border bg-card p-5" data-testid="card-signatures">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t("cardTitle")}{rows.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{rows.length}</span>}</h3>
        {maySend && (
          <>
            <input ref={picker} type="file" accept="application/pdf,.pdf" multiple className="hidden" aria-label={t("send")} onChange={(e) => { void upload(e.target.files); e.target.value = "" }} />
            <Button type="button" size="sm" variant="outline" onClick={() => picker.current?.click()} disabled={busy}>{busy ? <Loader2 className="animate-spin" /> : <Send />} {t("send")}</Button>
          </>
        )}
      </div>
      {problem && <div className="mt-2"><Problem text={problemFile ? `${problemFile}: ${t(problem)}` : t(problem)} /></div>}
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("cardEmpty")}</p>
      ) : (
        <ul className="mt-3 divide-y">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <Link href={row.href} className="min-w-0 flex-1 break-words font-medium hover:underline">{row.title}</Link>
              <StatusDot className={STATUS_CLASS[row.status]}>{row.status === "waiting" ? t("signedOf", { signed: row.signed, total: row.total }) : t(`status_${row.status}`)}</StatusDot>
              <span className="text-xs text-muted-foreground">{day(row.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
