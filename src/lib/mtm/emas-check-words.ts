/**
 * How a sum, a day and a line of «ƏMAS-da özünüz edin» are written — one wording for the screen and for the file HR keep
 * open beside the portal. The lines are here and not in the messages because the file is made on the server.
 */
import type { EmasQuestionKind, EmasTodo } from "@/lib/mtm/emas-check"
import { payText } from "@/lib/mtm/positions"

export const emasMoney = (cents: number, locale: string) => `${payText(cents, locale).replace(/[.,]00$/, "")} ₼`
export const emasDay = (day: string) => day.split("-").reverse().join(".")
export function emasValue(kind: string, value: string | number | null, locale: string): string {
  if (value === null) return ""
  return kind === "pay" ? emasMoney(Number(value), locale) : kind === "hired" || kind === "left" ? emasDay(String(value)) : String(value)
}

type Lang = "az" | "ru" | "en"
type Lines = Record<"emas", Partial<Record<EmasQuestionKind, string>>> & Record<"card", Partial<Record<EmasQuestionKind, string>>>
const LINES: Record<Lang, Lines> = {
  az: {
    emas: { left: "ƏMAS-da xitam əmrini imzalayın", missing: "ƏMAS-da əmək müqaviləsi bağlayın", pay: "ƏMAS-da əmək haqqını {value} edin", position: "ƏMAS-da vəzifəni «{value}» edin", leave: "ƏMAS-da məzuniyyəti {value} gün edin", hired: "ƏMAS-da işə başlama tarixini {value} edin" },
    card: { left: "Kartını açıb işə qaytarın", hired: "Kartda işə qəbul tarixini {value} edin" },
  },
  ru: {
    emas: { left: "В ƏMAS подпишите приказ о прекращении договора", missing: "В ƏMAS заключите трудовой договор", pay: "В ƏMAS исправьте оклад на {value}", position: "В ƏMAS исправьте должность на «{value}»", leave: "В ƏMAS исправьте отпуск, дней в году: {value}", hired: "В ƏMAS исправьте дату начала работы на {value}" },
    card: { left: "Откройте карточку и верните на работу", hired: "В карточке исправьте дату приёма на {value}" },
  },
  en: {
    emas: { left: "In ƏMAS, sign the order ending the contract", missing: "In ƏMAS, make a labour contract", pay: "In ƏMAS, correct the salary to {value}", position: "In ƏMAS, correct the position to “{value}”", leave: "In ƏMAS, correct the leave, days a year: {value}", hired: "In ƏMAS, correct the first working day to {value}" },
    card: { left: "Open the card and take them back to work", hired: "On the card, correct the hire date to {value}" },
  },
}
export const emasLang = (locale: string | null | undefined): Lang => (locale === "ru" || locale === "en" ? locale : "az")
export const emasTodoLine = (one: EmasTodo, locale: string) => (LINES[emasLang(locale)][one.where][one.kind] ?? "").replace("{value}", emasValue(one.kind, one.value, locale))
export const EMAS_TODO_COLUMNS: Record<Lang, [string, string]> = { az: ["Əməkdaş", "Nə etməli"], ru: ["Сотрудник", "Что сделать"], en: ["Employee", "What to do"] }
