"use client"

/**
 * The supplier's own document beside the payment: a photo as it is, a PDF's first page drawn by pdf.js, an e-qaimə line
 * by line when the portal gave no file. Nobody agrees to a sum without seeing what it is for.
 */
import { useEffect, useRef, useState } from "react"
import { ExternalLink, FileText } from "lucide-react"
import { canvasDensity, openPdf, openPdfBytes, type PdfDocument } from "@/lib/client/pdf-view"
import type { PayCardEQaime } from "@/lib/finance/pay/card"
import { cn } from "@/lib/utils"
import { usePayWords } from "./kit"

export type PaySource = { name: string; mime: string } & ({ file: File } | { url: string })

export function PayDocument({ source }: { source: PaySource }) {
  const { t } = usePayWords()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [image, setImage] = useState<string | null>(null)
  const [pages, setPages] = useState(0)
  const [failed, setFailed] = useState(false)
  const pdf = source.mime === "application/pdf" || /\.pdf$/iu.test(source.name)
  const picture = source.mime.startsWith("image/")
  const [file, url] = "file" in source ? [source.file, null] : [null, source.url]

  useEffect(() => {
    if (pdf || !picture) return
    if (!file) { setImage(url); return }
    const address = URL.createObjectURL(file)
    setImage(address)
    return () => URL.revokeObjectURL(address)
  }, [file, url, pdf, picture])

  useEffect(() => {
    if (!pdf) return
    let gone = false
    let opened: PdfDocument | null = null
    setFailed(false)
    setPages(0)
    void (async () => {
      try {
        opened = file ? await openPdfBytes(new Uint8Array(await file.arrayBuffer())) : await openPdf(url!)
        if (gone) return
        const page = await opened.getPage(1)
        const sheet = canvas.current
        const context = sheet?.getContext("2d")
        if (!sheet || !context) throw new Error("no canvas")
        const plain = page.getViewport({ scale: 1 })
        const width = sheet.parentElement?.clientWidth || 600
        const scale = width / plain.width
        const viewport = page.getViewport({ scale: scale * canvasDensity(width, plain.height * scale, window.devicePixelRatio) })
        sheet.width = Math.floor(viewport.width)
        sheet.height = Math.floor(viewport.height)
        await page.render({ canvasContext: context, viewport }).promise
        if (!gone) setPages(opened.numPages)
      } catch { if (!gone) setFailed(true) }
    })()
    return () => { gone = true; void opened?.destroy() }
  }, [file, url, pdf])

  const drawn = !failed && (pdf || picture)
  return (
    <figure className="grid w-full max-w-[680px] gap-2" data-testid="pay-document">
      {drawn
        ? <div className="overflow-hidden rounded bg-white shadow-[0_1px_2px_rgb(40_25_10/0.12),0_22px_40px_-26px_rgb(40_25_10/0.6)]">
          {pdf ? <canvas ref={canvas} className="block h-auto w-full" role="img" aria-label={source.name} />
            // eslint-disable-next-line @next/next/no-img-element -- the supplier's own file, behind the finance right
            : image && <img src={image} alt={source.name} className="block h-auto w-full" />}
        </div>
        : <div className="grid justify-items-center gap-2 rounded-2xl bg-card px-6 py-12 text-center"><FileText className="h-9 w-9 text-muted-foreground" aria-hidden /><b className="font-semibold [overflow-wrap:anywhere]">{source.name}</b><p className="text-sm text-muted-foreground">{t("document.notDrawn")}</p></div>}
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[13.5px] text-[#5d554e] dark:text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">{source.name}{pages > 1 ? `, ${t("document.pages", { count: pages })}` : ""}</span>
        {url && <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1.5 font-semibold text-foreground underline-offset-4 hover:underline"><ExternalLink className="h-4 w-4" aria-hidden />{t("document.open")}</a>}
      </figcaption>
    </figure>
  )
}

const MUTED = "text-[#6a625b]"
/** Up to four decimals: 0,2227 is not 0,22. */
const priceText = (price: number) => price.toLocaleString("ru", { minimumFractionDigits: 2, maximumFractionDigits: 4 })
/** What the tax portal says the supplier sent: the seller, the lines, the tax. */
export function EQaimeSheet({ invoice }: { invoice: PayCardEQaime }) {
  const { t, money, day } = usePayWords()
  const bare = (sum: number) => money(sum, "AZN").replace(/\u00a0[^\u00a0]*$/, "")
  return (
    <article className="grid w-full max-w-[680px] content-start gap-5 rounded bg-white px-4 py-5 text-sm leading-normal text-[#1c1815] shadow-[0_1px_2px_rgb(40_25_10/0.12),0_22px_40px_-26px_rgb(40_25_10/0.6)] [color-scheme:light] @[480px]:px-9 @[480px]:py-8" data-testid="eqaime-sheet">
      <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
        <div className="min-w-0"><b className="block text-base font-semibold [overflow-wrap:anywhere]">{invoice.seller}</b>{invoice.sellerVoen && <span className={MUTED}>VÖEN {invoice.sellerVoen}</span>}</div>
        <div className="@[480px]:text-right"><h2 className="text-[20px] font-bold leading-tight tracking-tight">E-qaimə</h2><span className={MUTED}>{invoice.number}, {day(invoice.day)}</span></div>
      </header>
      <div><span className={MUTED}>{t("document.to")}</span><b className="block font-semibold [overflow-wrap:anywhere]">{invoice.buyer}</b>{invoice.buyerVoen && <span className={MUTED}>VÖEN {invoice.buyerVoen}</span>}</div>
      <table className="w-full border-collapse tabular-nums">
        <thead><tr className={cn("border-b-2 border-[#1c1815] text-[13px]", MUTED)}><th className="pb-1.5 text-left font-medium">{t("document.goods")}</th><th className="pb-1.5 pl-3 text-right font-medium">{t("document.quantity")}</th><th className="hidden pb-1.5 pl-3 text-right font-medium @[560px]:table-cell">{t("document.price")}</th><th className="pb-1.5 pl-3 text-right font-medium">{t("document.net")}</th></tr></thead>
        <tbody>{invoice.lines.map((line, index) => <tr key={index} className="border-b border-[#e6e2de] align-top"><td className="py-2 [overflow-wrap:anywhere]">{line.name}</td><td className="whitespace-nowrap py-2 pl-3 text-right">{line.quantity?.replace(".", ",")}</td><td className="hidden whitespace-nowrap py-2 pl-3 text-right @[560px]:table-cell">{line.price === null || line.price === undefined ? "" : priceText(line.price)}</td><td className="whitespace-nowrap py-2 pl-3 text-right">{line.amount === null ? "" : bare(line.amount)}</td></tr>)}</tbody>
      </table>
      {!!invoice.more && <p className={MUTED} data-testid="sheet-more">{t("document.more", { count: invoice.more })}</p>}
      <dl className="grid w-full max-w-[300px] gap-1 justify-self-end tabular-nums">
        {([["net", invoice.net], ["vat", invoice.vat]] as const).map(([key, sum]) => <div key={key} className="flex justify-between gap-4"><dt className={MUTED}>{t(`document.${key}`)}</dt><dd>{bare(sum)}</dd></div>)}
        <div className="mt-1 flex justify-between gap-4 border-t-2 border-[#1c1815] pt-2 text-[17px] font-bold"><dt>{t("document.total")}</dt><dd className="whitespace-nowrap">{money(invoice.total, "AZN")}</dd></div>
      </dl>
    </article>
  )
}
