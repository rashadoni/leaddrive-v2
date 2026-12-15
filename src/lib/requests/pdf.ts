/**
 * A decided request on paper: what was asked, by whom, who decided and when. The sheet itself can go to
 * «İmzalar» (the [id]/sign route), so below the decisions it leaves room for signatures.
 */
import jsPDF from "jspdf"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import { formatDateTime } from "@/lib/format-date"
import type { Locale } from "@/i18n/routing"
import { amountLabel, dayLabel, periodLabel, requestHeading, workingDaysLabel } from "@/lib/requests/text"
import type { RequestView } from "@/lib/requests/view"

const WORDS: Record<Locale, Record<"request" | "from" | "sent" | "amount" | "date" | "period" | "customer" | "items" | "note" | "files" | "decisions" | "approved" | "rejected" | "withdrawn" | "pending" | "behalf" | "reason" | "page", string>> = {
  az: { request: "Sorğu", from: "Göndərən", sent: "Göndərilib", amount: "Məbləğ", date: "Tarix", period: "Müddət", customer: "Müştəri", items: "Siyahı", note: "Qeyd", files: "Fayllar", decisions: "Qərar", approved: "təsdiqləyib", rejected: "imtina edib", withdrawn: "Sorğu geri götürülüb", pending: "qərar gözlənilir", behalf: "əvəzinə", reason: "Səbəb", page: "səhifə" },
  ru: { request: "Заявка", from: "Кто просит", sent: "Отправлена", amount: "Сумма", date: "Дата", period: "Период", customer: "Клиент", items: "Список", note: "Пояснение", files: "Файлы", decisions: "Решение", approved: "согласовано", rejected: "отказано", withdrawn: "Заявка отозвана", pending: "ждёт решения", behalf: "вместо", reason: "Причина", page: "стр." },
  en: { request: "Request", from: "From", sent: "Sent", amount: "Amount", date: "Date", period: "Period", customer: "Customer", items: "List", note: "Note", files: "Files", decisions: "Decision", approved: "approved", rejected: "declined", withdrawn: "The request was withdrawn", pending: "waiting for a decision", behalf: "standing in for", reason: "Reason", page: "page" },
}

export function requestPdf(input: { request: RequestView; organizationName: string; locale: Locale; timeZone: string }): Uint8Array {
  const { request, locale } = input
  const w = WORDS[locale] ?? WORDS.az
  const doc = new jsPDF({ unit: "mm", format: "a4" })
  const FONT = registerUnicodeFont(doc)
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 20
  const width = pageWidth - margin * 2
  let y = 22
  const at = (value: string) => formatDateTime(value, locale, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: input.timeZone })
  const year = Number(request.createdAt.slice(0, 4))

  const write = (text: string, opts: { bold?: boolean; size?: number; x?: number; gap?: number; grey?: boolean } = {}) => {
    doc.setFont(FONT, opts.bold ? "bold" : "normal")
    doc.setFontSize(opts.size ?? 10.5)
    doc.setTextColor(opts.grey ? 110 : 25)
    const x = margin + (opts.x ?? 0)
    const step = (opts.size ?? 10.5) * 0.5
    for (const line of doc.splitTextToSize(text, width - (opts.x ?? 0)) as string[]) {
      if (y + step > pageHeight - 20) { doc.addPage(); y = 22 }
      doc.text(line, x, y)
      y += step
    }
    y += opts.gap ?? 0
  }
  const fact = (label: string, value: string | null | undefined) => {
    if (!value) return
    if (y + 6 > pageHeight - 20) { doc.addPage(); y = 22 }
    const top = y
    write(label, { grey: true, size: 9.5 })
    const after = y
    y = top
    write(value, { x: 42 })
    y = Math.max(y, after) + 2
  }

  write(input.organizationName, { bold: true, gap: 4 })
  write(requestHeading(locale, request), { bold: true, size: 15, gap: 1 })
  write(`${w.request} № ${request.number}`, { grey: true, gap: 6 })

  fact(w.from, request.author.name)
  fact(w.sent, at(request.createdAt))
  fact(w.amount, request.amount !== null && request.currency ? amountLabel(locale, request.amount, request.currency) : null)
  fact(w.period, request.periodStart && request.periodEnd ? `${periodLabel(locale, request.periodStart, request.periodEnd, year, { start: request.startTime, end: request.endTime })}${request.startTime ? "" : ` (${workingDaysLabel(locale, request.periodStart, request.periodEnd)})`}` : null)
  fact(w.date, request.date ? dayLabel(locale, request.date, year) : null)
  fact(w.customer, request.customer?.name)
  fact(w.items, request.items.map((item) => `${item.name} — ${item.quantity}`).join("\n"))
  fact(w.note, request.note)
  fact(w.files, request.files.map((file) => file.fileName).join(", "))

  y += 4
  write(w.decisions, { bold: true, size: 12, gap: 2 })
  for (const step of request.steps) {
    if (step.status === "approved" || step.status === "rejected") {
      const behalf = step.onBehalfOf?.name ? ` (${locale === "az" ? `${step.onBehalfOf.name} ${w.behalf}` : `${w.behalf} ${step.onBehalfOf.name}`})` : ""
      write(`${step.decidedBy?.name ?? "—"}${behalf} — ${w[step.status]}${step.decidedAt ? `, ${at(step.decidedAt)}` : ""}`, { gap: 1 })
    } else if (step.status === "active") write(`${step.people.map((p) => p.name ?? "—").join(", ")} — ${w.pending}`, { gap: 1 })
  }
  const refusal = request.events.find((event) => event.kind === "rejected")
  if (refusal?.text) write(`${w.reason}: ${refusal.text}`, { gap: 1 })
  if (request.status === "withdrawn") write(w.withdrawn)

  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page)
    doc.setFont(FONT, "normal")
    doc.setFontSize(8)
    doc.setTextColor(150)
    doc.text(`${w.request} № ${request.number} · ${w.page} ${page} / ${pages}`, pageWidth / 2, pageHeight - 8, { align: "center" })
  }
  return new Uint8Array(doc.output("arraybuffer"))
}
