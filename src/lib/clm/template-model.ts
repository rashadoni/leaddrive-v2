/**
 * The template page's model (owner 2026-12-02, mock «Шаблон договора», «все нужны»): the text of a
 * template is written first and its fields are inserted into it; the list of fields is gathered from
 * the text, not typed beside it.
 *
 * A template is stored as before — clause bodies with `{{name}}` and a variables list — so templates
 * made earlier open in the new page as they are. What this module adds:
 *   - which fields the text uses, which the CRM fills (standard-fields.ts) and which the wizard asks;
 *   - what is wrong before saving: a question the text never uses, a `{{name}}` nobody asks;
 *   - the variables to save: the template's questions plus the standard fields the text names, so a
 *     template never refers to a field it does not declare (template-check.ts refuses that);
 *   - the preview: the contract as the manager would get it from sample answers;
 *   - how the page lays the text out as a sheet (owner 2026-12-03, mock «Шаблон договора, вид 2»): the clauses
 *     written once per answer to a yes / no question are one place of the contract (`clauseBlocks`), the
 *     document's head is its title, number, place and date (`splitHeader`), and a field is said to stand in
 *     «clause 2», «the head» or «the opening», not in the n-th card (`clausePlaces`).
 */
import { conditionHolds } from "@/lib/contract-lifecycle/clause-substituter"
import { latinVariableName, VARIABLE_NAME_RE } from "@/lib/contract-lifecycle/template-check"
import type { TemplateClause, TemplateVariable } from "@/lib/contract-lifecycle/types"
import { ASKED_WHEN_EMPTY, isStandardField, STANDARD_FIELD_NAMES } from "@/lib/clm/standard-fields"

export type TemplateQuestion = TemplateVariable & { label?: string; placeholder?: string }

/** One piece of a clause body: plain text, or a field. */
export type BodyPiece = { text: string } | { field: string }

const REF_RE = /\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g

/** A clause body split into text and fields; a `{{…}}` that is no name stays text. */
export function bodyPieces(body: string): BodyPiece[] {
  const pieces: BodyPiece[] = []
  let at = 0
  for (const match of body.matchAll(REF_RE)) {
    const index = match.index ?? 0
    if (index > at) pieces.push({ text: body.slice(at, index) })
    pieces.push({ field: match[1] })
    at = index + match[0].length
  }
  if (at < body.length) pieces.push({ text: body.slice(at) })
  return pieces
}

/** The body again from its pieces. */
export function bodyFromPieces(pieces: readonly BodyPiece[]): string {
  return pieces.map((piece) => ("field" in piece ? `{{${piece.field}}}` : piece.text)).join("")
}

export function fieldsOf(body: string): string[] {
  return [...body.matchAll(REF_RE)].map((match) => match[1])
}

export interface AskedField {
  question: TemplateQuestion
  /** The clauses (0-based) whose text has it. */
  inClauses: number[]
  /** The clauses (0-based) it shows or hides. */
  decides: number[]
}

export interface TemplateOutline {
  /** Standard fields the text or a condition names, in the order the CRM lists them. */
  auto: string[]
  /** The template's own questions, as declared. */
  asked: AskedField[]
  /** Questions the text never uses and no clause depends on — the wizard would ask in vain. */
  unused: string[]
  /** `{{name}}` in the text that is neither standard nor a question — the contract would keep a blank. */
  missing: Array<{ name: string; inClauses: number[] }>
}

export function templateOutline(
  clauses: readonly Pick<TemplateClause, "body" | "conditional">[],
  questions: readonly TemplateQuestion[],
): TemplateOutline {
  const usedIn = new Map<string, number[]>()
  const decides = new Map<string, number[]>()
  clauses.forEach((clause, index) => {
    for (const name of new Set(fieldsOf(clause.body))) usedIn.set(name, [...(usedIn.get(name) ?? []), index])
    const condition = clause.conditional?.var
    if (condition) decides.set(condition, [...(decides.get(condition) ?? []), index])
  })
  const own = questions.filter((q) => !isStandardField(q.name))
  const ownNames = new Set(own.map((q) => q.name))
  const auto = STANDARD_FIELD_NAMES.filter((name) => usedIn.has(name) || decides.has(name))
  const asked = own.map((question) => ({
    question,
    inClauses: usedIn.get(question.name) ?? [],
    decides: decides.get(question.name) ?? [],
  }))
  const unused = asked.filter((a) => a.inClauses.length === 0 && a.decides.length === 0).map((a) => a.question.name)
  const missing = [...usedIn.entries()]
    .filter(([name]) => !isStandardField(name) && !ownNames.has(name))
    .map(([name, inClauses]) => ({ name, inClauses }))
  return { auto, asked, unused, missing }
}

/**
 * The variables to store: the template's questions, then each standard field the text or a
 * condition names — declared, not required (an e-mail address is: ASKED_WHEN_EMPTY), so the substituter knows it. A standard field the
 * template had declared keeps its own settings.
 */
