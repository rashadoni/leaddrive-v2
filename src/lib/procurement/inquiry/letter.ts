/** The letter that asks a supplier for prices, its reminder, and the words a person sends in WhatsApp themself. Three languages, no price and no customer in it. */
import type { InquiryLang } from "./rules"

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

interface Input { lang: InquiryLang; buyer: string; number: string; due: string; count: number; link: string; message: string | null; person: string | null; reminder?: boolean }

const WORDS: Record<InquiryLang, {
  subject: (buyer: string, number: string) => string
  again: (buyer: string, due: string) => string
  hello: string
  ask: (buyer: string, count: number, due: string) => string
  askAgain: (buyer: string, due: string) => string
  how: string
  button: string
  fallback: string
}> = {
  az: {
    subject: (buyer, number) => `${buyer}: qiymət təklifi xahiş edirik (${number})`,
    again: (buyer, due) => `Xatırlatma: ${buyer} qiymətinizi ${due} tarixinədək gözləyir`,
    hello: "Salam!",
    ask: (buyer, count, due) => `${buyer} sizdən ${count} mövqe üzrə qiymət təklifi xahiş edir. Cavab son tarix: ${due}.`,
    askAgain: (buyer, due) => `${buyer} hələ də qiymət təklifinizi gözləyir. Cavab son tarix: ${due}.`,
    how: "Qiymətləri birbaşa səhifədə yaza bilərsiniz. Qeydiyyat lazım deyil.",
    button: "Qiymətimi yazım",
    fallback: "Düymə açılmırsa, bu linki brauzerə köçürün:",
  },
  ru: {
    subject: (buyer, number) => `${buyer}: просим прислать цены (${number})`,
    again: (buyer, due) => `Напоминание: ${buyer} ждёт ваши цены до ${due}`,
    hello: "Здравствуйте!",
    ask: (buyer, count, due) => `${buyer} просит вас назвать цены. Позиций: ${count}. Ответить нужно до ${due}.`,
    askAgain: (buyer, due) => `${buyer} всё ещё ждёт ваши цены. Ответить нужно до ${due}.`,
    how: "Цены можно вписать прямо на странице. Регистрация не нужна.",
    button: "Вписать цены",
    fallback: "Если кнопка не открывается, скопируйте ссылку в браузер:",
  },
  en: {
    subject: (buyer, number) => `${buyer}: please quote your prices (${number})`,
    again: (buyer, due) => `Reminder: ${buyer} is waiting for your prices until ${due}`,
    hello: "Hello!",
    ask: (buyer, count, due) => `${buyer} asks you to quote your prices. Lines: ${count}. Please answer by ${due}.`,
    askAgain: (buyer, due) => `${buyer} is still waiting for your prices. Please answer by ${due}.`,
    how: "You can write the prices right on the page. No registration is needed.",
    button: "Write my prices",
    fallback: "If the button does not open, copy this link into your browser:",
  },
}

export function inquiryLetter(input: Input): { subject: string; html: string } {
  const w = WORDS[input.lang], link = escapeHtml(input.link)
  const lead = input.reminder ? w.askAgain(input.buyer, input.due) : w.ask(input.buyer, input.count, input.due)
  const p = (text: string, style = "") => `<p style="margin:0 0 18px;${style}">${text}</p>`
  return {
    subject: input.reminder ? w.again(input.buyer, input.due) : w.subject(input.buyer, input.number),
    html: [
      `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#2a1c12;max-width:560px">`,
      p(w.hello), p(escapeHtml(lead)),
      input.message ? p(escapeHtml(input.message).replace(/\n/g, "<br>"), "padding:12px 16px;background:#f7f1ea;border-radius:12px") : "",
      p(escapeHtml(w.how)),
      p(`<a href="${link}" style="display:inline-block;padding:14px 24px;border-radius:12px;background:#C2410C;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(w.button)}</a>`),
      p(`${escapeHtml(w.fallback)}<br><a href="${link}" style="color:#C2410C">${link}</a>`, "font-size:13px;color:#6b625b"),
      p([input.person, input.buyer].filter((one): one is string => Boolean(one)).map(escapeHtml).join("<br>"), "font-size:14px"),
      `</div>`,
    ].join(""),
  }
}

/** For «WhatsApp ilə göndər»: the person's own WhatsApp opens with this. */
export function inquiryMessage(input: Pick<Input, "lang" | "buyer" | "due" | "count" | "link">): string {
  const w = WORDS[input.lang]
  return [w.hello, w.ask(input.buyer, input.count, input.due), w.how, input.link].join("\n")
}
