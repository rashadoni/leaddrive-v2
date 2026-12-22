/**
 * Which of a 1C product's two names a person is shown and told (Vüsalə, 2026-12-22, TS-1027: «Ketiapin yazılıb»
 * for the Ketilept she ordered). 1C keeps an Azerbaijani name next to the main one, and part of those come from the
 * state registry of medicines, which names the SUBSTANCE: Бетасерк is «Betahistin dihidroxlorid … /*qutu/* \*…\*»,
 * Но-шпа is «Drotaverin hidroxlorid …». The registry's writing gives them away: the unit between «/*» marks. Such a
 * name that is not the product's own gives way to the main name; the search still finds the product by both.
 *
 * Names people wrote themselves («Uşaq bezi № 58») are translations and stay.
 */
import { spokenWordsApart } from "./name-search"

type Named = { name: string; nameAz?: string | null }

/** The two names have a word this close (spokenWordsApart): the same product's name, spelled in two alphabets. */
const SAME_NAME = 0.2
const REGISTRY_MARK = "/*"

const leading = (label: string, count: number) =>
  (label.split(/\(|\/\*|\\\*/)[0].match(/[\p{L}\p{M}]{3,}/gu) ?? []).slice(0, count).map((word) => word.toLowerCase().replaceAll("\u0307", ""))

/** The Azerbaijani name, unless there is none or it names the substance instead of the product. */
export function ownNameAz(item: Named): string | null {
  const az = item.nameAz?.trim()
  if (!az) return null
  if (!az.includes(REGISTRY_MARK)) return az
  const main = leading(item.name, 3), other = leading(az, 3)
  if (!main.length || !other.length) return az
  return main.some((one) => other.some((two) => spokenWordsApart(one, two) <= SAME_NAME)) ? az : null
}

/** The name an order line, a message to the pharmacy and the agent carry. */
export function shownProductName(item: Named): string {
  return ownNameAz(item) ?? item.name
}
