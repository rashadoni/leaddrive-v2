"use client"

/** The register of complaints as cards: the most dangerous one on top, and its two answers by one press. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowUp, Check, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Pill, type Tone } from "@/components/person-card/kit"
import { DESK_BUTTON, Face, HowItWorks, PANEL, Shelf, TimeLeft, Words } from "@/components/support/desk/parts"
import { byUrgency, deskTime, isDone } from "@/lib/ticketing/desk"
import { cn } from "@/lib/utils"

export interface DeskComplaint {
  id: string
  ticketNumber: string
  subject: string
  description?: string | null
  status: string
  priority: string
  createdAt: string
  slaDueAt: string | null
  assigneeName?: string | null
  complaintMeta: { externalRegistryNumber: number | null; riskLevel: string | null; responsibleDepartment: string | null } | null
  contact: { fullName: string | null } | null
}

export const RISKS = ["high", "medium", "low"] as const
export type Risk = (typeof RISKS)[number]
export const RISK_PICTURE: Record<Risk, string> = { high: "documents/reprimand", medium: "documents/deadline", low: "documents/help" }
const RISK_TONE: Record<Risk, Tone> = { high: "bad", medium: "warn", low: "good" }
const SHOWN = 15

/** High first; one whose risk nobody has named stands after all that have it. */
const riskOrder = (row: DeskComplaint) => { const at = RISKS.indexOf(row.complaintMeta?.riskLevel as Risk); return at < 0 ? RISKS.length : at }

export function ComplaintCards({ rows, now, mayWrite, savingId, riskLabel, onOpen, onStatus }: {
  rows: DeskComplaint[]
  now: number
  mayWrite: boolean
  savingId: string | null
  riskLabel: (risk: string) => string
  onOpen: (id: string) => void
  onStatus: (id: string, status: "resolved" | "escalated") => void
}) {
  const t = useTranslations("serviceDesk.complaints")
  const tc = useTranslations("complaints")
  const [shelf, setShelf] = useState<Risk | "done" | null>(null)
  const [more, setMore] = useState(false)
  const open = rows.filter((row) => !isDone(row.status))
  const lying = (shelf === "done" ? rows.filter((row) => isDone(row.status)) : open.filter((row) => !shelf || row.complaintMeta?.riskLevel === shelf))
    .sort((a, b) => (shelf === "done" ? new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() : riskOrder(a) - riskOrder(b) || byUrgency(a, b)))
  const pick = (key: Risk | "done") => { setShelf((held) => (held === key ? null : key)); setMore(false) }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4" data-testid="complaint-cards">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {RISKS.map((risk) => <Shelf key={risk} testId={`complaint-shelf-${risk}`} picture={RISK_PICTURE[risk]} count={open.filter((row) => row.complaintMeta?.riskLevel === risk).length} label={t(`shelf.${risk}`)} pressed={shelf === risk} onClick={() => pick(risk)} />)}
        <Shelf testId="complaint-shelf-done" picture="documents/thanks" count={rows.length - open.length} label={t("done")} pressed={shelf === "done"} onClick={() => pick("done")} />
      </div>
      {lying.length === 0 && <p className={cn(PANEL, "text-[15px] text-muted-foreground")}>{t("empty")}</p>}
      <div className="grid gap-3">
        {(more ? lying : lying.slice(0, SHOWN)).map((row) => {
          const risk = row.complaintMeta?.riskLevel as Risk | null | undefined
          const who = row.contact?.fullName || tc("unknownCustomer")
          const said = row.description?.trim()
          return (
            <article key={row.id} data-testid="complaint-card" data-complaint={row.id} className={cn(PANEL, "grid gap-3")}>
              <div className="flex flex-wrap items-start gap-3">
                <Face name={who} />
                <div className="min-w-0 flex-1">
                  <button type="button" data-testid="complaint-card-title" onClick={() => onOpen(row.id)} className="min-h-11 rounded text-left text-lg font-bold leading-snug underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{row.subject}</button>
                  <p className="text-sm text-muted-foreground">№ {row.complaintMeta?.externalRegistryNumber ?? row.ticketNumber} · {who}{row.complaintMeta?.responsibleDepartment ? ` · ${row.complaintMeta.responsibleDepartment}` : row.assigneeName ? ` · ${row.assigneeName}` : ""}</p>
                </div>
                {risk && RISKS.includes(risk) && <Pill tone={RISK_TONE[risk]}>{riskLabel(risk)}</Pill>}
              </div>
              {said && said !== row.subject && <Words><span className="line-clamp-3">{said}</span></Words>}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
                {mayWrite && !isDone(row.status) && (
                  <>
                    <Button type="button" data-testid={`complaint-solve-${row.id}`} disabled={savingId !== null} onClick={() => onStatus(row.id, "resolved")} className={DESK_BUTTON}>{savingId === row.id ? <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Check aria-hidden />}{t("solve")}</Button>
                    {row.status !== "escalated" && <Button type="button" variant="outline" data-testid={`complaint-raise-${row.id}`} disabled={savingId !== null} onClick={() => onStatus(row.id, "escalated")} className={DESK_BUTTON}><ArrowUp aria-hidden />{t("raise")}</Button>}
                  </>
                )}
                {row.status === "escalated" && <Pill tone="warn">{t("raised")}</Pill>}
                <TimeLeft time={deskTime(row, now)} />
              </div>
            </article>
          )
        })}
      </div>
      {lying.length > SHOWN && !more && <Button type="button" variant="outline" className={cn(DESK_BUTTON, "justify-self-start")} onClick={() => setMore(true)}>{t("more", { n: lying.length - SHOWN })}</Button>}
      <HowItWorks><p>{t("how")}</p></HowItWorks>
    </div>
  )
}
