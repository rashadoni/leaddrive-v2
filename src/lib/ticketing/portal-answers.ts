/**
 * The customer's side of the desk: which ready answers to show before they write, and what to call their request.
 * Pure: the portal's page and its tests read the same rules.
 */
export interface ReadyAnswer { id: string; title: string; content: string; tags: string[]; category: { id: string; name: string } | null }

/** Letters as they are read aloud: «çatdırılma» is found by «catdirilma». */
const fold = (text: string) => text.toLocaleLowerCase("az").replace(/i̇/g, "i").replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")
/** The beginning of a word carries its meaning in all three languages; endings change with the case. */
const stems = (text: string) => [...new Set(fold(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3).map((word) => word.slice(0, 5)))]

/** Articles of the chosen kind, those that also speak of the typed words first. Nothing alike — nothing is shown. */
export function readyAnswers<T extends ReadyAnswer>(articles: readonly T[], asked: { kind: string; text?: string }, most = 3): T[] {
  const kind = stems(asked.kind)
  const words = stems(asked.text ?? "")
  return articles
    .map((article, index) => {
      const head = stems(`${article.title} ${article.tags.join(" ")}`)
      const ofKind = article.category !== null && fold(article.category.name) === fold(asked.kind)
      const score = (ofKind ? 3 : 0) + kind.filter((stem) => head.includes(stem)).length * 2 + words.filter((stem) => head.includes(stem)).length * 2
      return { article, index, score }
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, most)
    .map((row) => row.article)
}

/** One field is enough: the request is called by the first sentence of what they wrote. */
export function requestTitle(text: string, most = 90): string {
  const line = text.trim().split(/\n/)[0].replace(/\s+/g, " ").trim()
  const sentence = /^.{8,}?[.!?…](?=\s|$)/u.exec(line)?.[0].replace(/[.…]+$/u, "") ?? line
  if (sentence.length <= most) return sentence
  const cut = sentence.slice(0, most - 1)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), most / 2)).trimEnd()}…`
}

/** Sent, being looked at, answered, solved: the portal does not say who looks, only that somebody does. */
export function customerStep(ticket: { status: string; firstResponseAt?: string | null }, answered = false): 0 | 1 | 2 | 3 {
  if (ticket.status === "resolved" || ticket.status === "closed") return 3
  if (answered || ticket.firstResponseAt || ticket.status === "waiting") return 2
  return ticket.status === "in_progress" ? 1 : 0
}
