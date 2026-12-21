/**
 * What makes a template unusable, found when it is saved rather than when a contract is made from it.
 *
 * The substituter (clause-substituter.ts) reads only `{{[A-Za-z_][A-Za-z0-9_]*}}` and refuses a
 * template whose clause or condition names a variable the template does not declare. Before this
 * check both slipped through the template page: a variable «mal_adı» was saved, `{{mal_adı}}` stayed
 * in the contract as written, and a reference to an undeclared variable broke every contract made
 * from the template. The template page shows each problem in words (contractTemplates.check*).
 */
import type { TemplateClause, TemplateVariable } from "./types"

export const VARIABLE_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export type TemplateProblem =
  /** A variable's name has letters other than Latin, digits and «_». */
  | { code: "variable_name"; name: string }
  /** `{{…}}` in a clause that is no variable name — it would stay in the text as written. */
  | { code: "bad_reference"; clause: string; text: string }
  /** `{{name}}` in a clause, but the template has no such variable. */
  | { code: "undeclared"; clause: string; name: string }
  /** A clause's condition looks at a variable the template does not have. */
  | { code: "condition_variable"; clause: string; name: string }

const ANY_REF_RE = /\{\{([^{}]*)\}\}/g

export function templateProblems(
  clauses: readonly Pick<TemplateClause, "title" | "body" | "conditional">[],
  variables: readonly Pick<TemplateVariable, "name">[],
): TemplateProblem[] {
  const problems: TemplateProblem[] = []
  const declared = new Set<string>()
  for (const v of variables) {
    declared.add(v.name)
    if (!VARIABLE_NAME_RE.test(v.name)) problems.push({ code: "variable_name", name: v.name })
  }
  for (const clause of clauses) {
    const seen = new Set<string>()
    for (const match of clause.body.matchAll(ANY_REF_RE)) {
      const inner = match[1].trim()
      if (seen.has(match[0])) continue
      seen.add(match[0])
      if (!VARIABLE_NAME_RE.test(inner)) {
        problems.push({ code: "bad_reference", clause: clause.title, text: match[0] })
      } else if (!declared.has(inner)) {
        problems.push({ code: "undeclared", clause: clause.title, name: inner })
      }
    }
    const condition = clause.conditional?.var
    if (condition && !declared.has(condition)) {
      problems.push({ code: "condition_variable", clause: clause.title, name: condition })
    }
  }
  return problems
}

/** A Latin name to suggest for a variable a person spelled in their own letters: «mal_adı» → «mal_adi». */
export function latinVariableName(name: string): string {
  const map: Record<string, string> = {
    ə: "e", Ə: "E", ı: "i", İ: "I", ö: "o", Ö: "O", ü: "u", Ü: "U", ş: "sh", Ş: "Sh", ç: "ch", Ç: "Ch", ğ: "g", Ğ: "G",
    а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
    н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
    ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  }
  const latin = [...name.trim()]
    .map((ch) => map[ch] ?? map[ch.toLowerCase()] ?? ch)
    .join("")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
  return /^[0-9]/.test(latin) ? `_${latin}` : latin || "field"
}
