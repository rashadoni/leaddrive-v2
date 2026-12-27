/** What every letter of the demo and of the trial says the same way: its language and its moments. */

export type LetterLocale = "az" | "ru" | "en"
export const letterLocale = (value: string | null | undefined): LetterLocale => (value === "ru" || value === "en" ? value : "az")

/** «27.12.2026, 18:30» in Baku: numbers only — a server has no Azerbaijani month names to be sure of. */
export function letterMoment(at: Date): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Baku", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(at).map((part) => [part.type, part.value]))
  return `${parts.day}.${parts.month}.${parts.year}, ${parts.hour}:${parts.minute}`
}
