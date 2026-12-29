/** The letter that asks a supplier for their papers, or for one of them once more. Three languages. */
import { escapeHtml } from "@/lib/procurement/inquiry/letter"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"
import type { PaperKind } from "./rules"

export const PAPER_WORDS: Record<InquiryLang, Record<PaperKind, string>> = {
  az: { registration: "Dövlət qeydiyyatı şəhadətnaməsi", tax: "Vergi uçotu şəhadətnaməsi (VÖEN)", licence: "Lisenziya", certificate: "Keyfiyyət sertifikatı", bank: "Bank rekvizitləri", contract: "İmzalanmış müqavilə", other: "Sənəd" },
  ru: { registration: "Свидетельство о госрегистрации", tax: "Свидетельство о налоговом учёте (VÖEN)", licence: "Лицензия", certificate: "Сертификат качества", bank: "Банковские реквизиты", contract: "Подписанный договор", other: "Документ" },
  en: { registration: "Registration certificate", tax: "Tax registration certificate (VÖEN)", licence: "Licence", certificate: "Quality certificate", bank: "Bank details", contract: "Signed contract", other: "Document" },
}
export const paperName = (paper: { kind: PaperKind; name: string }, lang: InquiryLang) => paper.name || PAPER_WORDS[lang][paper.kind]

const WORDS: Record<InquiryLang, { subject: (buyer: string) => string; again: (paper: string) => string; hello: string; ask: (buyer: string) => string; back: (buyer: string, paper: string) => string; how: string; button: string; fallback: string }> = {
  az: { subject: (buyer) => `${buyer}: sənədlərinizi göndərin`, again: (paper) => `Sənədi yenidən göndərin: ${paper}`, hello: "Salam!", ask: (buyer) => `${buyer} sizinlə işləmək üçün bu sənədləri xahiş edir:`, back: (buyer, paper) => `${buyer} bu sənədi qəbul etmədi: ${paper}.`, how: "Şəklini çəkib və ya faylını birbaşa səhifəyə əlavə edin. Qeydiyyat lazım deyil.", button: "Sənədləri göndərim", fallback: "Düymə açılmırsa, bu linki brauzerə köçürün:" },
  ru: { subject: (buyer) => `${buyer}: пришлите ваши документы`, again: (paper) => `Пришлите документ заново: ${paper}`, hello: "Здравствуйте!", ask: (buyer) => `${buyer} просит эти документы, чтобы работать с вами:`, back: (buyer, paper) => `${buyer} не принял документ: ${paper}.`, how: "Сфотографируйте его или приложите файл прямо на странице. Регистрация не нужна.", button: "Отправить документы", fallback: "Если кнопка не открывается, скопируйте ссылку в браузер:" },
  en: { subject: (buyer) => `${buyer}: please send your papers`, again: (paper) => `Please send it once more: ${paper}`, hello: "Hello!", ask: (buyer) => `${buyer} asks for these papers to work with you:`, back: (buyer, paper) => `${buyer} did not accept this paper: ${paper}.`, how: "Take a photo or attach the file right on the page. No registration is needed.", button: "Send my papers", fallback: "If the button does not open, copy this link into your browser:" },
}

export function papersLetter(input: { lang: InquiryLang; buyer: string; person: string | null; link: string; papers: { kind: PaperKind; name: string }[]; refused: { kind: PaperKind; name: string; reason: string } | null }): { subject: string; html: string } {
  const w = WORDS[input.lang], link = escapeHtml(input.link), back = input.refused && paperName(input.refused, input.lang)
  const p = (text: string, style = "") => `<p style="margin:0 0 18px;${style}">${text}</p>`
  return {
    subject: back ? w.again(back) : w.subject(input.buyer),
    html: [
      `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#2a1c12;max-width:560px">`,
      p(w.hello),
      back ? p(escapeHtml(w.back(input.buyer, back))) + p(escapeHtml(input.refused!.reason), "padding:12px 16px;background:#f7f1ea;border-radius:12px")
        : p(escapeHtml(w.ask(input.buyer))) + `<ul style="margin:0 0 18px;padding-left:20px">${input.papers.map((one) => `<li>${escapeHtml(paperName(one, input.lang))}</li>`).join("")}</ul>`,
      p(escapeHtml(w.how)),
      p(`<a href="${link}" style="display:inline-block;padding:14px 24px;border-radius:12px;background:#C2410C;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(w.button)}</a>`),
      p(`${escapeHtml(w.fallback)}<br><a href="${link}" style="color:#C2410C">${link}</a>`, "font-size:13px;color:#6b625b"),
      p([input.person, input.buyer].filter((one): one is string => Boolean(one)).map(escapeHtml).join("<br>"), "font-size:14px"),
      `</div>`,
    ].join(""),
  }
}
