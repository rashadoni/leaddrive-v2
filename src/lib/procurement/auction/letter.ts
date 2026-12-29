/** The letters of an auction: the invitation with its hour, and the result. Three languages. */
import { escapeHtml } from "@/lib/procurement/inquiry/letter"
import type { InquiryLang } from "@/lib/procurement/inquiry/rules"

export type AuctionLetterKind = "invite" | "remind" | "won" | "lost" | "cancelled"
interface Input { lang: InquiryLang; buyer: string; number: string; title: string; start: string; end: string; link: string; person: string | null; message?: string | null; reason?: string | null }
const SAY: Record<InquiryLang, (kind: AuctionLetterKind, o: Input) => { subject: string; lines: string[]; button: string }> = {
  az: (kind, o) => ({
    invite: { subject: `${o.buyer} sizi auksiona dəvət edir: ${o.start}`, lines: [`${o.buyer} «${o.title}» alışı üçün auksion keçirir.`, `Başlayır: ${o.start}. Bitir: ${o.end}.`, "Ən aşağı qiyməti görəcəksiniz, kimin olduğunu yox. Öz qiymətinizi bir düymə ilə endirə bilərsiniz. Qeydiyyat lazım deyil."], button: "Auksionu aç" },
    remind: { subject: `Xatırlatma: ${o.number} auksionu, ${o.start}`, lines: [`«${o.title}» auksionu: ${o.start} – ${o.end}.`], button: "Auksionu aç" },
    won: { subject: `${o.number}: siz seçildiniz`, lines: [`«${o.title}» auksionunda sizin qiymət seçildi. Sifariş ayrıca məktubla gələcək.`], button: "Nəticəyə bax" },
    lost: { subject: `${o.number}: auksionun nəticəsi`, lines: [`«${o.title}» auksionunda başqa qiymət seçildi. İştirakınız üçün təşəkkür edirik.`], button: "Nəticəyə bax" },
    cancelled: { subject: `${o.number} auksionu ləğv edildi`, lines: [`${o.buyer} «${o.title}» auksionunu ləğv etdi.`, o.reason ? `Səbəb: ${o.reason}` : ""], button: "Auksionu aç" },
  })[kind],
  ru: (kind, o) => ({
    invite: { subject: `${o.buyer} приглашает на аукцион: ${o.start}`, lines: [`${o.buyer} проводит аукцион на закупку «${o.title}».`, `Начало: ${o.start}. Конец: ${o.end}.`, "Вы увидите самую низкую цену, но не чья она. Свою цену можно снизить одной кнопкой. Регистрация не нужна."], button: "Открыть аукцион" },
    remind: { subject: `Напоминание: аукцион ${o.number}, ${o.start}`, lines: [`Аукцион «${o.title}»: ${o.start} – ${o.end}.`], button: "Открыть аукцион" },
    won: { subject: `${o.number}: выбрали вас`, lines: [`На аукционе «${o.title}» выбрана ваша цена. Заказ придёт отдельным письмом.`], button: "Посмотреть итог" },
    lost: { subject: `${o.number}: итог аукциона`, lines: [`На аукционе «${o.title}» выбрана другая цена. Спасибо за участие.`], button: "Посмотреть итог" },
    cancelled: { subject: `Аукцион ${o.number} отменён`, lines: [`${o.buyer} отменяет аукцион «${o.title}».`, o.reason ? `Причина: ${o.reason}` : ""], button: "Открыть аукцион" },
  })[kind],
  en: (kind, o) => ({
    invite: { subject: `${o.buyer} invites you to an auction: ${o.start}`, lines: [`${o.buyer} holds an auction for “${o.title}”.`, `Starts: ${o.start}. Ends: ${o.end}.`, "You will see the lowest price, but not whose it is. You can lower your own with one press. No registration is needed."], button: "Open the auction" },
    remind: { subject: `Reminder: auction ${o.number}, ${o.start}`, lines: [`The auction “${o.title}”: ${o.start} – ${o.end}.`], button: "Open the auction" },
    won: { subject: `${o.number}: you are chosen`, lines: [`Your price is chosen in the auction “${o.title}”. The order comes in a letter of its own.`], button: "See the result" },
    lost: { subject: `${o.number}: the result of the auction`, lines: [`Another price was chosen in the auction “${o.title}”. Thank you for taking part.`], button: "See the result" },
    cancelled: { subject: `Auction ${o.number} is cancelled`, lines: [`${o.buyer} has cancelled the auction “${o.title}”.`, o.reason ? `The reason: ${o.reason}` : ""], button: "Open the auction" },
  })[kind],
}
const HELLO: Record<InquiryLang, string> = { az: "Salam!", ru: "Здравствуйте!", en: "Hello!" }
export function auctionLetter(kind: AuctionLetterKind, of: Input): { subject: string; html: string } {
  const said = SAY[of.lang](kind, of), link = escapeHtml(of.link), p = (text: string, style = "") => `<p style="margin:0 0 18px;${style}">${text}</p>`
  return {
    subject: said.subject,
    html: [`<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#2a1c12;max-width:560px">`, p(HELLO[of.lang]), ...said.lines.filter(Boolean).map((line) => p(escapeHtml(line))),
      of.message ? p(escapeHtml(of.message).replace(/\n/g, "<br>"), "padding:12px 16px;background:#f7f1ea;border-radius:12px") : "",
      p(`<a href="${link}" style="display:inline-block;padding:14px 24px;border-radius:12px;background:#C2410C;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(said.button)}</a>`), p(`<a href="${link}" style="color:#C2410C">${link}</a>`, "font-size:13px;color:#6b625b"),
      p([of.person, of.buyer].filter((one): one is string => Boolean(one)).map(escapeHtml).join("<br>"), "font-size:14px"), `</div>`].join(""),
  }
}
