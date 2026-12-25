/**
 * What the site's own form wrote into a lead, told apart from what a person wrote. The demo request puts its channel, the
 * job title, the consent and the confirmation into `Lead.notes` line by line, and the card showed that whole sheet as the
 * seller's note (owner 2026-12-25: «слишком всё разбросано»). Only a sheet this code writes itself is taken apart: a
 * seller's «Qiymət: 500» stays a note.
 */
export const DEMO_REQUEST_TITLE = "LeadDrive demo sorğusu"

export type RequestRowKey = "position" | "phone" | "consent" | "emailVerified"

export interface RequestNotes {
  /** The customer's own words. */
  message: string | null
  rows: Array<{ key: RequestRowKey; value: string }>
  /** What people wrote under the sheet. */
  note: string
  /** The sheet as it is stored: a changed note is saved under it. */
  sheet: string
}

const LABELS: Record<string, RequestRowKey | "message" | "skip"> = {
  // A tracking code of our own page and what stands in `Lead.interest` anyway: neither tells the seller anything.
  Kanal: "skip", "Vəzifə": "position", "Telefon (yoxlanılmayıb)": "phone", Maraq: "skip", Mesaj: "message", "Razılıq": "consent", "E-poçt təsdiqlənib": "emailVerified",
}
const LAST = "E-poçt təsdiqlənib"

export function readRequestNotes(notes: string | null | undefined): RequestNotes {
  const text = notes ?? ""
  const lines = text.split("\n")
  const end = lines[0]?.trim() === DEMO_REQUEST_TITLE ? lines.findIndex((line) => line.startsWith(`${LAST}: `)) : -1
  if (end < 0) return { message: null, rows: [], note: text, sheet: "" }
  const rows: RequestNotes["rows"] = []
  const message: string[] = []
  let inMessage = false
  for (const line of lines.slice(1, end + 1)) {
    const at = line.indexOf(": ")
    const key = at > 0 ? LABELS[line.slice(0, at)] : undefined
    if (key) {
      const value = line.slice(at + 2).trim()
      inMessage = key === "message"
      if (key === "message") message.push(value)
      else if (key !== "skip" && value) rows.push({ key, value })
    } else if (inMessage) message.push(line)
  }
  return { message: message.join("\n").trim() || null, rows, note: lines.slice(end + 1).join("\n").trim(), sheet: lines.slice(0, end + 1).join("\n") }
}

/** The note back under its sheet; nothing at all is null. */
export function joinRequestNotes(sheet: string, note: string): string | null {
  return [sheet, note.trim()].filter(Boolean).join("\n") || null
}

/** «Bütün kanallar, AI zənglər» is a list of things; «12 nəfər üçün Excel kursu» is a sentence. */
export function interestParts(interest: string | null | undefined): string[] {
  const parts = (interest ?? "").split(/[,;\n]/).map((part) => part.trim()).filter(Boolean)
  return parts.length > 1 && parts.every((part) => part.length <= 40) ? parts : []
}
