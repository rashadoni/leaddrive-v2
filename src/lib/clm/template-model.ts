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
 *   - the preview: the contract as the manager would get it from sample answers.
 */
import { conditionHolds } from "@/lib/contract-lifecycle/clause-substituter"
import { latinVariableName, VARIABLE_NAME_RE } from "@/lib/contract-lifecycle/template-check"
import type { TemplateClause, TemplateVariable } from "@/lib/contract-lifecycle/types"
import { isStandardField, STANDARD_FIELD_NAMES } from "@/lib/clm/standard-fields"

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
 * condition names — declared, not required, so the substituter knows it. A standard field the
 * template had declared keeps its own settings.
 */
export function variablesToSave(
  clauses: readonly Pick<TemplateClause, "body" | "conditional">[],
  questions: readonly TemplateQuestion[],
): TemplateQuestion[] {
  const { auto } = templateOutline(clauses, questions)
  const declared = new Map(questions.map((q) => [q.name, q]))
  const own = questions.filter((q) => !isStandardField(q.name))
  const standard = auto.map((name) => declared.get(name) ?? { name, type: standardFieldType(name), required: false })
  return [...own, ...standard]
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

export type PreviewPiece = { text: string } | { value: string; kind: "answer" | "auto" | "blank" }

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
      if (isStandardField(piece.field)) return { value: autoLabel(piece.field), kind: "auto" }
      const answer = answers[piece.field]
      if (answer === undefined || answer === "" || typeof answer === "boolean") return { value: PREVIEW_BLANK, kind: "blank" }
      return { value: answer, kind: "answer" }
    })
    return { title: clause.title, shown: true, pieces }
  })
}
