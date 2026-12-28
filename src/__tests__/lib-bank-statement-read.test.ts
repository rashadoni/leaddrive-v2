// A bank statement read from each kind of file a bank hands out (owner 2026-12-15, «Да, начни»): MT940, the 1C exchange
// file in its own code page, and the Excel or CSV table with the bank's name and balances above the header. What the
// CRM then does with the lines is bank-statements-postgres.test.ts.
import { describe, it, expect } from "vitest"
import ExcelJS from "exceljs"
import { lineKeys } from "@/lib/finance/bank-statement/line-key"
import { bankDay, bankNumber, type StatementLine } from "@/lib/finance/bank-statement/model"
import { guessColumns, roleOfHeader } from "@/lib/finance/bank-statement/columns"
import { readStatementFile } from "@/lib/finance/bank-statement/read"

const ours = "AZ21NABZ00000000137010001944"
const theirs = "AZ77AIIB33070019440100111111"

describe("sums and days as banks print them", () => {
  it("reads a sum written any of the usual ways", () => {
    expect(["1 234,56", "1,234.56", "1.234,56", "1234.5", "1 500", "1,500", "1.500", "-250,00", "(250.00)", "250-", "0,30", "AZN 12.00", "12,00 ₼"].map(bankNumber))
      .toEqual(["1234.56", "1234.56", "1234.56", "1234.5", "1500", "1500", "1500", "-250", "-250", "-250", "0.3", "12", "12"])
    expect(["", "abc", "1.2.3,4,5x", "—"].map(bankNumber)).toEqual([null, null, null, null])
  })

  it("reads a day day-first, and turns it round only when it must", () => {
    expect(["05.12.2026", "5/12/26", "2026-12-05", "20261205", "2026-12-05T00:00:00.000Z", "12/25/2026", "05.12.2026 14:30"].map(bankDay))
      .toEqual(["2026-12-05", "2026-12-05", "2026-12-05", "2026-12-05", "2026-12-05", "2026-12-25", "2026-12-05"])
    expect(["31.02.2026", "Cəmi", "", "13.13.2026"].map(bankDay)).toEqual([null, null, null, null])
  })

  it("tells the same movement twice in one file apart, and the same file twice not", () => {
    const line: StatementLine = { bookedAt: "2026-12-05", direction: "out", amount: "1.2", counterpartyName: null, counterpartyTaxId: null, counterpartyAccount: null, purpose: "Komissiya", bankReference: null }
    const keys = lineKeys(ours, [line, { ...line }, { ...line, amount: "1.3" }])
    expect(new Set(keys).size).toBe(3)
    expect(lineKeys(ours, [line, { ...line }])).toEqual(keys.slice(0, 2))
  })
})

describe("the header of a bank's table", () => {
  it("knows the columns in the three languages", () => {
    expect(["Tarix", "Mədaxil", "Məxaric", "Qarşı tərəf", "VÖEN", "Təyinat", "Sənəd №", "Valyuta tarixi", "Qalıq"].map(roleOfHeader))
      .toEqual(["date", "credit", "debit", "counterparty", "taxId", "purpose", "reference", "date", null])
    expect(guessColumns(["Дата", "Дебет", "Кредит", "Контрагент", "ИНН", "Счёт контрагента", "Назначение платежа", "Остаток"]))
      .toEqual({ date: 0, debit: 1, credit: 2, counterparty: 3, taxId: 4, account: 5, purpose: 6 })
    expect(guessColumns(["Date", "Description", "Amount", "Currency", "Balance"])).toEqual({ date: 0, purpose: 1, amount: 2 })
  })
})

