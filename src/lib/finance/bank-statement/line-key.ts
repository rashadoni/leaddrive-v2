/** What tells one movement of a statement from another. On its own because it needs the server's crypto, and model.ts is read by screens. */
import { createHash } from "node:crypto"
import { compactAccount, foldText, type StatementLine } from "./model"

/**
 * Which movement this is, for telling it apart on the next upload of an overlapping period: the account, the day, the
 * direction, the sum, the bank's number and what the bank wrote about it. Two identical movements on one day with no
 * number of their own are told apart by `occurrence` — the reader's count of the same key so far in the file.
 */
export function lineKey(account: string, line: StatementLine, occurrence: number): string {
  const text = [
    compactAccount(account), line.bookedAt, line.direction, line.amount, line.bankReference ?? "",
    compactAccount(line.counterpartyAccount), foldText(line.purpose ?? "").slice(0, 300), String(occurrence),
  ].join("|")
  return createHash("sha256").update(text).digest("hex").slice(0, 40)
}

/** Keys for every line of a file: the same movement twice in one file is two movements. */
export function lineKeys(account: string, lines: StatementLine[]): string[] {
  const seen = new Map<string, number>()
  return lines.map((line) => {
    const base = lineKey(account, line, 0)
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    return count === 0 ? base : lineKey(account, line, count)
  })
}
