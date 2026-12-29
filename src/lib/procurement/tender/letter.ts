/** The letters of a tender. Three languages; who else takes part, how many and for what sum is in none of them. */
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"
import { escapeHtml } from "@/lib/procurement/inquiry/letter"

export type TenderLetterKind = "invite" | "remind" | "receipt" | "news" | "extended" | "won" | "lost" | "withdrawn" | "cancelled"
export interface TenderLetterInput { lang: InquiryLang; buyer: string; number: string; title: string; due: string; link: string; person: string | null; message?: string | null; seal?: string; when?: string; lots?: readonly string[]; pause?: string | null; reason?: string | null }
type Said = { subject: string; lines: string[]; button: string }

const SAY: Record<InquiryLang, (kind: TenderLetterKind, of: TenderLetterInput) => Said> = {
  az: (kind, o) => ({
    invite: { subject: `${o.buyer}: tenderə dəvət ${o.number}`, lines: [`${o.buyer} sizi «${o.title}» tenderinə dəvət edir. Son tarix: ${o.due}.`, "Qiymətiniz möhürlənir: son tarixədək onu heç kim görmür, alıcı da. Qeydiyyat lazım deyil."], button: "Tenderi aç" },
    remind: { subject: `Xatırlatma: ${o.number} tenderi ${o.due} bitir`, lines: [`«${o.title}» tenderində sizin cavabınız hələ yoxdur. Son tarix: ${o.due}.`], button: "Tenderi aç" },
    receipt: { subject: `${o.number}: qiymətiniz qəbul edildi`, lines: [`«${o.title}» tenderi üzrə qiymətiniz ${o.when} qəbul edildi və möhürləndi.`, `Möhürün nömrəsi: ${o.seal}. Tender açılanda protokolda eyni nömrə olmalıdır.`, "Bunu siz göndərməmisinizsə, dərhal alıcı ilə əlaqə saxlayın."], button: "Tenderi aç" },
    news: { subject: `${o.number} tenderində yeni məlumat`, lines: [`«${o.title}» tenderində bütün iştirakçılar üçün yeni məlumat var.`], button: "Oxu" },
    extended: { subject: `${o.number} tenderinin müddəti uzadıldı: ${o.due}`, lines: [`«${o.title}» tenderinin yeni son tarixi: ${o.due}.`], button: "Tenderi aç" },
    won: { subject: `${o.number}: siz seçildiniz`, lines: [`«${o.title}» tenderində siz seçildiniz: ${(o.lots ?? []).join(", ")}.`, o.pause ? `Qərar ${o.pause} tarixindən sonra qüvvəyə minir. Sifariş ondan sonra gələcək.` : "Sifariş ayrıca məktubla gələcək."], button: "Nəticəyə bax" },
    lost: { subject: `${o.number}: tenderin nəticəsi`, lines: [`«${o.title}» tenderində başqa təklif seçildi. İştirakınız üçün təşəkkür edirik.`, o.pause ? `Sualınız varsa, ${o.pause} tarixinədək yazın.` : ""], button: "Nəticəyə bax" },
    withdrawn: { subject: `${o.number}: qərar geri götürüldü`, lines: [`«${o.title}» tenderinin nəticəsi haqqında əvvəlki məktub qüvvədən düşdü. Yeni qərar olanda yazacağıq.`], button: "Tenderi aç" },
    cancelled: { subject: `${o.number} tenderi ləğv edildi`, lines: [`${o.buyer} «${o.title}» tenderini ləğv etdi.`, o.reason ? `Səbəb: ${o.reason}` : ""], button: "Tenderi aç" },
  })[kind],
  ru: (kind, o) => ({
    invite: { subject: `${o.buyer}: приглашение в тендер ${o.number}`, lines: [`${o.buyer} приглашает вас в тендер «${o.title}». Ответить нужно до ${o.due}.`, "Ваша цена запечатывается: до этого дня её не видит никто, и покупатель тоже. Регистрация не нужна."], button: "Открыть тендер" },
    remind: { subject: `Напоминание: тендер ${o.number} заканчивается ${o.due}`, lines: [`В тендере «${o.title}» вашего ответа ещё нет. Последний день: ${o.due}.`], button: "Открыть тендер" },
    receipt: { subject: `${o.number}: ваша цена принята`, lines: [`Ваша цена в тендере «${o.title}» принята ${o.when} и запечатана.`, `Номер печати: ${o.seal}. При вскрытии в протоколе должен стоять этот же номер.`, "Если это отправили не вы, сразу свяжитесь с покупателем."], button: "Открыть тендер" },
    news: { subject: `Новое в тендере ${o.number}`, lines: [`В тендере «${o.title}» есть новое для всех участников.`], button: "Прочитать" },
    extended: { subject: `Срок тендера ${o.number} продлён: ${o.due}`, lines: [`Новый последний день тендера «${o.title}»: ${o.due}.`], button: "Открыть тендер" },
    won: { subject: `${o.number}: выбрали вас`, lines: [`В тендере «${o.title}» выбрали вас: ${(o.lots ?? []).join(", ")}.`, o.pause ? `Решение вступает в силу после ${o.pause}. Заказ придёт после этого дня.` : "Заказ придёт отдельным письмом."], button: "Посмотреть итог" },
    lost: { subject: `${o.number}: итог тендера`, lines: [`В тендере «${o.title}» выбрано другое предложение. Спасибо за участие.`, o.pause ? `Если есть вопросы, напишите до ${o.pause}.` : ""], button: "Посмотреть итог" },
    withdrawn: { subject: `${o.number}: решение отозвано`, lines: [`Прежнее письмо об итоге тендера «${o.title}» больше не действует. О новом решении напишем.`], button: "Открыть тендер" },
    cancelled: { subject: `Тендер ${o.number} отменён`, lines: [`${o.buyer} отменяет тендер «${o.title}».`, o.reason ? `Причина: ${o.reason}` : ""], button: "Открыть тендер" },
  })[kind],
  en: (kind, o) => ({
    invite: { subject: `${o.buyer}: invitation to tender ${o.number}`, lines: [`${o.buyer} invites you to the tender “${o.title}”. Please answer by ${o.due}.`, "Your price is sealed: nobody sees it before that day, the buyer included. No registration is needed."], button: "Open the tender" },
    remind: { subject: `Reminder: tender ${o.number} ends on ${o.due}`, lines: [`Your answer to the tender “${o.title}” is not here yet. The last day is ${o.due}.`], button: "Open the tender" },
    receipt: { subject: `${o.number}: your price is received`, lines: [`Your price in the tender “${o.title}” was received on ${o.when} and sealed.`, `The number of the seal: ${o.seal}. The protocol of the opening must show the same number.`, "If it was not you who sent it, contact the buyer at once."], button: "Open the tender" },
    news: { subject: `News in tender ${o.number}`, lines: [`There is news for every participant of the tender “${o.title}”.`], button: "Read it" },
    extended: { subject: `Tender ${o.number} is extended: ${o.due}`, lines: [`The new last day of the tender “${o.title}” is ${o.due}.`], button: "Open the tender" },
    won: { subject: `${o.number}: you are chosen`, lines: [`You are chosen in the tender “${o.title}”: ${(o.lots ?? []).join(", ")}.`, o.pause ? `The decision takes effect after ${o.pause}. The order comes after that day.` : "The order comes in a letter of its own."], button: "See the result" },
    lost: { subject: `${o.number}: the result of the tender`, lines: [`Another offer was chosen in the tender “${o.title}”. Thank you for taking part.`, o.pause ? `If you have questions, write by ${o.pause}.` : ""], button: "See the result" },
    withdrawn: { subject: `${o.number}: the decision is withdrawn`, lines: [`The earlier letter about the result of the tender “${o.title}” is no longer valid. We will write about the new decision.`], button: "Open the tender" },
    cancelled: { subject: `Tender ${o.number} is cancelled`, lines: [`${o.buyer} has cancelled the tender “${o.title}”.`, o.reason ? `The reason: ${o.reason}` : ""], button: "Open the tender" },
  })[kind],
}
const HELLO: Record<InquiryLang, string> = { az: "Salam!", ru: "Здравствуйте!", en: "Hello!" }

export function tenderLetter(kind: TenderLetterKind, of: TenderLetterInput): { subject: string; html: string } {
  const said = SAY[of.lang](kind, of), link = escapeHtml(of.link), p = (text: string, style = "") => `<p style="margin:0 0 18px;${style}">${text}</p>`
  return {
    subject: said.subject,
    html: [
      `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#2a1c12;max-width:560px">`, p(HELLO[of.lang]),
      ...said.lines.filter(Boolean).map((line) => p(escapeHtml(line))),
      of.message ? p(escapeHtml(of.message).replace(/\n/g, "<br>"), "padding:12px 16px;background:#f7f1ea;border-radius:12px") : "",
      p(`<a href="${link}" style="display:inline-block;padding:14px 24px;border-radius:12px;background:#C2410C;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(said.button)}</a>`),
      p(`<a href="${link}" style="color:#C2410C">${link}</a>`, "font-size:13px;color:#6b625b"),
      p([of.person, of.buyer].filter((one): one is string => Boolean(one)).map(escapeHtml).join("<br>"), "font-size:14px"), `</div>`,
    ].join(""),
  }
}
