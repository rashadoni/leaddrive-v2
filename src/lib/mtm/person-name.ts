import type { Prisma } from "@prisma/client"

/**
 * A client's name is written «Name Surname» everywhere (owner, 2026-12-21:
 * «поменяй местами для всех клиентов сначала имя потом фамилия»).
 *
 * `MtmContact.displayName` is stored, and the web, Route Field and the reports
 * all read it: whoever writes a client composes it here.
 */
export function composePersonName(input: { firstName: string; lastName: string; middleName?: string | null }): string {
  return [input.firstName, input.lastName, input.middleName]
    .map((part) => part?.trim().replace(/\s+/g, " "))
    // «—» stands for a surname nobody gave.
    .filter((part) => part && part !== "—")
    .join(" ")
}

/** Endings a surname has here and a first name does not. «Əli», «Leyli» rule out -lı/-li; five letters rule out «Eva». */
const SURNAME = /^\p{L}{2,}(?:ov|ova|ev|eva|zadə|zade|ski|skiy|skaya|ов|ова|ев|ева|заде|ский|ская)$/iu

function looksLikeSurname(word: string): boolean {
  return word.length >= 5 && SURNAME.test(word)
}

/**
 * One field with a whole name → its parts. The first word is the name, unless
 * only the first word reads as a surname: agents type «Abbasova Ülviyyə» as
 * often as «Ülviyyə Abbasova».
 */
export function splitPersonName(value: string): { firstName: string; lastName: string } {
  const words = value.trim().split(/\s+/).filter(Boolean)
  if (words.length > 1 && looksLikeSurname(words[0]) && !words.slice(1).some(looksLikeSurname)) {
    return { firstName: words.slice(1).join(" "), lastName: words[0] }
  }
  return { firstName: words[0] ?? value.trim(), lastName: words.slice(1).join(" ") }
}

/** Every word of the search somewhere in the name: «Abbasova Rəna» finds «Rəna Abbasova». */
export function personNameContains(search: string): Prisma.MtmContactWhereInput {
  const words = [...new Set(search.trim().split(/\s+/).filter(Boolean))].slice(0, 6)
  const has = (word: string): Prisma.MtmContactWhereInput => ({ displayName: { contains: word, mode: "insensitive" } })
  return words.length > 1 ? { AND: words.map(has) } : has(words[0] ?? search)
}
