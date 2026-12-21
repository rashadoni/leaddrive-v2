"use client"

/**
 * «Счёт поставщика из файла» inside the bill's own window (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci` —
 * «Давай»): the block that takes the supplier's PDF or photo, and the file itself beside the form, so that what was
 * read is checked against it. The reading saves nothing — src/lib/finance/bill-read.ts says what is checked.
 */
import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { FileText, Loader2, ScanText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { NewMark } from "@/components/record-actions/record-actions"
import { useNewMark } from "@/components/record-actions/use-new-mark"
import { canvasDensity, openPdfBytes, type PdfDocument } from "@/lib/client/pdf-view"
import type { BillReadGap } from "@/lib/finance/bill-read"
import { BILL_FILE_MAX_BYTES } from "@/lib/finance/bills"

export const BILL_READ_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp"
const IMAGE_MAX_BYTES = 5 * 1024 * 1024

export type BillReadRefusal = "FILE_TYPE" | "FILE_EMPTY" | "FILE_TOO_BIG" | "IMAGE_TOO_BIG"

const isPdf = (file: { name: string; type?: string }) => file.type === "application/pdf" || /\.pdf$/iu.test(file.name)

/** What can be said about a file before it is sent: the same limits the route keeps. */
export function billReadRefusal(file: { name: string; size: number; type?: string }): BillReadRefusal | null {
  if (!/\.(pdf|png|jpe?g|webp)$/iu.test(file.name)) return "FILE_TYPE"
  if (file.size <= 0) return "FILE_EMPTY"
  if (file.size > BILL_FILE_MAX_BYTES) return "FILE_TOO_BIG"
  return !isPdf(file) && file.size > IMAGE_MAX_BYTES ? "IMAGE_TOO_BIG" : null
}

export type BillReadState =
  | { step: "idle" }
  | { step: "reading"; file: File }
  | { step: "done"; file: File; filled: number }
  | { step: "failed"; file: File | null; text: string }

/** Where a field's value came from, said beside its label until the person changes the field. */
export type BillFieldMark = "file" | BillReadGap

export function BillFieldMarkPill({ mark }: { mark: BillFieldMark | undefined }) {
  const t = useTranslations("finance.ap")
  if (!mark) return null
  const fromFile = mark === "file"
  return (
    <span
      data-testid="bill-field-mark"
      data-mark={mark}
      className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${fromFile ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200"}`}
    >
      {t(fromFile ? "markFile" : mark === "absent" ? "markAbsent" : "markUnreadable")}
    </span>
  )
}

/** The block above the form of a new bill: choose or drop the supplier's file, and what came of reading it. */
export function BillFileReader({ state, highlighted, disabled, onChoose }: {
  state: BillReadState
  /** Opened by the «read a bill from a file» job: the block is what the person came for. */
  highlighted: boolean
  disabled: boolean
  onChoose: (file: File) => void
}) {
  const t = useTranslations("finance.ap")
  const picker = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const mark = useNewMark("bill.from-file")
  const reading = state.step === "reading"
  const take = (files: FileList | null) => {
    const file = files?.[0]
    if (!file || disabled || reading) return
    mark.seen()
    onChoose(file)
  }

  return (
    <section
      data-testid="bill-file-reader"
      data-step={state.step}
      aria-label={t("readTitle")}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files) }}
      className={`mb-4 rounded-xl border border-dashed p-4 transition-colors ${over || (highlighted && state.step === "idle") ? "border-primary bg-primary/5" : "border-border bg-muted/30"}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden>
          {reading ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" /> : <ScanText className="h-5 w-5" />}
        </span>
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {state.step === "reading" ? t("readReading", { name: state.file.name }) : state.step === "done" ? t("readDone", { count: state.filled }) : t("readTitle")}
            {state.step === "idle" && mark.isNew && <NewMark />}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground" data-testid="bill-read-text">
            {state.step === "failed" ? <span className="text-destructive">{state.text}</span>
              : state.step === "done" ? t("readAttached")
              : state.step === "reading" ? t("readWait")
              : t("readText")}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={disabled || reading} onClick={() => picker.current?.click()} data-testid="bill-read-choose">
          <FileText className="mr-1.5 h-3.5 w-3.5" />
          {state.step === "done" ? t("readAnother") : state.step === "failed" ? t("readAgain") : t("readChoose")}
        </Button>
        <input
          ref={picker} type="file" hidden accept={BILL_READ_ACCEPT} data-testid="bill-read-input"
          onChange={(e) => { take(e.target.files); e.target.value = "" }}
        />
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t("readNote")}</p>
    </section>
  )
}

/**
 * The file the bill was read from, beside the form: a photo as it is, a PDF's first page drawn by pdf.js. When it
 * cannot be drawn here, the name stays and says so — the form does not wait for the picture.
 */
export function BillFilePreview({ file }: { file: File }) {
  const t = useTranslations("finance.ap")
  const canvas = useRef<HTMLCanvasElement>(null)
  const [image, setImage] = useState<string | null>(null)
  const [pages, setPages] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  // Below `lg` the file stands above the form and is opened by the person; beside the form it is always there.
  const [shown, setShown] = useState(false)
  const pdf = isPdf(file)

  useEffect(() => {
    if (pdf) return
    const address = URL.createObjectURL(file)
    setImage(address)
    return () => URL.revokeObjectURL(address)
  }, [file, pdf])

  useEffect(() => {
    if (!pdf) return
    let gone = false
    let opened: PdfDocument | null = null
    setFailed(false)
    setPages(null)
    void (async () => {
      try {
        opened = await openPdfBytes(new Uint8Array(await file.arrayBuffer()))
        if (gone) return
        const page = await opened.getPage(1)
        const sheet = canvas.current
        const context = sheet?.getContext("2d")
        if (!sheet || !context) throw new Error("no canvas")
        const plain = page.getViewport({ scale: 1 })
        const width = sheet.parentElement?.clientWidth || 440
        const scale = width / plain.width
        const viewport = page.getViewport({ scale: scale * canvasDensity(width, plain.height * scale, window.devicePixelRatio) })
        sheet.width = Math.floor(viewport.width)
        sheet.height = Math.floor(viewport.height)
        await page.render({ canvasContext: context, viewport }).promise
        if (!gone) setPages(opened.numPages)
      } catch {
        if (!gone) setFailed(true)
      }
    })()
    return () => {
      gone = true
      void opened?.destroy()
    }
  }, [file, pdf])

  return (
    <aside data-testid="bill-file-preview" aria-label={t("previewTitle")} className="lg:sticky lg:top-0 lg:self-start">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{file.name}{pages && pages > 1 ? ` · ${t("previewPages", { count: pages })}` : ""}</span>
        <button type="button" className="shrink-0 font-medium text-foreground underline underline-offset-2 lg:hidden" onClick={() => setShown((now) => !now)} aria-expanded={shown}>
          {t(shown ? "previewHide" : "previewShow")}
        </button>
      </div>
      <div className={`mt-2 overflow-hidden rounded-lg border border-border bg-white ${shown ? "" : "max-lg:hidden"}`}>
        {failed ? <p className="p-4 text-sm text-muted-foreground">{t("previewFailed")}</p>
          : pdf ? <canvas ref={canvas} className="block h-auto w-full" />
          // eslint-disable-next-line @next/next/no-img-element -- a file the person has just chosen, shown from the browser's own memory
          : image && <img src={image} alt={file.name} className="block h-auto w-full" />}
      </div>
    </aside>
  )
}
