"use client"

/**
 * A document of the warehouse on its page, in the look the person works in: «Sadə» — three steps while it is being
 * filled (a stocktaking — the shelf to count), text when it is written — or «Cədvəl», the accountant's sheet with every field and column. Both are one form:
 * what is typed in one is there in the other.
 */
import { useEffect, useState, type ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, Loader2 } from "lucide-react"
import { MadeThrough } from "@/components/mcp-connect/made-through"
import { DocumentCount } from "@/components/erp/document-count"
import { DocumentSheet } from "@/components/erp/document-frame"
import { useDocument, type DocumentSource } from "@/components/erp/document-state"
import { DocumentSteps, type Step } from "@/components/erp/document-steps"
import { DocumentText } from "@/components/erp/document-text"
import { ClosedDocument } from "@/components/erp/month-open"
import { ServiceSteps } from "@/components/erp/service-steps"
import { LookSwitch, useLook } from "@/components/erp/work-parts"

/** The document posted in this tab a moment ago: its page, opened under its own address, says so once. */
let postedNow: string | null = null
const keepPosted = (id: string) => { postedNow = id }

export function DocumentPage({ title, ...source }: DocumentSource & { title: ReactNode }) {
  const t = useTranslations("erpDocuments")
  const work = useDocument({ ...source, onPosted: keepPosted })
  const [look, setLook] = useLook()
  const [editing, setEditing] = useState(false)
  const [step, setStep] = useState<Step | null>(null)
  const [fresh, setFresh] = useState(() => source.id !== null && postedNow === source.id)
  useEffect(() => { postedNow = null }, [])
  const { card, form, failed, editable, marked, posted } = work
  const looks = look && <span className="flex flex-wrap items-center gap-2"><MadeThrough type={`erp_document_${source.kind}`} id={source.id} /><LookSwitch look={look} onChange={setLook} /></span>
  const locked = work.closed && card && <ClosedDocument key={`${card.id}|${card.updatedAt}`} work={work} />
  if (look === "sheet") return <>{locked && <div className="px-4 pt-4 md:px-6 md:pt-6">{locked}</div>}<DocumentSheet work={work} title={title} looks={looks} /></>

  const steps = Boolean(form) && editable && !marked && (!card || card.state === "draft" || editing)
  /** «Keçir» of the steps leaves the document as text, with the word that it is done. */
  const stepped = {
    ...work,
    write: async (...how: Parameters<typeof work.write>) => {
      const written = await work.write(...how)
      if (written && how[0] === "post") { setFresh(true); setEditing(false) }
      return written
    },
  }
  return (
    <div className="flex-1 space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <Link href={source.back.href} className="inline-flex min-h-8 min-w-0 items-center gap-1.5 text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300">
          <ArrowLeft className="size-4 shrink-0" aria-hidden /> {source.back.label}
        </Link>
        {looks}
      </div>
      {locked}
      {!look || !form
        ? failed
          ? <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="document-failed">{failed}</p>
          : <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-label={t("loading")} /></div>
        : steps ? (work.counting ? <DocumentCount work={stepped} /> : work.services ? <ServiceSteps work={stepped} /> : <DocumentSteps work={stepped} at={step} onStep={setStep} />) : <DocumentText work={work} fresh={fresh && posted} onEdit={() => { setFresh(false); setStep(null); setEditing(true) }} />}
    </div>
  )
}
