/**
 * Where a signer is reached: a mobile number (WhatsApp), an e-mail, or both.
 *
 * Owner 2026-12-01 («Подпись с кодом в WhatsApp», «Давай»): the signing link
 * goes to the signer's WhatsApp and the signature is confirmed by a code sent
 * to that number. A signer therefore needs at least one of the two; with a
 * number alone the e-mail is simply not sent.
 *
 * Pure — the send window and the routes read the same rules.
 */

/** Azerbaijani mobile prefixes, as written after the national «0». */
const AZ_MOBILE = /^0(10|50|51|55|60|70|77|99)\d{7}$/

/**
 * The country a number written without one belongs to. An organization on
 * Baku time — or with no time zone set, which is how most organizations here
 * are — writes «050 555 01 47» for an Azerbaijani mobile. Elsewhere a national
 * number is not guessed at: a signing link sent to a guessed number goes to a
 * stranger.
 */
export function signerCountryCode(timezone: string | null | undefined): string | null {
  return !timezone || timezone === "Asia/Baku" ? "994" : null
}

/**
 * A number as WhatsApp takes it — «+» and 8–15 digits — or null.
 * «00…» is the international prefix; a national «0…» becomes the country code
 * only when it is a mobile number of that country.
 */
export function signerPhone(value: unknown, countryCode: string | null = "994"): string | null {
  if (typeof value !== "string") return null
  const written = value.replace(/[\s\-().]/g, "")
  if (!written) return null
  let international: string | null = null
  if (/^\+\d+$/.test(written)) international = written.slice(1)
  else if (/^00\d+$/.test(written)) international = written.slice(2)
  else if (countryCode === "994" && AZ_MOBILE.test(written)) international = countryCode + written.slice(1)
  else if (countryCode && /^\d+$/.test(written) && written.startsWith(countryCode)) international = written
  return international && /^[1-9]\d{7,14}$/.test(international) ? `+${international}` : null
}

/** `+994505550147` → `+994 50 555 01 47`; other countries are left as stored. */
export function formatSignerPhone(phone: string | null | undefined): string {
  if (!phone) return ""
  const az = /^\+994(\d{2})(\d{3})(\d{2})(\d{2})$/.exec(phone)
  return az ? `+994 ${az[1]} ${az[2]} ${az[3]} ${az[4]}` : phone
}

/**
 * `+994505550147` → `+994 50 ••• •• 47`: enough for the signer to recognize
 * their own number and for a reader of the signature sheet to tell two numbers
 * apart, without printing the number on a document both parties receive.
 */
export function maskSignerPhone(phone: string | null | undefined): string {
  if (!phone) return ""
  const az = /^\+994(\d{2})\d{5}(\d{2})$/.exec(phone)
  if (az) return `+994 ${az[1]} ••• •• ${az[2]}`
  const digits = phone.replace(/\D/g, "")
  if (digits.length < 6) return "•••"
  return `+${digits.slice(0, 3)} ••••• ${digits.slice(-2)}`
}

export function signerEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const email = value.trim()
  if (!email) return null
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null
}

export type SignerContactProblem = "no_contact" | "bad_phone" | "bad_email"

/**
 * What a signer row of the send window resolves to. A field that is filled in
 * and unreadable is an error, not an empty field: «05O 555» silently dropped
 * would send the contract by e-mail alone, without the code the sender expects.
 */
export function readSignerContact(
  input: { phone?: unknown; email?: unknown },
  countryCode: string | null = "994",
): { ok: true; phone: string | null; email: string | null } | { ok: false; problem: SignerContactProblem } {
  const phoneWritten = typeof input.phone === "string" && input.phone.trim() !== ""
  const emailWritten = typeof input.email === "string" && input.email.trim() !== ""
  const phone = phoneWritten ? signerPhone(input.phone, countryCode) : null
  const email = emailWritten ? signerEmail(input.email) : null
  if (phoneWritten && !phone) return { ok: false, problem: "bad_phone" }
  if (emailWritten && !email) return { ok: false, problem: "bad_email" }
  if (!phone && !email) return { ok: false, problem: "no_contact" }
  return { ok: true, phone, email }
}

/** How the card names a signer's address: the e-mail, else the number. */
export function signerAddress(signer: { email?: string | null; phone?: string | null }): string {
  return signer.email || formatSignerPhone(signer.phone) || ""
}
