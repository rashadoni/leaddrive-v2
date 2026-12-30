/** The file of a tender on paper: who was asked, the envelopes with their seals, the points, the decision with its reasons and everything that happened, by the clock of the company. */
import jsPDF from "jspdf"
import { formatDate } from "@/lib/format-date"
import { registerUnicodeFont } from "@/lib/pdf/unicode-font"
import type { TenderCard } from "./store"

type Lang = "az" | "ru" | "en"
export const TENDER_EVENT_WORDS: Record<Lang, Record<string, string>> = {
  az: { created: "Tender elan olundu", extended: "Müddət uzadıldı", said: "Hamıya məlumat", question: "Sual", answered: "Cavab", bid: "Zərf gəldi", bid_changed: "Zərf dəyişdirildi", declined: "İştirak etmir", ended: "Müddət bitdi", empty: "Heç kim cavab vermədi", opened: "Zərflər açıldı", out: "Kənarlaşdırıldı", decided: "Qərar verildi", withdrawn: "Qərar geri götürüldü", pause_over: "Gözləmə bitdi", ordered: "Sifariş yaradıldı", cancelled: "Tender ləğv edildi" },
  ru: { created: "Тендер объявлен", extended: "Срок продлён", said: "Сообщение всем", question: "Вопрос", answered: "Ответ", bid: "Пришёл конверт", bid_changed: "Конверт заменён", declined: "Не участвует", ended: "Срок вышел", empty: "Никто не ответил", opened: "Конверты вскрыты", out: "Отстранён", decided: "Решение принято", withdrawn: "Решение отозвано", pause_over: "Пауза закончилась", ordered: "Создан заказ", cancelled: "Тендер отменён" },
  en: { created: "The tender was announced", extended: "The time was extended", said: "A word to everybody", question: "A question", answered: "An answer", bid: "An envelope came", bid_changed: "The envelope was replaced", declined: "Does not take part", ended: "The time was over", empty: "Nobody answered", opened: "The envelopes were opened", out: "Disqualified", decided: "The decision was made", withdrawn: "The decision was withdrawn", pause_over: "The pause was over", ordered: "An order was made", cancelled: "The tender was cancelled" },
}
const W: Record<Lang, Record<string, string>> = {
  az: { title: "Tender protokolu", answers: "Sualların cavabları", yes: "Bəli", no: "Xeyr", request: "Sorğu", due: "Son tarix", opened: "Açılıb", decided: "Qərar", criteria: "Necə seçilir", asked: "Dəvət olunanlar", bids: "Zərflər", seal: "möhür", points: "bal", part: "bütün mövqelər yoxdur", out: "kənarlaşdırılıb", rate: "məzənnə məlum deyil", winner: "Seçildi", nobody: "Heç kim", reason: "Səbəb", days: "gün", events: "Nə baş verib", page: "səhifə" },
  ru: { title: "Протокол тендера", answers: "Ответы на вопросы", yes: "Да", no: "Нет", request: "Заявка", due: "Последний срок", opened: "Вскрыт", decided: "Решение", criteria: "Как выбираем", asked: "Кого приглашали", bids: "Конверты", seal: "печать", points: "баллов", part: "не все позиции", out: "отстранён", rate: "курс не известен", winner: "Выбран", nobody: "Никто", reason: "Причина", days: "дн.", events: "Что происходило", page: "стр." },
  en: { title: "Tender protocol", answers: "The answers", yes: "Yes", no: "No", request: "Request", due: "The last minute", opened: "Opened", decided: "Decision", criteria: "How we choose", asked: "Invited", bids: "Envelopes", seal: "seal", points: "points", part: "not every line", out: "disqualified", rate: "no rate", winner: "Chosen", nobody: "Nobody", reason: "Reason", days: "days", events: "What happened", page: "page" },
}
const sum = (value: number, currency: string, lang: Lang) => `${value.toLocaleString(lang === "en" ? "en-US" : "ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u202f/g, "\u00a0")} ${currency}`

