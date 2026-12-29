/** What a posted «Поступление» does to the lines of the order it was made from. No database here. */
const round = (value: number) => Math.round(value * 10_000) / 10_000
const LETTERS: Record<string, string> = { ə: "e", ı: "i", ö: "o", ü: "u", ğ: "g", ş: "s", ç: "c" }
export const foldText = (text: string): string => text.trim().toLocaleLowerCase("az").replace(/[əıöüğşç]/g, (letter) => LETTERS[letter]).replace(/\s+/g, " ")

/** How much of each line came by documents: an item that stands on two lines fills the first, then the next; what is over the order is not counted. */
export function spreadOver(lines: readonly { id: string; productId: string | null; quantity: number; byHand: number }[], came: ReadonlyMap<string, number>): Map<string, number> {
  const left = new Map(came), out = new Map<string, number>()
  for (const line of lines) {
    const there = line.productId ? left.get(line.productId) ?? 0 : 0
    const taken = round(Math.max(0, Math.min(there, line.quantity - line.byHand)))
    out.set(line.id, taken)
    if (line.productId) left.set(line.productId, round(there - taken))
  }
  return out
}

/** An order whose receipt was taken back stands where it stood before the goods came. */
export function statusAfterReceipt(lines: readonly { quantity: number; received: number }[], order: { shippedAt: Date | null; sentAt: Date | null }): "received" | "partially_received" | "in_transit" | "sent" | "approved" {
  if (lines.every((line) => line.received >= line.quantity)) return "received"
  if (lines.some((line) => line.received > 0)) return "partially_received"
  return order.shippedAt ? "in_transit" : order.sentAt ? "sent" : "approved"
}
