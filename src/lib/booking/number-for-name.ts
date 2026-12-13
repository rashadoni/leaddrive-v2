/**
 * A name that is only the number: what the WhatsApp webhook writes for a sender without a profile
 * name («WhatsApp +994501234567»). The name given while booking replaces it; a real name — a profile
 * name included — is left as it is, because a manager may have written it.
 */
export function isNumberForName(name: string): boolean {
  return /^(?:whatsapp\s*)?\+?[\d\s().-]{7,}$/i.test(name.trim())
}