export function variablesToSave(
  clauses: readonly Pick<TemplateClause, "body" | "conditional">[],
  questions: readonly TemplateQuestion[],
): TemplateQuestion[] {
  const { auto } = templateOutline(clauses, questions)
  const declared = new Map(questions.map((q) => [q.name, q]))
  const own = questions.filter((q) => !isStandardField(q.name))
  // An address notices go to is asked when the card has none, and the contract waits for it (ASKED_WHEN_EMPTY).
  const standard = auto.map((name) => declared.get(name) ?? { name, type: standardFieldType(name), required: ASKED_WHEN_EMPTY.includes(name) })
  return [...own, ...standard, ...signerQuestions(auto, questions)]
}

/**
 * Who signs for a side, declared by the template while its text names that side's `*_intro`: the wizard asks it
 * for a company whose card names nobody and writes the answer into the opening (src/lib/clm/contract-wizard.ts).
 * The ready-made templates declare `*_represented` for that alone; a copy saved before 2026-12-02 declares
 * `*_director`. Kept as declared, even though the text does not show it.
 */
function signerQuestions(auto: readonly string[], questions: readonly TemplateQuestion[]): TemplateQuestion[] {
  return questions.filter((q) => {
    const side = /^(our|counterparty)_(represented|director)$/.exec(q.name)?.[1]
    return side !== undefined && !auto.includes(q.name) && auto.includes(`${side}_intro`)
  })
}

/**
 * The openings of the ready-made templates as copies saved earlier hold them, written again with one field per
 * side (owner 2026-12-03): `{{x_named}} (bundan sonra — «R»){{x_represented}}` (2026-12-02) and
 * `{{x_name}} (bundan sonra — «R»), səlahiyyətli nümayəndəsi {{x_director}} şəxsində` (before) become
 * `{{x_intro}} (bundan sonra — «R»)`. For a company the contract reads «X MMC, səlahiyyətli nümayəndəsi D şəxsində
 * (bundan sonra — «R»)» — the words of the ready-made texts since then — and a private person is named right.
 * Only these exact shapes are touched; any other text stays as written.
 */
export function upgradeOpenings<T extends { body: string }>(clauses: readonly T[]): T[] {
  return clauses.map((clause) => {
    const body = clause.body
      .replace(/\{\{\s*(our|counterparty)_named\s*\}\}((?: \(bundan sonra — «[^»\n]*»\))?)\{\{\s*\1_represented\s*\}\}/g, "{{$1_intro}}$2")
      .replace(/\{\{\s*(our|counterparty)_name\s*\}\}((?: \(bundan sonra — «[^»\n]*»\))?), səlahiyyətli nümayəndəsi \{\{\s*\1_director\s*\}\} şəxsində/g, "{{$1_intro}}$2")
    return body === clause.body ? clause : { ...clause, body }
  })
}

// ─── The text as a sheet ─────────────────────────────────────────────────────

/** One place of the contract: a clause, or the clauses written for each answer to one yes / no question. */
export type ClauseBlock = { kind: "single"; index: number } | { kind: "variants"; indices: number[]; name: string }

/**
 * The clauses as a reader of the contract meets them: two neighbours with the same title, shown for the two
 * answers to the same question (the opening «we provide / they provide», the term «renews by itself / not»),
 * are one block with a switch — the contract gets one of them.
 */
export function clauseBlocks(clauses: readonly Pick<TemplateClause, "title" | "conditional">[]): ClauseBlock[] {
  const blocks: ClauseBlock[] = []
  for (let i = 0; i < clauses.length; i++) {
    const a = clauseShow(clauses[i])
    const next = clauses[i + 1]
    const b = next ? clauseShow(next) : null
    if (a.kind === "if" && b?.kind === "if" && a.name === b.name && a.value !== b.value && clauses[i].title.trim() === next.title.trim()) {
      blocks.push({ kind: "variants", indices: [i, i + 1], name: a.name })
      i++
    } else {
      blocks.push({ kind: "single", index: i })
    }
  }
  return blocks
}

/** The number a clause's title gives it — «8. Müqavilənin müddəti» → "8" — or null for a title without one. */
export function clauseNumber(title: string): string | null {
  return /^\s*(\d+(?:\.\d+)*)\.?\s/.exec(title)?.[1] ?? null
}

/** The document's head as the ready-made texts write it: «№ …», then place and date, then the opening. */
export interface ClauseHeader {
  number: string
  place: string
  rest: string
}

export function splitHeader(body: string): ClauseHeader | null {
  const parts = body.split("\n\n")
  if (parts.length < 3) return null
  const [number, place] = parts
  if (!number.trimStart().startsWith("№") || number.includes("\n") || place.includes("\n") || !place.trim()) return null
  return { number, place, rest: parts.slice(2).join("\n\n") }
}

export function joinHeader(header: ClauseHeader): string {
  return `${header.number}\n\n${header.place}\n\n${header.rest}`
}

/**
 * The clauses (0-based) that open the document: the first block, when its title has no clause number and it is
 * a head — it begins with «№ …» and place and date, or the clauses after it are numbered. That is the contract's
 * name over its number, place, date and parties; a template that numbers nothing has no such block.
 */
