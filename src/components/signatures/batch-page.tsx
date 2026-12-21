"use client"

/** One sending «hərəyə öz nüsxəsi»: who has signed their copy, who has not, and a reminder to all of those at once. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { BellRing, Loader2, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { Hint } from "@/components/hint"
import { PageHeader } from "@/components/page-header"
import { Avatar, SIGNER_STATE_CLASS, STATUS_CLASS, StatusDot } from "@/components/signatures/shared"
import { BatchProgress, useDayText, useSignerStateText } from "@/components/signatures/signature-list"
import { announceSignaturesChanged } from "@/lib/sign-docs/signatures-changed"
import type { SignDocumentStatus, SignerState } from "@/lib/sign-docs/view"
import { cn } from "@/lib/utils"

interface Batch {
  id: string
  title: string
  status: SignDocumentStatus
  signed: number
  total: number
  sentAt: string | null
  expiresAt: string | null
  people: Array<{ documentId: string; status: SignDocumentStatus; fullName: string; state: SignerState; at: string | null }>
}
const SHOW = ["all", "waiting", "signed"] as const

export function BatchPage({ id }: { id: string }) {
  const t = useTranslations("signatures")
  const day = useDayText()
  const stateText = useSignerStateText()
  const [batch, setBatch] = useState<Batch | null>(null)
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null)
  const [show, setShow] = useState<(typeof SHOW)[number]>("all")
  const [busy, setBusy] = useState(false)
  const [recalling, setRecalling] = useState(false)
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/v1/signatures/batch/${encodeURIComponent(id)}`)
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.data) return setProblem(res.status === 404 ? "missing" : "failed")
      setProblem(null)
      setBatch(body.data)
    } catch {
      setProblem("failed")
    }
  }, [id])
  useEffect(() => { void load() }, [load])

  if (problem && !batch) {
    return (
      <div className="flex-1 p-10 text-center">
        <p className="text-muted-foreground">{t(problem === "missing" ? "documentMissing" : "loadFailed")}</p>
        <div className="mt-4 flex justify-center gap-2">
          {problem === "failed" && <Button type="button" variant="outline" onClick={() => void load()}>{t("retry")}</Button>}
          <Button asChild variant="outline"><Link href="/signatures">{t("toList")}</Link></Button>
        </div>
      </div>
    )
  }
  if (!batch) return <div className="flex flex-1 justify-center py-24"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>

  const remind = async () => {
    setBusy(true)
    try {
      const res = await fetch(`/api/v1/signatures/batch/${id}/remind`, { method: "POST" })
      const body = await res.json().catch(() => null)
      if (res.ok) toast.success(t("remindedCount", { count: body?.data?.reminded ?? 0 }))
      else toast.error(t(body?.code === "REMINDED_RECENTLY" ? "remindedRecently" : "remindFailed"))
      announceSignaturesChanged()
      await load()
    } catch {
      toast.error(t("remindFailed"))
    }
    setBusy(false)
  }
  const people = batch.people.filter((person) => show === "all" || (show === "signed") === (person.status === "signed"))

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <PageHeader
        title={<span className="break-words">{batch.title}</span>}
        description={
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <Link href="/signatures" className="text-primary hover:underline">{t("title")}</Link> / {t("kindBatch")} ·
            <StatusDot className={STATUS_CLASS[batch.status]}>{t(`status_${batch.status}`)}</StatusDot>
          </p>
        }
        actions={batch.status === "waiting" && (
          <>
            <Hint text={t("recallEachHint")}><Button type="button" variant="outline" onClick={() => setRecalling(true)} data-testid="batch-recall"><Undo2 /> {t("recall")}</Button></Hint>
            <Hint text={t("remindAllHint")}><Button type="button" disabled={busy} onClick={() => void remind()} data-testid="batch-remind">{busy ? <Loader2 className="animate-spin" /> : <BellRing />} {t("remindAll")}</Button></Hint>
          </>
        )}
      />
      <section className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b px-4 py-3">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label={batch.title}>
            {SHOW.map((value) => (
              <Button key={value} type="button" size="sm" role="tab" aria-selected={show === value} variant={show === value ? "selected" : "ghost"} onClick={() => setShow(value)} data-testid={`batch-${value}`}>
                {t(`batch_${value}`)} · {value === "all" ? batch.total : value === "signed" ? batch.signed : batch.total - batch.signed}
              </Button>
            ))}
          </div>
          <BatchProgress signed={batch.signed} total={batch.total} />
        </div>
        {people.length === 0 ? <p className="p-10 text-center text-sm text-muted-foreground">{t("nothingFound")}</p> : (
          <ul className="grid md:grid-cols-2">
            {people.map((person) => (
              <li key={person.documentId} className="relative flex items-center gap-3 border-b px-4 py-3 transition-colors hover:bg-muted/40" data-testid={`batch-person-${person.documentId}`}>
                <Avatar name={person.fullName} />
                <div className="min-w-0 flex-1 text-sm">
                  <Link href={`/signatures/${person.documentId}`} className="break-words font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">{person.fullName}</Link>
                  <p className={cn("text-xs", SIGNER_STATE_CLASS[person.state])}>{person.status === "recalled" ? t("status_recalled") : stateText({ id: person.documentId, fullName: person.fullName, state: person.state, at: person.at })}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="px-4 py-3 text-xs text-muted-foreground">{[batch.sentAt && `${t("sentAt")}: ${day(batch.sentAt, true)}`, batch.status === "waiting" && batch.expiresAt && `${t("linkDays")}: ${t("until", { day: day(batch.expiresAt) })}`].filter(Boolean).join(" · ")}</p>
      </section>
      <ConfirmDialog
        open={recalling}
        onOpenChange={setRecalling}
        title={t("recallEachTitle")}
        description={t("recallEachText", { count: batch.people.filter((person) => person.status === "waiting").length })}
        confirmLabel={t("recallYes")}
        onConfirm={async () => {
          const res = await fetch(`/api/v1/signatures/batch/${id}/recall`, { method: "POST" })
          if (!res.ok) throw new Error(t("recallFailed"))
          setRecalling(false)
          announceSignaturesChanged()
          await load()
        }}
      />
    </div>
  )
}
