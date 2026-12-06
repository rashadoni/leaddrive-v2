/**
 * The template page's side of «Загрузить из Word»: the places word-template-draft.ts found stand in the text as
 * `{{__wN}}` until the template is saved, and the person's choices decide what each becomes. This module turns
 * them into what is stored — `{{our_name}}`, `{{contract_amount}}`, a question of the template, or the document's
 * own words. Everything the page counts, checks, previews and saves is read through `resolveWordImport`, so the
 * markers never reach the server.
 */
import { questionName, type TemplateQuestion } from "./template-model"
import { STANDARD_FIELD_NAMES } from "./standard-fields"
import { WORD_PLACE_PREFIX, type WordChoice, type WordPlace, type WordTemplateDraft } from "./word-template-draft"

export interface WordImport {
  fileName: string
  places: WordPlace[]
  /** Which party of the opening we are. */
  role: "a" | "b"
  roles: [string, string] | null
  /** The requisites section left out; null once it is back in the text. */
  dropped: { title: string; body: string } | null
  /** The appendices after the contract (price protocols) left out; null once back in the text. */
  appendix: WordTemplateDraft["appendix"]
  /** What in the text told which party we are (our name, VÖEN, IBAN); null — the role is a guess. */
  roleBy: string | null
  /** «Наши реквизиты»: written at all, and whether this person may write them. */
  requisites: { filled: boolean; editable: boolean }
  skipped: WordTemplateDraft["skipped"]
}

const PLACE_RE = new RegExp(`\\{\\{(${WORD_PLACE_PREFIX}\\d+)\\}\\}`, "g")

export function isWordPlace(name: string): boolean {
  return name.startsWith(WORD_PLACE_PREFIX) && /^\d+$/.test(name.slice(WORD_PLACE_PREFIX.length))
}

/** The standard field a place fills, or null when it is a question or stays as written. */
export function placeField(choice: WordChoice, role: "a" | "b"): string | null {
  if (choice.kind === "field") return choice.field
  if (choice.kind === "side") return `${choice.side === role ? "our" : "counterparty"}_${choice.part}`
  return null
}

/** The words the page names an unnamed question with. */
export interface WordQuestionWords {
  city: string
  /** «Поле 3» — the place's number in the document. */
  field: (n: number) => string
}

/** The question's wording for an asked place. */
export function askLabel(place: WordPlace, words: WordQuestionWords): string {
  const choice = place.choice
  if (choice.kind !== "ask") return ""
  if (choice.label?.trim()) return choice.label.trim()
  if (choice.labelKey === "city") return words.city
  return words.field(Number(place.id.slice(WORD_PLACE_PREFIX.length)) || 1)
}

/**
 * The template's clauses and questions as they will be saved. Places asked with the same wording and type are
 * one question — one answer fills both. A question gets a Latin name unique among the template's own and the
 * standard fields; its wording is what the wizard shows.
 */
export function resolveWordImport<C extends { body: string }>(
  clauses: readonly C[],
  questions: readonly TemplateQuestion[],
  imp: WordImport | null,
  words: WordQuestionWords,
): { clauses: C[]; questions: TemplateQuestion[]; asked: Map<string, string> } {
  const asked = new Map<string, string>()
  if (!imp) return { clauses: [...clauses], questions: [...questions], asked }
  const taken = new Set<string>([...STANDARD_FIELD_NAMES, ...questions.map((q) => q.name)])
  const byWording = new Map<string, string>()
  const added: TemplateQuestion[] = []
  const used = new Set<string>()
  for (const clause of clauses) for (const m of clause.body.matchAll(PLACE_RE)) used.add(m[1])
  for (const place of imp.places) {
    if (place.choice.kind !== "ask" || !used.has(place.id)) continue
    const label = askLabel(place, words)
    const key = `${label.toLocaleLowerCase()}|${place.choice.type}`
    let name = byWording.get(key)
    if (!name) {
      name = questionName(label, taken)
      taken.add(name)
      byWording.set(key, name)
      added.push({
        name,
        type: place.choice.type,
        required: true,
        label,
        ...(place.choice.default !== undefined ? { default: place.choice.default } : {}),
      })
    }
    asked.set(place.id, name)
  }
  const byId = new Map(imp.places.map((p) => [p.id, p]))
  const resolved = clauses.map((clause) => ({
    ...clause,
    body: clause.body.replace(PLACE_RE, (whole, id: string) => {
      const place = byId.get(id)
      if (!place) return whole
      const field = placeField(place.choice, imp.role)
      if (field) return `{{${field}}}`
      const question = asked.get(id)
      if (question) return `{{${question}}}`
      return place.text
    }),
  }))
  return { clauses: resolved, questions: [...questions, ...added], asked }
}

/** The places still in the text, in the document's order. */
export function placesInText(clauses: readonly { body: string }[], imp: WordImport | null): WordPlace[] {
  if (!imp) return []
  const used = new Set<string>()
  for (const clause of clauses) for (const m of clause.body.matchAll(PLACE_RE)) used.add(m[1])
  return imp.places.filter((p) => used.has(p.id))
}