export function openingIndices(clauses: readonly Pick<TemplateClause, "title" | "body" | "conditional">[]): number[] {
  const [first] = clauseBlocks(clauses)
  if (!first) return []
  const indices = first.kind === "single" ? [first.index] : first.indices
  if (clauseNumber(clauses[indices[0]].title) !== null) return []
  const headed = indices.some((i) => splitHeader(clauses[i].body) !== null)
  const numberedAfter = clauses.slice(indices[indices.length - 1] + 1).some((clause) => clauseNumber(clause.title) !== null)
  return headed || numberedAfter ? indices : []
}

/** Where in the contract a field stands or a question decides — as a person reads the text. */
export type ClausePlace = { kind: "head" } | { kind: "opening" } | { kind: "clause"; number: string } | { kind: "titled"; title: string }

/**
 * The places of these clauses (0-based), each once, in the text's order. With `field`, a field in the head's
 * number or place-and-date line stands in «the head»; elsewhere in the opening — in «the opening».
 */
export function clausePlaces(
  clauses: readonly Pick<TemplateClause, "title" | "body" | "conditional">[],
  indices: readonly number[],
  field?: string,
): ClausePlace[] {
  const opening = new Set(openingIndices(clauses))
  const seen = new Set<string>()
  const places: ClausePlace[] = []
  for (const index of [...indices].sort((a, b) => a - b)) {
    const clause = clauses[index]
    if (!clause) continue
    let place: ClausePlace
    if (opening.has(index)) {
      const header = field ? splitHeader(clause.body) : null
      place = header && fieldsOf(`${header.number} ${header.place}`).includes(field!) && !fieldsOf(header.rest).includes(field!) ? { kind: "head" } : { kind: "opening" }
    } else {
      const number = clauseNumber(clause.title)
      place = number ? { kind: "clause", number } : { kind: "titled", title: clause.title.trim() }
    }
    const key = JSON.stringify(place)
    if (seen.has(key)) continue
    seen.add(key)
    places.push(place)
  }
  return places
}

function standardFieldType(name: string): TemplateVariable["type"] {
  return name === "contract_auto_renew" ? "boolean" : "string"
}

/** A name for a new question from its wording: Latin, unique among the names already taken. */
export function questionName(label: string, taken: ReadonlySet<string>): string {
  const base = latinVariableName(label).toLowerCase().slice(0, 40).replace(/_+$/u, "") || "field"
  const safe = VARIABLE_NAME_RE.test(base) && !isStandardField(base) ? base : `q_${base}`
  if (!taken.has(safe)) return safe
  for (let n = 2; ; n++) {
    const candidate = `${safe}_${n}`
    if (!taken.has(candidate)) return candidate
  }
}

/** What a clause's «show» select stands for. */
export type ClauseShow = { kind: "always" } | { kind: "if"; name: string; value: boolean }

export function clauseShow(clause: Pick<TemplateClause, "conditional">): ClauseShow {
  const condition = clause.conditional
  if (!condition) return { kind: "always" }
  const equals = condition.equals
  const value = typeof equals === "boolean" ? equals : String(equals).trim().toLowerCase() !== "false"
  return { kind: "if", name: condition.var, value }
}

export function conditionalOf(show: ClauseShow): TemplateClause["conditional"] {
  return show.kind === "always" ? undefined : { var: show.name, equals: show.value }
}

export const PREVIEW_BLANK = "________"

/** A filled place carries its field: the page lights the places of the question the pointer is on. */
export type PreviewPiece = { text: string } | { value: string; kind: "answer" | "auto" | "blank"; field: string }

export type PreviewClause =
  | { title: string; shown: true; pieces: PreviewPiece[] }
  | { title: string; shown: false; because: string; value: boolean }

/**
 * The contract as the wizard would make it from these answers. A field the CRM fills is named by
 * its label (`autoLabel`); a question without an answer is a blank, as the wizard's preview shows it.
 */
export function previewClauses(
  clauses: readonly Pick<TemplateClause, "title" | "body" | "conditional">[],
  answers: Readonly<Record<string, string | boolean>>,
  autoLabel: (name: string) => string,
): PreviewClause[] {
  const values: Record<string, string | number | boolean> = {}
  for (const [name, value] of Object.entries(answers)) {
    if (value !== "" && value !== undefined) values[name] = value
  }
  return clauses.map((clause) => {
    if (clause.conditional && !conditionHolds(clause.conditional, values)) {
      const show = clauseShow(clause)
      return { title: clause.title, shown: false, because: clause.conditional.var, value: show.kind === "if" ? show.value : true }
    }
    const pieces: PreviewPiece[] = bodyPieces(clause.body).map((piece) => {
      if ("text" in piece) return piece
      if (isStandardField(piece.field)) return { value: autoLabel(piece.field), kind: "auto", field: piece.field }
      const answer = answers[piece.field]
      if (answer === undefined || answer === "" || typeof answer === "boolean") return { value: PREVIEW_BLANK, kind: "blank", field: piece.field }
      return { value: answer, kind: "answer", field: piece.field }
    })
    return { title: clause.title, shown: true, pieces }
  })
}
