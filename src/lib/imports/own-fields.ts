/**
 * The organisation's own fields as columns of an imported spreadsheet (owner 2026-12-13,
 * docs/module-plans/own-fields.md): a column goes to the field whose name its header is, and a
 * cell is read the way people write in Excel — «1 200,50», «05.03.2027», «bəli», an option in
 * any case, several options between commas or semicolons. What the field then accepts is decided where it always is
 * (src/lib/custom-fields/own-fields.ts).
 *
 * An import is not a form: a required field left empty in the file does not stop the row, as it
 * does not for 1C or a web form. A cell the field cannot hold does — like a wrong e-mail.
 *
 * Pure: no database.
 */
import { typedNumber } from "@/lib/clm/contract-documents"
import { coerceOwnFieldValue, splitOwnChoices, type OwnFieldDef, type OwnFieldEntity, type OwnFieldValues } from "@/lib/custom-fields/own-fields"
import { ownColumnField, ownColumnId } from "@/lib/list-columns"
import type { ImportEntity } from "./entities"

/** Which own fields an import can fill; products have none. A supplier is a company. */
export const IMPORT_OWN_ENTITY: Record<ImportEntity, OwnFieldEntity | null> = {
  companies: "company", suppliers: "company", contacts: "contact", products: null,
}

export interface ImportOwnField { key: string; label: string; def: OwnFieldDef }

/** The fields this person may fill: a locked one is an administrator's. */
export function importOwnFields(defs: readonly OwnFieldDef[], mayChangeLocked: boolean): ImportOwnField[] {
  return defs
    .filter((def) => mayChangeLocked || !def.adminOnly)
    .map((def) => ({ key: ownColumnId(def.fieldName), label: def.fieldLabel, def }))
}

const YES = new Set(["true", "1", "+", "yes", "y", "да", "bəli", "beli", "hə", "var", "есть", "✓"])
const NO = new Set(["false", "0", "-", "no", "n", "нет", "xeyr", "yox"])
/** «İ» lower-cased by the plain rule is two characters; an option written in capitals must still match. */
const folded = (value: string) => value.trim().replace(/İ/g, "i").toLowerCase().normalize("NFC")

/** A cell as the field's own rule reads it; what it cannot read is handed over as it is, to be refused there. */
function cellValue(def: Pick<OwnFieldDef, "fieldType" | "options">, text: string): unknown {
  switch (def.fieldType) {
    case "number": {
      const negative = /^\s*[-−]/.test(text)
      const value = typedNumber(text.replace(/^\s*[-−]/, ""))
      return value === null ? text : negative ? -value : value
    }
    case "boolean": {
      const word = folded(text)
      return YES.has(word) ? true : NO.has(word) ? false : text
    }
    case "date": {
      // The day first, as Azerbaijan and Russia write it; Excel's own dates arrive as YYYY-MM-DD.
      const day = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(text.trim())
      return day ? `${day[3]}-${day[2].padStart(2, "0")}-${day[1].padStart(2, "0")}` : text
    }
    case "select": return def.options.find((option) => folded(option) === folded(text)) ?? text
    // «Visitor Analytics, CRM» or «crm; visitor analytics»: each piece is an option in any case.
    case "multiselect": {
      const exact = def.options.find((option) => folded(option) === folded(text))
      if (exact) return [exact]
      return splitOwnChoices(text, []).map((piece) => def.options.find((option) => folded(option) === folded(piece)) ?? piece)
    }
    default: return text
  }
}

/** The own fields of one row, or the key of the first one whose cell does not fit. Empty cells say nothing. */
export function rowOwnFields(
  fields: readonly ImportOwnField[],
  record: Readonly<Record<string, string>>,
): { ok: true; values: OwnFieldValues } | { ok: false; key: string } {
  const values: OwnFieldValues = {}
  for (const { key, def } of fields) {
    const text = record[key]
    if (!text) continue
    const read = coerceOwnFieldValue(def, cellValue(def, text))
    if (!read.ok) return { ok: false, key }
    if (read.value !== null) values[ownColumnField(key)!] = read.value
  }
  return { ok: true, values }
}
