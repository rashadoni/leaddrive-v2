/**
 * A candidate of another form says so before its name, when the request names a form.
 *
 * Call of 2026-12-16 (TS-1022, Pharmastore 443): «Otrivin sprey» was answered «Otrivin 0,1% və 0,05% sprey var».
 * 1C has the 0,05% only as drops — «Otrivin 0,05% 10 ml (…) (Damcı)» — and the spray only as 0,1%; the lookup
 * gave both, the model said the form it was asked for of both, and the pharmacy agreed to a spray and got drops.
 * The stand repeated it in 2 calls of 3. The form sat at the end of the name, in brackets, after the strength the
 * model repeats; now a candidate whose form is not the asked one starts with it: «DAMCI, sprey deyil — Otrivin…».
 *
 * Only what the model reads changes: the order line, the second reader and the said-product check keep 1C's names.
 */
import { labelFormOf, spokenFormOf } from "./name-search"
import { formScore, formWord } from "./spoken-forms"

type Named = { name: string; nameAz?: string | null }

/** The form words a request says, as said ("sprey"), with the forms they name. */
function askedForms(query: string): { words: string[]; forms: string[] } {
  const words: string[] = [], forms: string[] = []
  for (const word of query.match(/[\p{L}\p{M}]+/gu) ?? []) {
    const form = spokenFormOf(word)
    if (!form) continue
    if (!forms.includes(form)) forms.push(form)
    if (!words.includes(word.toLocaleLowerCase("az"))) words.push(word.toLocaleLowerCase("az"))
  }
  return { words, forms }
}

/** The candidates as the model reads them: one of another form than the request names starts with its own. */
export function markOtherForms<T extends Named>(query: string | null | undefined, items: T[]): T[] {
  if (!query) return items
  const asked = askedForms(query)
  if (!asked.forms.length) return items
  return items.map((item) => {
    const form = labelFormOf(item.name) ?? (item.nameAz ? labelFormOf(item.nameAz) : null)
    if (!form || formScore(form, { forms: asked.forms, kinds: [], strengths: [] }) > 0) return item
    const own = formWord(form)
    if (!own) return item
    const mark = `${own.toLocaleUpperCase("az")}, ${asked.words.join("/")} deyil — `
    return item.nameAz ? { ...item, nameAz: mark + item.nameAz } : { ...item, name: mark + item.name }
  })
}
