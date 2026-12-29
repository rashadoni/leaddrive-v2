/** A bank account number, checked by its own digits: the contracts, the payroll and the personnel questions ask the same. */

/** ISO 13616: move the first four characters to the end, letters to 10..35, the number mod 97 must be 1. */
export function ibanValid(raw: string): boolean {
  const iban = raw.replace(/\s+/g, "").toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false
  // An Azerbaijani account is always 28 characters: AZ, two check digits, four letters of the bank, twenty more.
  if (iban.startsWith("AZ") && !/^AZ\d{2}[A-Z]{4}[A-Z0-9]{20}$/.test(iban)) return false
  const moved = iban.slice(4) + iban.slice(0, 4)
  let remainder = 0
  for (const char of moved) {
    const code = char >= "A" && char <= "Z" ? String(char.charCodeAt(0) - 55) : char
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97
  }
  return remainder === 1
}
