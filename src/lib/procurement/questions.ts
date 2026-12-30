/**
 * What a supplier is asked besides the price: «does it have a warranty», «how do you deliver». One shape for a tender's questions
 * and for an information request before a purchase. Pure: the form, the supplier's page and the server read it here.
 */
export type QuestionKind = "yes_no" | "text"
export interface AskedQuestion { id: string; text: string; kind: QuestionKind; /** No answer goes without it. */ must: boolean }
export const MAX_ASKED = 30
export const MAX_ANSWER = 2000
/** By the question's id; a yes-or-no one holds `yes` or `no`. */
export type Answers = Record<string, string>

export function readAskedQuestions(raw: unknown): AskedQuestion[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ASKED) return null
  const out: AskedQuestion[] = []
  for (const [index, one] of raw.entries()) {
    const row = (one ?? {}) as Record<string, unknown>, text = typeof row.text === "string" ? row.text.trim() : ""
    if (text.length < 3 || text.length > 500 || (row.kind !== "yes_no" && row.kind !== "text")) return null
    out.push({ id: `q${index + 1}`, text, kind: row.kind, must: row.must === true })
  }
  return new Set(out.map((one) => one.text.toLocaleLowerCase("az"))).size === out.length ? out : null
}

/** The answers to what was asked and to nothing else; the first unanswered «must» is named. */
export function readAnswers(questions: readonly AskedQuestion[], raw: unknown): { ok: true; answers: Answers } | { ok: false; questionId: string } {
  const given = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>, answers: Answers = {}
  for (const one of questions) {
    const said = typeof given[one.id] === "string" ? (given[one.id] as string).trim().slice(0, MAX_ANSWER) : ""
    if (said && (one.kind === "text" || said === "yes" || said === "no")) answers[one.id] = said
    else if (one.must) return { ok: false, questionId: one.id }
  }
  return { ok: true, answers }
}