describe("files", () => {
  it("reads MT940, several days in one file", async () => {
    const text = [
      ":20:STMT1", `:25:NABZAZ2X/${ours}`, ":28C:1/1", ":60F:C261201AZN10000,00",
      ":61:2612011201C1500,00NTRFINV-2026-00012//B1", ":86:/NAME/Nümunə MMC/IBAN/" + theirs + "/REMI/INV-2026-00012 üzrə ödəniş VÖEN 1234567890",
      ":61:2612011201D2,50NCHGNONREF", ":86:Hesabın xidmət haqqı", ":62F:C261201AZN11497,50", "-",
      ":20:STMT2", `:25:NABZAZ2X/${ours}`, ":60F:C261201AZN11497,50",
      ":61:2612031203D497,50NTRF15//B2", ":86:?20Hesab 15 üzrə?31" + theirs + "?32Azercell", ":62F:C261203AZN11000,00",
    ].join("\r\n")
    const read = await readStatementFile({ fileName: "vypiska.sta", bytes: Buffer.from(text) })
    expect(read.kind).toBe("read")
    if (read.kind !== "read") return
    expect(read.statement).toMatchObject({ format: "mt940", account: ours, currency: "AZN", openingBalance: "10000", closingBalance: "11000", periodFrom: "2026-12-01", periodTo: "2026-12-03" })
    expect(read.statement.lines).toEqual([
      { bookedAt: "2026-12-01", direction: "in", amount: "1500", counterpartyName: "Nümunə MMC", counterpartyAccount: theirs, counterpartyTaxId: "1234567890", purpose: "INV-2026-00012 üzrə ödəniş VÖEN 1234567890", bankReference: "B1" },
      { bookedAt: "2026-12-01", direction: "out", amount: "2.5", counterpartyName: null, counterpartyAccount: null, counterpartyTaxId: null, purpose: "Hesabın xidmət haqqı", bankReference: null },
      { bookedAt: "2026-12-03", direction: "out", amount: "497.5", counterpartyName: "Azercell", counterpartyAccount: theirs, counterpartyTaxId: null, purpose: "Hesab 15 üzrə", bankReference: "B2" },
    ])
  })

  it("reads the 1C exchange file in its Windows code page", async () => {
    const text = [
      "1CClientBankExchange", "ВерсияФормата=1.03", "Кодировка=Windows", "ДатаНачала=01.12.2026", "ДатаКонца=14.12.2026", `РасчСчет=${ours}`,
      "СекцияРасчСчет", "ДатаНачала=01.12.2026", "ДатаКонца=14.12.2026", `РасчСчет=${ours}`, "НачальныйОстаток=100.00", "КонечныйОстаток=1050.00", "КонецРасчСчет",
      "СекцияДокумент=Платежное поручение", "Номер=44", "Дата=02.12.2026", "Сумма=1000.00", `ПлательщикСчет=${theirs}`, "Плательщик=ООО Ромашка", "ПлательщикИНН=1234567890",
      `ПолучательСчет=${ours}`, "Получатель=Мы", "ДатаПоступило=03.12.2026", "НазначениеПлатежа=Оплата по счёту INV-7", "КонецДокумента",
      "СекцияДокумент=Платежное поручение", "Номер=9", "Дата=04.12.2026", "Сумма=50", `ПлательщикСчет=${ours}`, "Плательщик=Мы",
      `ПолучательСчет=${theirs}`, "Получатель1=Azercell Telekom", "ПолучательИНН=9900000000", "ДатаСписано=04.12.2026", "НазначениеПлатежа=Связь", "КонецДокумента", "КонецФайла",
    ].join("\r\n")
    const bytes = Buffer.from(new Uint8Array([...text].map((ch) => {
      const code = ch.charCodeAt(0)
      if (code < 128) return code
      if (code >= 0x410 && code <= 0x44f) return code - 0x410 + 0xc0
      return code === 0x451 ? 0xb8 : 0x3f
    })))
    const read = await readStatementFile({ fileName: "kl_to_1c.txt", bytes })
    if (read.kind !== "read") throw new Error("not read")
    expect(read.statement).toMatchObject({ format: "1c", account: ours, currency: null, openingBalance: "100", closingBalance: "1050", periodFrom: "2026-12-01", periodTo: "2026-12-14" })
    expect(read.statement.lines).toEqual([
      { bookedAt: "2026-12-03", direction: "in", amount: "1000", counterpartyName: "ООО Ромашка", counterpartyTaxId: "1234567890", counterpartyAccount: theirs, purpose: "Оплата по счёту INV-7", bankReference: "44" },
      { bookedAt: "2026-12-04", direction: "out", amount: "50", counterpartyName: "Azercell Telekom", counterpartyTaxId: "9900000000", counterpartyAccount: theirs, purpose: "Связь", bankReference: "9" },
    ])
  })

  it("reads an Excel table under the bank's own lines, and stops at the total", async () => {
    const book = new ExcelJS.Workbook()
    const sheet = book.addWorksheet("Çıxarış")
    sheet.addRow(["Bank Respublika ASC"])
    sheet.addRow(["Hesab:", ours])
    sheet.addRow(["İlkin qalıq", "", "", "5 000,00"])
    sheet.addRow([])
    sheet.addRow(["Tarix", "Sənəd №", "Qarşı tərəf", "VÖEN", "Təyinat", "Mədaxil", "Məxaric"])
    sheet.addRow([new Date(Date.UTC(2026, 11, 2)), "77", "Nümunə MMC", "1234567890", "INV-2026-00012", "1 500,00", ""])
    sheet.addRow(["03.12.2026", "", "", "", "Komissiya", "", "2,50"])
    sheet.addRow(["Cəmi", "", "", "", "", "1 500,00", "2,50"])
    sheet.addRow(["Son qalıq", "", "", "", "", "", "6 497,50"])
    const bytes = Buffer.from(await book.xlsx.writeBuffer())
    const read = await readStatementFile({ fileName: "cixaris.xlsx", bytes })
    if (read.kind !== "read") throw new Error("not read")
    expect(read.statement).toMatchObject({ format: "table", account: ours, openingBalance: "5000", closingBalance: "6497.5", periodFrom: "2026-12-02", periodTo: "2026-12-03" })
    expect(read.statement.lines.map((line) => [line.bookedAt, line.direction, line.amount, line.counterpartyName, line.counterpartyTaxId, line.bankReference]))
      .toEqual([["2026-12-02", "in", "1500", "Nümunə MMC", "1234567890", "77"], ["2026-12-03", "out", "2.5", null, null, null]])
  })

  it("knows whose statement it is however the bank writes the account: without a colon, in groups of four, inside a sentence", async () => {
    const spaced = ours.replace(/(.{4})/g, "$1 ").trim()
    for (const above of [`Hesab;${ours}`, `Hesab ${ours};AZN`, `Hesab;${spaced};Valyuta;AZN`, `Müştərinin hesabı № ${spaced} üzrə çıxarış`, `IBAN;${ours.toLowerCase()}`]) {
      const read = await readStatementFile({ fileName: "x.csv", bytes: Buffer.from(`${above}\nTarix;Təyinat;Mədaxil;Məxaric\n02.12.2026;Satış;100,00;\n`) })
      if (read.kind !== "read") throw new Error("not read")
      expect([above, read.statement.account]).toEqual([above, ours])
    }
    // A longer number that only begins like an account is none.
    const other = await readStatementFile({ fileName: "x.csv", bytes: Buffer.from(`Müqavilə;${ours}77\nTarix;Təyinat;Mədaxil;Məxaric\n02.12.2026;Satış;100,00;\n`) })
    expect(other.kind === "read" && other.statement.account).toBeNull()
  })

  it("a title above the table does not hide how its cells are divided", async () => {
    const rows = (by: string) => ["Tarix", "Təyinat", "Mədaxil", "Məxaric"].join(by) + "\n" + ["02.12.2026", "Satış", "100.00", ""].join(by) + "\n"
    for (const [title, by] of [["Hesabdan çıxarış", ";"], ["Nümunə Bank ASC, Bakı, Nizami 1", ";"], ["Hesabdan çıxarış", ","], ["Çıxarış", "\t"]]) {
      const read = await readStatementFile({ fileName: "x.csv", bytes: Buffer.from(`${title}\n${rows(by)}`) })
      expect([title, by, read.kind === "read" && read.statement.lines.map((line) => [line.bookedAt, line.amount, line.purpose])]).toEqual([title, by, [["2026-12-02", "100", "Satış"]]])
    }
    // Columns it does not know are still asked about — by their own names, not in one cell.
    const asked = await readStatementFile({ fileName: "x.csv", bytes: Buffer.from("Çıxarış\nGün;Açıqlama;Pul\n02.12.2026;Satış;1 500,00\n03.12.2026;Kira;-300,00\n") })
    expect(asked).toMatchObject({ kind: "columns", shape: { sample: expect.arrayContaining([["02.12.2026", "Satış", "1 500,00"]]) } })
  })

  it("reads the balances as the bank writes them with their ending: «Açılış qalığı», «Bağlanış qalığı», «Sona qalıq»", async () => {
    for (const [opening, closing] of [["Açılış qalığı", "Bağlanış qalığı"], ["Əvvələ qalıq", "Sona qalıq"]]) {
      const book = new ExcelJS.Workbook()
      const sheet = book.addWorksheet("Çıxarış")
      sheet.addRow(["Kapital Bank ASC — Hesabdan çıxarış"])
      sheet.addRow(["Hesab:", ours, "", "Valyuta:", "AZN"])
      sheet.addRow([opening, "", "", "", "", "", "24350.00"])
      sheet.addRow([])
      sheet.addRow(["Tarix", "Sənəd №", "Qarşı tərəf", "VÖEN", "Hesab", "Təyinat", "Mədaxil", "Məxaric"])
      sheet.addRow(["15.12.2026", "5501", "Bakı Logistika MMC", "1403216581", "", "INV-2026-00014", "1200.00", ""])
      sheet.addRow([])
      sheet.addRow([closing, "", "", "", "", "", "25550.00"])
      const read = await readStatementFile({ fileName: "kapital.xlsx", bytes: Buffer.from(await book.xlsx.writeBuffer()) })
      if (read.kind !== "read") throw new Error("not read")
      expect([opening, read.statement.openingBalance, read.statement.closingBalance]).toEqual([opening, "24350", "25550"])
    }
  })

  it("asks for the columns it does not know, and reads with the person's answer", async () => {
    const text = "Gün;Açıqlama;Pul;Valyuta\n02.12.2026;Satış;1 500,00;AZN\n03.12.2026;Kira;-300,00;AZN\n"
    const asked = await readStatementFile({ fileName: "x.csv", bytes: Buffer.from(text) })
    expect(asked).toMatchObject({ kind: "columns", shape: { header: ["Gün", "Açıqlama", "Pul", "Valyuta"], guess: { date: 0, purpose: 1 } } })
    const read = await readStatementFile({ fileName: "x.csv", bytes: Buffer.from(text), columns: { date: 0, purpose: 1, amount: 2 } })
    if (read.kind !== "read") throw new Error("not read")
    expect(read.statement.lines.map((line) => [line.direction, line.amount, line.purpose])).toEqual([["in", "1500", "Satış"], ["out", "300", "Kira"]])
    // The next file with the same header is read by the columns kept with the account.
    const again = await readStatementFile({ fileName: "y.csv", bytes: Buffer.from(text), saved: { signature: asked.kind === "columns" ? asked.shape.signature : "", columns: { date: 0, purpose: 1, amount: 2 } } })
    expect(again.kind).toBe("read")
  })

  it("says what it cannot read", async () => {
    const refusal = (fileName: string, bytes: Buffer) => readStatementFile({ fileName, bytes }).then(() => "read", (error) => error.code)
    expect(await refusal("a.pdf", Buffer.from("%PDF-1.4"))).toBe("FILE_PDF")
    expect(await refusal("a.xls", Buffer.from("x"))).toBe("FILE_XLS")
    expect(await refusal("a.exe", Buffer.from("x"))).toBe("FILE_TYPE")
    expect(await refusal("a.txt", Buffer.alloc(0))).toBe("FILE_EMPTY")
    expect(await refusal("a.sta", Buffer.from(":20:X\n:61:garbage\n"))).toBe("UNREADABLE")
  })
})
