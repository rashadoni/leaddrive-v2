/**
 * «1CClientBankExchange» — the text file every bank here writes for 1C:Enterprise («Выгрузить в 1С»). «Ключ=Значение»
 * lines; the account's section names the balances, each «СекцияДокумент» one movement. The file does not name a
 * currency: the account's own is meant.
 */
import { bankDay, bankNumber, compactAccount, positiveAmount, StatementReadError, taxIdOf, type ReadStatement, type StatementLine } from "./model"

export const looksLikeOneC = (text: string) => /^\s*1CClientBankExchange/.test(text)

/** The keys, with the second spelling some programs write («Плательщик1» for the name). */
const first = (fields: Map<string, string>, ...keys: string[]) => {
  for (const key of keys) {
    const value = fields.get(key)?.trim()
    if (value) return value
  }
  return null
}

export function readOneC(text: string): ReadStatement {
  const head = new Map<string, string>()
  const accountSection = new Map<string, string>()
  const documents: Array<Map<string, string>> = []
  let into: Map<string, string> = head

  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith("СекцияДокумент")) { into = new Map(); documents.push(into); continue }
    if (line === "КонецДокумента" || line === "КонецРасчСчет") { into = head; continue }
    if (line === "СекцияРасчСчет") { into = accountSection; continue }
    const equals = line.indexOf("=")
    if (equals < 0) continue
    const key = line.slice(0, equals).trim()
    // The first section of a kind wins: a file of several days repeats them.
    if (!into.has(key)) into.set(key, line.slice(equals + 1))
  }

  const account = compactAccount(first(accountSection, "РасчСчет") ?? first(head, "РасчСчет")) || null
  const lines: StatementLine[] = []
  for (const document of documents) {
    const amount = positiveAmount(bankNumber(first(document, "Сумма") ?? ""))
    if (!amount) continue
    const payer = compactAccount(first(document, "ПлательщикСчет", "ПлательщикРасчСчет"))
    const payee = compactAccount(first(document, "ПолучательСчет", "ПолучательРасчСчет"))
    const out = account
      ? payer === account || (payee !== account && Boolean(first(document, "ДатаСписано")))
      : Boolean(first(document, "ДатаСписано")) && !first(document, "ДатаПоступило")
    const day = bankDay(first(document, out ? "ДатаСписано" : "ДатаПоступило") ?? "") ?? bankDay(first(document, "Дата") ?? "")
    if (!day) throw new StatementReadError("UNREADABLE", { at: "Дата" })
    const side = out ? "Получатель" : "Плательщик"
    lines.push({
      bookedAt: day,
      direction: out ? "out" : "in",
      amount,
      counterpartyName: first(document, `${side}1`, side)?.replace(/^ИНН\s*\d+\s*/, "") ?? null,
      counterpartyTaxId: taxIdOf(first(document, `${side}ИНН`)),
      counterpartyAccount: (out ? payee : payer) || null,
      purpose: first(document, "НазначениеПлатежа", "НазначениеПлатежа1"),
      bankReference: first(document, "Номер"),
    })
  }

  if (lines.length === 0) throw new StatementReadError("NO_LINES")
  return {
    format: "1c",
    account,
    currency: null,
    openingBalance: bankNumber(first(accountSection, "НачальныйОстаток") ?? ""),
    closingBalance: bankNumber(first(accountSection, "КонечныйОстаток") ?? ""),
    periodFrom: bankDay(first(accountSection, "ДатаНачала") ?? first(head, "ДатаНачала") ?? ""),
    periodTo: bankDay(first(accountSection, "ДатаКонца") ?? first(head, "ДатаКонца") ?? ""),
    lines,
  }
}
