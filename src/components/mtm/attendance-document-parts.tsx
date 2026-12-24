"use client"

/**
 * What the screens of «Sənədlər» share (attendance-document-send.tsx, attendance-document-list.tsx): the pictures, the
 * faces with where each stands, the sheet of paper as it will be signed, a refusal in the screen's words.
 * Mock docs/mockups/personnel-documents (owner 2026-12-22 — «Давай»). Calm colours: a state is the colour of its words
 * or a small badge on a face, never a pale fill.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import Link from "next/link"
import { useLocale, useTranslations } from "next-intl"
import { Check, Clock3, Paperclip, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { canvasDensity, openPdf, openPdfBytes, type PdfDocument } from "@/lib/client/pdf-view"
import { createDateFormatter } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { EMPLOYEE_DOCUMENT_LINK_DAYS, EMPLOYEE_DOCUMENT_MESSAGE_MAX, type EmployeeDocumentFace } from "@/lib/mtm/employee-documents"
import type { ContractFields, PersonnelPaperText } from "@/lib/mtm/employee-templates"
import { contractGaps, labourContractText, type ContractCompany, type ContractPerson } from "@/lib/mtm/labour-contract"

export const DOCUMENTS_API = "/api/v1/mtm/attendance"
export const FIELD = "min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-base"
export type SavedTemplate = { id: string; title: string; pages: number; fileName: string; fileSize: number; createdAt: string; createdBy: string | null }

/** A refusal in the screen's words: the code, and for files the reason. */
export function documentProblemKey(code: unknown, problem?: unknown): string {
  const p = typeof problem === "string" ? problem : ""
  switch (code) {
    case "MTM_ATTENDANCE_FILE_INVALID": return ({ TYPE: "errors.fileType", TOO_LARGE: "errors.fileTooLarge", TOO_MANY: "errors.fileTooMany" } as Record<string, string>)[p] ?? "errors.fileMissing"
    case "MTM_ATTENDANCE_DOCUMENT_FILE": return ({ NOT_PDF: "errors.pdfNotPdf", PASSWORD: "errors.pdfPassword", SIGNED: "errors.pdfSigned", TOO_MANY_PAGES: "errors.pdfTooManyPages", TOO_LARGE: "errors.pdfTooLarge" } as Record<string, string>)[p] ?? "errors.pdfBroken"
    case "MTM_ATTENDANCE_DOCUMENT_NO_CONTACT": return "errors.noContact"
    case "MTM_ATTENDANCE_DOCUMENT_SIGNER_UNAVAILABLE": return "errors.signerUnavailable"
    case "MTM_ATTENDANCE_DOCUMENT_ORDER_UNAVAILABLE": return "errors.orderUnavailable"
    case "MTM_ATTENDANCE_DOCUMENT_ALREADY_SENT": return "errors.alreadySent"
    case "MTM_ATTENDANCE_DOCUMENTS_OWN": return "errors.ownCard"
    case "MTM_ATTENDANCE_DOCUMENT_NOT_CONFIGURED": return "errors.notConfigured"
    case "MTM_ATTENDANCE_DOCUMENT_NOT_OUT": case "ENVELOPE_CLOSED": case "SIGNER_NOT_WAITING": case "OUT_OF_ORDER": return "errors.notOut"
    case "REMINDED_RECENTLY": return "errors.remindedRecently"
    case "MTM_ATTENDANCE_DOCUMENT_NUMBER_TAKEN": return "errors.numberTaken"
    case "MTM_ATTENDANCE_TEMPLATE_NAME_TAKEN": return "errors.templateNameTaken"
    case "MTM_ATTENDANCE_TEMPLATE_NOT_FOUND": case "MTM_ATTENDANCE_TEMPLATE_UNAVAILABLE": return "errors.templateMissing"
    case "MTM_ATTENDANCE_TEMPLATE_INVALID": return ({ TOO_MANY: "errors.templatesTooMany", TOO_LARGE: "errors.pdfTooLarge" } as Record<string, string>)[p] ?? "errors.fileMissing"
    case "MTM_ATTENDANCE_BATCH_NOT_FOUND": return "errors.batchMissing"
    case "MTM_ATTENDANCE_EMPLOYEE_NOT_FOUND": return "errors.personMissing"
    case "MTM_ATTENDANCE_PAY_FORBIDDEN": return "errors.payHidden"
    case "MTM_ATTENDANCE_DOCUMENT_INVALID": return p === "PEOPLE" ? "errors.pickPeople" : p === "NO_FILE" ? "errors.fileMissing" : p === "SIGNER" ? "errors.signerRequired" : "errors.invalid"
    default: return "errors.failed"
  }
}

