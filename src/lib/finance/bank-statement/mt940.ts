/**
 * SWIFT MT940 — the statement most banks hand out as a text file (.sta, .mt940, .txt). Tags start a line with
 * «:NN:»; a field runs until the next tag.
 *
 *  :25:  our account            :60F:/:60M: opening balance «C201205AZN1000,00»
 *  :61:  one movement           «2012051205C150,00NTRFREF123//BANK456» and an optional second line
 *  :86:  what the bank says about the movement above it (counterparty, purpose)
 *  :62F:/:62M: closing balance
 *
 * Several statements in one file (one a day) are one statement here: the first opening, the last closing.
 */
import { AZ_IBAN, bankNumber, positiveAmount, StatementReadError, taxIdIn, type ReadStatement, type StatementLine } from "./model"

const TAG = /^:(\d{2}[A-Z]?):/

/** The fields of the file in order, each with its whole text (a field may run over lines). */
function fieldsOf(text: string): Array<{ tag: string; value: string }> {
  const fields: Array<{ tag: string; value: string }> = []
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+$/, "")
    const tag = TAG.exec(line)
    if (tag) fields.push({ tag: tag[1], value: line.slice(tag[0].length) })
    else if (fields.length > 0 && line && !/^-}?$|^\{|^}$/.test(line)) fields[fields.length - 1].value += `\n${line}`
  }
  return fields
}

/** «C201205AZN1000,00» → balance with its sign, day and currency. */
function balanceOf(value: string): { amount: string; day: string; currency: string } | null {
  const match = /^([CD])(\d{2})(\d{2})(\d{2})([A-Z]{3})([\d,.]+)/.exec(value.trim())
  if (!match) return null
  const amount = bankNumber(match[6].replace(".", ","))
  if (amount === null) return null
  return { amount: match[1] === "D" && amount !== "0" ? `-${amount}` : amount, day: `20${match[2]}-${match[3]}-${match[4]}`, currency: match[5] }
}

/** What :86: says, read whichever way the bank structured it. */
function detailsOf(text: string): Pick<StatementLine, "counterpartyName" | "counterpartyTaxId" | "counterpartyAccount" | "purpose"> {
  const flat = text.replace(/\n/g, "")
  // The German «?20…?32…» subfields: ?20–?29 purpose, ?31 account, ?32–?33 name.
  if (/^\d{3}\?\d{2}/.test(flat) || /^\?\d{2}/.test(flat)) {
    const parts = new Map<string, string>()
    for (const match of flat.matchAll(/\?(\d{2})([^?]*)/g)) parts.set(match[1], `${parts.get(match[1]) ?? ""}${match[2]}`)
    const purpose = [...parts].filter(([code]) => code >= "20" && code <= "29").map(([, value]) => value).join("").trim()
    const name = `${parts.get("32") ?? ""}${parts.get("33") ?? ""}`.trim()
    return {
      counterpartyName: name || null,
      counterpartyAccount: parts.get("31")?.trim() || null,
      counterpartyTaxId: taxIdIn(purpose),
      purpose: purpose || null,
    }
  }
  // «/NAME/…/IBAN/…/REMI/…» — the codes of the Russian and Turkish banks' variant.
  if (/\/(?:NAME|BENM|ORDP|IBAN|REMI|ACCW)\//i.test(flat)) {
    const read = (code: string) => new RegExp(`/${code}/([^/]*)`, "i").exec(flat)?.[1]?.trim() || null
    const purpose = read("REMI") ?? flat
    return {
      counterpartyName: read("NAME") ?? read("BENM") ?? read("ORDP"),
      counterpartyAccount: read("IBAN") ?? read("ACCW"),
      counterpartyTaxId: taxIdIn(flat),
      purpose,
    }
  }
  const purpose = text.replace(/\n/g, " ").replace(/\s+/g, " ").trim()
  return { counterpartyName: null, counterpartyAccount: AZ_IBAN.exec(purpose)?.[0] ?? null, counterpartyTaxId: taxIdIn(purpose), purpose: purpose || null }
}

export const looksLikeMt940 = (text: string) => /(^|\n):20:/.test(text) && /(^|\n):61:/.test(text)

export function readMt940(text: string): ReadStatement {
  const fields = fieldsOf(text)
  let account: string | null = null
  let opening: ReturnType<typeof balanceOf> = null
  let closing: ReturnType<typeof balanceOf> = null
  const lines: StatementLine[] = []
  let last: StatementLine | null = null

  for (const { tag, value } of fields) {
    if (tag === "25" && !account) account = value.split("\n")[0].trim().split("/").pop() || null
    else if ((tag === "60F" || tag === "60M") && !opening) opening = balanceOf(value)
    else if (tag === "62F" || tag === "62M") closing = balanceOf(value)
    else if (tag === "61") {
      const [first, second] = value.split("\n")
      const match = /^(\d{2})(\d{2})(\d{2})(\d{4})?(RC|RD|C|D)([A-Z])?([\d,]+)([A-Z][A-Z0-9]{3})([^\n]*)$/.exec(first.trim())
      if (!match) throw new StatementReadError("UNREADABLE", { at: "61" })
      const amount = positiveAmount(bankNumber(match[7]))
      if (!amount) { last = null; continue }
      const [ownRef, bankRef] = match[9].split("//")
      last = {
        bookedAt: `20${match[1]}-${match[2]}-${match[3]}`,
        // A reversed credit takes money out, a reversed debit brings it back.
        direction: match[5] === "C" || match[5] === "RD" ? "in" : "out",
        amount,
        counterpartyName: null,
        counterpartyTaxId: null,
        counterpartyAccount: null,
        purpose: second?.trim() || null,
        bankReference: (bankRef || (ownRef && ownRef !== "NONREF" ? ownRef : "") || "").trim() || null,
      }
      lines.push(last)
    } else if (tag === "86" && last) {
      const details = detailsOf(value)
      Object.assign(last, {
        counterpartyName: details.counterpartyName,
        counterpartyAccount: details.counterpartyAccount,
        counterpartyTaxId: details.counterpartyTaxId,
        purpose: details.purpose ?? last.purpose,
      })
      last = null
    }
  }

  if (lines.length === 0) throw new StatementReadError("NO_LINES")
  return {
    format: "mt940",
    account,
    currency: opening?.currency ?? closing?.currency ?? null,
    openingBalance: opening?.amount ?? null,
    closingBalance: closing?.amount ?? null,
    periodFrom: opening?.day ?? null,
    periodTo: closing?.day ?? null,
    lines,
  }
}
