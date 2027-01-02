/** What a phone dials: the number at the front of what was written — «+994 12 555 10 10, daxili 105» dials the line, not the extension glued on. */
export function dialOf(written: string): string | null {
  const number = /^\s*\+?[\d\s().-]+/.exec(written)?.[0].replace(/[^\d+]/g, "") ?? ""
  return number.replace(/\D/g, "").length >= 3 ? number : null
}
