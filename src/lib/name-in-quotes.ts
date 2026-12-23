/**
 * A company's name often carries quotation marks of its own — «Nümunə» MMC, "FANUM" MMC, “Acme” LLC. A sentence
 * that says such a name must not put a second pair around it: «««Nümunə» MMC» şirkətini yarat» is what the
 * supplier field showed for nearly every supplier read from a bill.
 *
 * The message owns the marks of its language; the code only says whether the name brings its own:
 *   "create": "{quoted, select, yes {{name}} other {«{name}»}} şirkətini yarat"
 *   t("create", { name, quoted: nameQuoted(name) })
 *
 * An apostrophe is not a quotation mark here: «O'Brien LLC» is still wrapped.
 */
const QUOTATION_MARK = /["«»“”„‟]/

export function nameQuoted(name: string): "yes" | "no" {
  return QUOTATION_MARK.test(name) ? "yes" : "no"
}
