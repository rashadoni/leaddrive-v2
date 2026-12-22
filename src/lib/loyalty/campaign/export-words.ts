/** Receipt campaigns — the words of the Excel file, in the language of whoever downloads it. */
import type { ExportWords } from "./admin"

const REASONS: Record<string, [string, string, string]> = {
  duplicate: ["Təkrar qəbz", "Повторный чек", "Duplicate receipt"],
  day_out: ["Tarix kampaniya müddətində deyil", "Дата вне сроков акции", "Date outside the campaign"],
  too_few: ["Kampaniya məhsulu çatmır", "Мало товаров акции", "Too few campaign products"],
  unreadable: ["Qəbz oxunmur", "Чек не читается", "Receipt unreadable"],
  fake: ["Saxta şübhəsi", "Подозрение на подделку", "Suspected fake"],
  not_read: ["Avtomatik oxunmayıb", "Не прочитан автоматически", "Not read automatically"],
  handwritten: ["Əl ilə yazılıb", "Написан от руки", "Handwritten"],
  no_day: ["Tarix oxunmur", "Дата не читается", "Date unreadable"],
  no_number: ["Qəbz nömrəsi oxunmur", "Номер чека не читается", "Receipt number unreadable"],
  product_unsure: ["Məhsulun adı dəqiq deyil", "Название товара не распознано", "Product name uncertain"],
  many_numbers: ["Bir telefondan bir neçə nömrə", "Несколько номеров с одного телефона", "Several numbers from one phone"],
}

const pick = (locale: string, words: [string, string, string]) => words[locale === "ru" ? 1 : locale === "en" ? 2 : 0]

export function exportWords(locale: string): ExportWords {
  const w = (az: string, ru: string, en: string) => pick(locale, [az, ru, en])
  return {
    receipts: w("Qəbzlər", "Чеки", "Receipts"),
    winners: w("Qaliblər", "Победители", "Winners"),
    participants: w("İştirakçılar", "Участники", "Participants"),
    columns: {
      at: w("Göndərilib", "Отправлен", "Sent"),
      phone: w("Nömrə", "Номер", "Number"),
      store: w("Mağaza", "Магазин", "Store"),
      status: w("Vəziyyət", "Состояние", "Status"),
      reason: w("Səbəb", "Причина", "Reason"),
      day: w("Qəbzin tarixi", "Дата чека", "Receipt date"),
      total: w("Məbləğ", "Сумма", "Total"),
      fiscalId: w("Fiskal ID", "Фискальный ID", "Fiscal ID"),
      found: w("Kampaniya məhsulu", "Товаров акции", "Campaign products"),
      result: w("Nəticə", "Результат", "Result"),
      prize: w("Hədiyyə", "Приз", "Prize"),
      code: w("Kod", "Код", "Code"),
      handedAt: w("Təhvil verilib", "Выдан", "Handed over"),
      handedBy: w("Kim verib", "Кто выдал", "Handed over by"),
      reviewedBy: w("Kim yoxlayıb", "Кто проверил", "Reviewed by"),
      sent: w("Göndərdiyi qəbz", "Отправил чеков", "Receipts sent"),
      accepted: w("Təsdiqlənib", "Принято", "Accepted"),
      won: w("Qazandığı hədiyyə", "Выиграл призов", "Prizes won"),
    },
    status: { review: w("Yoxlanılır", "На проверке", "In review"), approved: w("Təsdiqlənib", "Принят", "Accepted"), rejected: w("Rədd edilib", "Отклонён", "Rejected") },
    result: { won: w("Hədiyyə qazanıb", "Выиграл приз", "Won"), lost: w("Hədiyyə çıxmayıb", "Без приза", "No prize") },
    reason: (code) => (REASONS[code] ? pick(locale, REASONS[code]) : code),
  }
}
