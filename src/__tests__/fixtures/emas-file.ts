/** «Qüvvədə olan əmək müqavilələri» as its page names the columns (read on 2027-01-02). The people in it are invented by each test. */
import ExcelJS from "exceljs"

export const EMAS_HEAD = ["№", "Müqavilənin növü", "Sənədin nömrəsi", "Sənədin tipi", "Daxilolma tarixi", "Müqavilənin statusu", "FİN", "Seriya nömrəsi", "ssn", "Doğum tarixi", "Tam adı", "İşçinin aylıq əmək haqqı", "Vəzifənin adı", "Əsas müqavilənin başlama tarixi",
  "Müqavilənin bağlanma tarixi", "İşçinin işə başlama tarixi", "Müqavilənin bitmə tarixi", "Etibarlılıq statusu", "Struktur bölmə", "İş yeri: əsas və ya əlavə", "İş rejimi", "Məzuniyyət günlərinin sayı (Ümumi)", "Əlavə məzuniyyət günlərinin sayı"]

export async function emasBook(rows: Array<Record<string, unknown>>, options: { titles?: number; head?: string[] } = {}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet("Report"), head = options.head ?? EMAS_HEAD
  for (let at = 0; at < (options.titles ?? 0); at += 1) sheet.addRow(["Qüvvədə olan əmək müqavilələri"])
  sheet.addRow(head)
  for (const row of rows) sheet.addRow(head.map((name) => row[name] ?? null))
  return Buffer.from(await workbook.xlsx.writeBuffer())
}
