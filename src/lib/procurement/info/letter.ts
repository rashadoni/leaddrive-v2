/** The letter of an information request. It says that no price is asked for: a supplier answers such a letter sooner. */
import { escapeHtml } from "@/lib/procurement/inquiry/letter"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export interface InfoLetterInput { lang: InquiryLang; buyer: string; number: string; title: string; due: string; count: number; link: string; person: string | null; about: string | null; reminder?: boolean }
const SAY: Record<InquiryLang, { hello: string; subject: (o: InfoLetterInput) => string; lead: (o: InfoLetterInput) => string; how: string; button: string; fallback: string }> = {
  az: { hello: "Salam!", subject: (o) => (o.reminder ? `Xatırlatma: ${o.buyer} cavabınızı ${o.due} tarixinədək gözləyir` : `${o.buyer} sizdən məlumat istəyir: ${o.title}`), lead: (o) => (o.reminder ? `${o.buyer} «${o.title}» üzrə suallarına cavabınızı gözləyir. Son tarix: ${o.due}.` : `${o.buyer} satınalmaya hazırlaşır və «${o.title}» üzrə sizə bir neçə sual verir (sualların sayı: ${o.count}). Son tarix: ${o.due}.`), how: "Qiymət yazmaq lazım deyil. Cavabları səhifədə yazırsınız, qeydiyyat tələb olunmur.", button: "Suallara cavab ver", fallback: "Düymə açılmırsa, bu linki brauzerə köçürün:" },
  ru: { hello: "Здравствуйте!", subject: (o) => (o.reminder ? `Напоминание: ${o.buyer} ждёт ваш ответ до ${o.due}` : `${o.buyer} просит информацию: ${o.title}`), lead: (o) => (o.reminder ? `${o.buyer} ждёт ваши ответы на вопросы по теме «${o.title}». Последний срок: ${o.due}.` : `${o.buyer} готовится к закупке и задаёт вам несколько вопросов по теме «${o.title}» (вопросов: ${o.count}). Последний срок: ${o.due}.`), how: "Цену писать не нужно. Ответы пишутся прямо на странице, регистрация не нужна.", button: "Ответить на вопросы", fallback: "Если кнопка не открывается, скопируйте эту ссылку в браузер:" },
  en: { hello: "Hello!", subject: (o) => (o.reminder ? `Reminder: ${o.buyer} waits for your answer by ${o.due}` : `${o.buyer} asks for information: ${o.title}`), lead: (o) => (o.reminder ? `${o.buyer} is waiting for your answers about “${o.title}”. The last day is ${o.due}.` : `${o.buyer} is preparing a purchase and asks you a few questions about “${o.title}” (questions: ${o.count}). The last day is ${o.due}.`), how: "No price is needed. You write the answers right on the page, without registration.", button: "Answer the questions", fallback: "If the button does not open, copy this link into your browser:" },
}
export function infoLetter(input: InfoLetterInput): { subject: string; html: string } {
  const w = SAY[input.lang], link = escapeHtml(input.link), p = (text: string, style = "") => `<p style="margin:0 0 18px;${style}">${text}</p>`
  return { subject: w.subject(input), html: [
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#2a1c12;max-width:560px">`, p(w.hello), p(escapeHtml(w.lead(input))),
    input.about && !input.reminder ? p(escapeHtml(input.about).replace(/\n/g, "<br>"), "padding:12px 16px;background:#f7f1ea;border-radius:12px") : "", p(escapeHtml(w.how)),
    p(`<a href="${link}" style="display:inline-block;padding:14px 24px;border-radius:12px;background:#C2410C;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(w.button)}</a>`),
    p(`${escapeHtml(w.fallback)}<br><a href="${link}" style="color:#C2410C">${link}</a>`, "font-size:13px;color:#6b625b"), p([input.person, input.buyer].filter((one): one is string => Boolean(one)).map(escapeHtml).join("<br>"), "font-size:14px"), `</div>`,
  ].join("") }
}