export function useDay() {
  const locale = useLocale()
  return useMemo(() => {
    const day = createDateFormatter(locale, { day: "numeric", month: "long" })
    const time = createDateFormatter(locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
    // A day without a clock (a leave, an order's date) is the same day everywhere.
    const plain = createDateFormatter(locale, { timeZone: "UTC", day: "numeric", month: "long" })
    const full = createDateFormatter(locale, { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" })
    const month = createDateFormatter(locale, { timeZone: "UTC", month: "long", year: "numeric" })
    const at = (value: string) => new Date(`${value}T00:00:00Z`)
    return { day: (iso: string) => day.format(new Date(iso)), time: (iso: string) => time.format(new Date(iso)), plain: (value: string) => plain.format(at(value)), full: (value: string) => full.format(at(value)), month: (value: string) => month.format(at(`${value}-01`)) }
  }, [locale])
}

export function Notice({ tone, children, testId }: { tone: "ok" | "warn" | "error"; children: ReactNode; testId?: string }) {
  const edge = tone === "ok" ? "border-l-emerald-500" : tone === "warn" ? "border-l-amber-500" : "border-l-destructive"
  return <p role={tone === "error" ? "alert" : "status"} data-testid={testId} className={`rounded-md border border-l-4 ${edge} bg-card px-3 py-2 text-sm`}>{children}</p>
}

/** A file field in the screen's own words: the browser's own control speaks the browser's language. */
export function FilePick({ accept, file, disabled, testId, inputRef, onPick }: { accept: string; file: File | null; disabled: boolean; testId: string; inputRef?: RefObject<HTMLInputElement | null>; onPick: (file: File | null) => void }) {
  const t = useTranslations("personnelDocuments"), own = useRef<HTMLInputElement | null>(null), ref = inputRef ?? own
  return <span className="flex min-w-0 flex-wrap items-center gap-2">
    <input ref={ref} type="file" accept={accept} className="sr-only" tabIndex={-1} data-testid={testId} disabled={disabled} onChange={event => onPick(event.target.files?.[0] ?? null)} />
    <Button type="button" variant="outline" className="min-h-11 rounded-full" disabled={disabled} onClick={() => ref.current?.click()}><Paperclip className="mr-2 h-4 w-4" aria-hidden="true" />{t("pickFile")}</Button>
    <span className={`min-w-0 truncate text-sm ${file ? "" : "text-muted-foreground"}`} data-testid={`${testId}-name`}>{file ? file.name : t("noFilePicked")}</span>
  </span>
}

export type DocumentPicture = "leave" | "hire" | "trip" | "acquaintance" | "pdf" | "template" | "add" | "waiting" | "help" | "signed" | "archive" | "whatsapp" | "change" | "salary" | "acting" | "instruction" | "exit" | "settlement" | "handover" | "contract" | "bonus" | "thanks" | "reprimand" | "property" | "certificate" | "deadline"
export function Picture({ name, className }: { name: DocumentPicture; className?: string }) {
  return <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white shadow-sm ring-1 ring-black/5", className)} aria-hidden="true">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/icons/documents/${name}.svg`} alt="" className="h-[74%] w-[74%]" /></span>
}

const FACE_TONES = ["#FFD4A8", "#BFE8DF", "#D5C9FB", "#BFDDFA", "#FBCFD4", "#CDE9B8", "#FFE2A0"]
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name
/** The person's initials on a colour of their own — the same one wherever they are shown. */
export function Face({ name, state, className }: { name: string; state?: EmployeeDocumentFace["state"]; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toLocaleUpperCase("az") ?? "").join("")
  const tone = FACE_TONES[[...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)!) >>> 0, 7) % FACE_TONES.length]
  const badge = "absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full border-2 border-card [&_svg]:h-3 [&_svg]:w-3"
  return <span className={cn("relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-sm font-bold text-zinc-900", className)} style={{ background: tone }} title={name} data-state={state} aria-hidden="true">{initials}
    {state === "signed" ? <span className={cn(badge, "bg-emerald-600 text-white")}><Check strokeWidth={3.5} /></span>
      : state === "waiting" ? <span className={cn(badge, "bg-amber-400 text-zinc-900")}><Clock3 strokeWidth={3} /></span>
      : state === "problem" ? <span className={cn(badge, "bg-rose-600 text-white")}><X strokeWidth={3.5} /></span> : null}
  </span>
}

/** Who signs in turn, joined by a line; people who each sign a copy of their own stand side by side. */
export function Chain({ faces, each, more }: { faces: EmployeeDocumentFace[]; each: boolean; more?: number }) {
  return <span className="flex items-center" data-testid="document-chain">
    {faces.map((face, index) => <span key={face.id} className="flex items-center">
      {index > 0 && !each ? <span className={cn("h-[3px] w-6 shrink-0", faces[index - 1].state === "signed" ? "bg-emerald-600" : "bg-border")} aria-hidden="true" /> : null}
      <Face name={face.name} state={face.state} className={each && index > 0 ? "-ml-1 h-10 w-10" : each ? "h-10 w-10" : undefined} /></span>)}
    {more ? <span className="ml-2 text-sm font-semibold text-muted-foreground">+{more}</span> : null}
  </span>
}

const BLANK = "______"
/** The paper as it will be signed: what the CRM wrote is marked, what is still to be said is outlined. */
export function PaperSheet({ text, signers, caption }: { text: PersonnelPaperText; /** The order each signs in; 0 — signs on paper, not here. */ signers: { company: number; employee: number }; caption: string }) {
  const mark = (value: string) => value.includes(BLANK) || !value ? <mark className="rounded px-1 font-semibold text-orange-700 outline-dashed outline-[1.5px] outline-orange-600" style={{ background: "#fff4ec" }}>{value.replaceAll(BLANK, "…") || "…"}</mark>
    : <mark className="rounded px-1 font-semibold text-inherit" style={{ background: "#ffe9d9" }}>{value}</mark>
  const place = (order: number) => order ? <span className="absolute -top-7 left-0 rounded-md px-2 text-xs font-bold leading-5 text-orange-800" style={{ background: "#ffe9d9" }}>{order}</span> : null
  return <figure className="m-0" data-testid="document-paper">
    <div className="flex min-h-[25rem] flex-col rounded-md bg-white p-6 text-[12.5px] leading-relaxed text-zinc-800 shadow-md ring-1 ring-black/5 sm:p-7" lang="az">
      <p>{text.company}<br />{text.date}</p>
      <p className="mt-4 text-center text-[15px] font-bold">{text.title}</p><p className="mb-3 text-center">{text.subject}</p>
      <p className="mb-3">{text.basis}</p>
      <dl className="space-y-1.5">{text.rows.map(([name, value]) => <div key={name} className="flex flex-wrap gap-x-2"><dt className="text-zinc-500">{name}:</dt><dd className="m-0">{mark(value)}</dd></div>)}</dl>
      {text.payment ? <p className="mt-3">{text.payment}</p> : null}
      <div className="mt-auto grid grid-cols-2 gap-6 pt-14 text-xs">
        {text.director !== null ? <span className="relative border-t border-zinc-700 pt-1.5">{place(signers.company)}{text.director}</span> : <span />}
        <span className="relative border-t border-zinc-700 pt-1.5">{place(signers.employee)}{text.acquainted}</span></div>
    </div>
    <figcaption className="mt-3 text-center text-sm text-muted-foreground">{caption}</figcaption>
  </figure>
}

const GAP_HOME = { voen: "company", companyAddress: "company", director: "company", fin: "person", docNumber: "person", address: "person" } as const
/** The labour contract as it will be signed, whole: scrolled inside its own frame. What it would leave blank is named, with where it is written. */
export function ContractSheet({ fields, parties, currency, name, agentId, caption }: { fields: ContractFields; parties: { company: ContractCompany; person: ContractPerson }; currency: string; name: string; agentId: string | null; caption: string }) {
  const t = useTranslations("personnelDocuments"), person = parties.person.name ? parties.person : { ...parties.person, name }
  const text = labourContractText(fields, parties.company, person, currency), gaps = contractGaps(parties.company, person)
  const words = (value: string) => value.split(BLANK).flatMap((part, index) => index ? [<mark key={index} className="rounded px-1 font-semibold text-orange-700 outline-dashed outline-[1.5px] outline-orange-600" style={{ background: "#fff4ec" }}>…</mark>, part] : [part])
  const homes = [["company", "/contracts/requisites"], ["person", agentId ? `/mtm/attendance/people/${encodeURIComponent(agentId)}?tab=person` : null]] as const
  return <figure className="m-0" data-testid="document-contract">
    {gaps.length ? <div className="mb-4 space-y-1.5 rounded-2xl border border-l-4 border-l-amber-500 px-4 py-3 text-sm" data-testid="contract-gaps"><p className="font-semibold">{t("contractGaps")}</p>
      {homes.map(([home, href]) => { const missing = gaps.filter(gap => GAP_HOME[gap] === home); return missing.length ? <p key={home}>{missing.map(gap => t(`gaps.${gap}`)).join(", ")}{href && home === "person" ? <> · <Link href={href} prefetch={false} className="font-semibold text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{t("gapsPerson")}</Link></> : home === "company" ? <span className="text-muted-foreground"> · {t("gapsCompany")}</span> : null}</p> : null })}</div> : null}
    <div tabIndex={0} role="region" aria-label={text.title} className="max-h-[34rem] overflow-y-auto rounded-md bg-white p-6 text-[12.5px] leading-relaxed text-zinc-800 shadow-md ring-1 ring-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-7" lang="az">
      <p className="text-center text-[15px] font-bold">{words(text.title)}</p><p className="mb-3 text-center">{words(text.subject)}</p><p className="mb-3">{words(text.intro)}</p>
      {text.sections.map((section, at) => <div key={section.heading} className="mb-3"><p className="font-bold">{at + 1}. {section.heading}</p><ol className="m-0 list-none space-y-1 p-0">{section.points.map((point, index) => <li key={index}><span className="text-zinc-500">{at + 1}.{index + 1}.</span> {words(point)}</li>)}</ol></div>)}
      <div className="grid grid-cols-2 gap-6 pt-12 text-xs"><span className="border-t border-zinc-700 pt-1.5">{words(text.approved)}</span><span className="border-t border-zinc-700 pt-1.5">{words(text.acquainted)}</span></div>
    </div>
    <figcaption className="mt-3 text-center text-sm text-muted-foreground">{caption}</figcaption>
  </figure>
}

/** The first page of a PDF, drawn from the file just chosen or from a kept template; nothing when it cannot be drawn. */
export function PdfSheet({ file, url, caption }: { file?: File | null; url?: string | null; caption: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), [drawn, setDrawn] = useState(false)
  useEffect(() => {
    let gone = false, opened: PdfDocument | null = null
    setDrawn(false)
    if (!file && !url) return
    void (async () => {
      try {
        opened = file ? await openPdfBytes(new Uint8Array(await file.arrayBuffer())) : await openPdf(url!)
        if (gone) return
        const page = await opened.getPage(1), sheet = canvas.current, context = sheet?.getContext("2d")
        if (!sheet || !context || gone) return
        const plain = page.getViewport({ scale: 1 }), width = sheet.parentElement?.clientWidth || 380, scale = width / plain.width
        const viewport = page.getViewport({ scale: scale * canvasDensity(width, plain.height * scale, window.devicePixelRatio) })
        sheet.width = Math.floor(viewport.width); sheet.height = Math.floor(viewport.height)
        await page.render({ canvasContext: context, viewport }).promise
        if (!gone) setDrawn(true)
      } catch { /* the name of the file is said beside it, and «PDF-ə bax» opens it whole */ }
    })()
    return () => { gone = true; void opened?.destroy() }
  }, [file, url])
  return <figure className="m-0" data-testid="document-pdf-sheet">
    <div className="relative min-h-[18rem] overflow-hidden rounded-md bg-white shadow-md ring-1 ring-black/5">
      <canvas ref={canvas} className={cn("block w-full transition-opacity", drawn ? "opacity-100" : "opacity-0")} />
      {drawn ? null : <span className="absolute inset-0 grid place-items-center"><Picture name="pdf" className="h-20 w-20" /></span>}
    </div>
    <figcaption className="mt-3 text-center text-sm text-muted-foreground">{caption}</figcaption>
  </figure>
}

/** How long the link lives and a word for the person — the same two fields in both send panels. */
export function LinkAndMessage({ days, message, disabled, onDays, onMessage }: { days: number; message: string; disabled: boolean; onDays: (days: number) => void; onMessage: (message: string) => void }) {
  const t = useTranslations("personnelDocuments")
  return <div className="grid gap-3 sm:grid-cols-2">
    <label className="space-y-1.5 text-sm"><span className="font-medium">{t("linkDays")}</span>
      <select className={FIELD} value={days} disabled={disabled} onChange={event => onDays(Number(event.target.value))}>
        {EMPLOYEE_DOCUMENT_LINK_DAYS.map(count => <option key={count} value={count}>{t("days", { count })}</option>)}
      </select></label>
    <label className="space-y-1.5 text-sm"><span className="font-medium">{t("message")}</span>
      <Input className="min-h-12" maxLength={EMPLOYEE_DOCUMENT_MESSAGE_MAX} value={message} disabled={disabled} onChange={event => onMessage(event.target.value)} /></label>
  </div>
}