export function tenderProtocol(card: TenderCard, lang: Lang, organization: string, zone: string): Uint8Array {
  const w = W[lang], moment = (iso: string) => formatDate(new Date(iso), lang, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: zone })
  const doc = new jsPDF({ unit: "mm", format: "a4" }), FONT = registerUnicodeFont(doc), width = doc.internal.pageSize.getWidth(), height = doc.internal.pageSize.getHeight(), left = 15
  let y = 20
  const say = (text: string, of: { size?: number; bold?: boolean; indent?: number; after?: number } = {}) => {
    const size = of.size ?? 9.5, step = size * 0.46, at = left + (of.indent ?? 0)
    doc.setFont(FONT, of.bold ? "bold" : "normal"); doc.setFontSize(size)
    for (const line of doc.splitTextToSize(text, width - left - at) as string[]) {
      if (y > height - 18) { doc.addPage(); y = 20; doc.setFont(FONT, of.bold ? "bold" : "normal"); doc.setFontSize(size) }
      doc.text(line, at, y); y += step
    }
    y += of.after ?? 1.2
  }
  /** A heading never stands alone at the foot of a page. */
  const part = (text: string) => { y += 3; if (y > height - 40) { doc.addPage(); y = 20 } say(text, { size: 12, bold: true, after: 2 }) }
  say(`${w.title} ${card.number}`, { size: 16, bold: true, after: 2 }); say(card.title, { size: 12, after: 2 })
  say([organization, `${w.request} ${card.request.number}`, `${w.due}: ${moment(card.dueAt)}`].join(" · "))
  if (card.openedAt) say(`${w.opened}: ${moment(card.openedAt)}${card.openedBy ? `, ${card.openedBy}` : ""}`)
  if (card.decidedAt) say(`${w.decided}: ${moment(card.decidedAt)}${card.decidedBy ? `, ${card.decidedBy}` : ""}`)
  say(`${w.criteria}: ${card.criteria.map((one) => `${one.name} ${one.weight}%`).join(", ")}`)
  part(w.asked); say(card.invites.map((one) => one.supplier.name).join(", "))
  if (card.bids.length) { part(w.bids); for (const bid of card.bids) say(`${bid.supplier}: ${moment(bid.sealedAt)}, ${w.seal} ${bid.seal}${bid.out ? ` · ${w.out}: ${bid.out.reason}` : ""}`) }
  if (card.asked.length && card.bids.length) { part(w.answers); for (const one of card.asked) { say(one.text, { bold: true }); for (const bid of card.bids) say(`${bid.supplier}: ${one.kind === "yes_no" && bid.answers[one.id] ? w[bid.answers[one.id]] : bid.answers[one.id] ?? "—"}`, { indent: 3 }) } }
  if (card.bids.length) for (const lot of card.lots) {
    part(lot.name)
    say(lot.items.map((item) => `${item.name} (${item.quantity}${item.unit ? ` ${item.unit}` : ""})`).join("; "), { after: 2 })
    for (const row of lot.rows) say(`${row.supplier}: ${sum(row.ownSum, row.currency, lang)}${row.sum !== null && row.currency !== card.currency ? ` = ${sum(row.sum, card.currency, lang)}` : ""}${row.leadTimeDays === null ? "" : `, ${row.leadTimeDays} ${w.days}`} · ${row.whyNot ? w[row.whyNot] : row.total === null ? "—" : `${row.total} ${w.points} (${card.criteria.map((one) => `${one.name} ${row.points[one.id] ?? "—"}`).join(", ")})`}`, { indent: 3 })
    if (lot.award) say(`${w.winner}: ${lot.award.supplier ?? w.nobody}${lot.award.reason ? `. ${w.reason}: ${lot.award.reason}` : ""}`, { bold: true, indent: 3 })
  }
  part(w.events)
  for (const one of [...card.events].reverse()) {
    const data = one.data ?? {}, more = [data.supplier, data.text, data.reason, data.number, data.seal && `${w.seal} ${data.seal}`, typeof data.dueAt === "string" && one.kind === "extended" ? moment(data.dueAt) : null].filter((value): value is string => typeof value === "string" && value !== "")
    say(`${moment(one.at)} · ${TENDER_EVENT_WORDS[lang][one.kind] ?? one.kind}${more.length ? `: ${more.join(" · ")}` : ""}${one.by ? ` (${one.by})` : ""}`)
  }
  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page++) { doc.setPage(page); doc.setFont(FONT, "normal"); doc.setFontSize(8); doc.text(`${card.number} · ${w.page} ${page} / ${pages}`, width - left, height - 8, { align: "right" }) }
  return new Uint8Array(doc.output("arraybuffer"))
}
