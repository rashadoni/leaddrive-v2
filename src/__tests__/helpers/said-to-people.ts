/**
 * What an answer says, without the marks no person reads: ids, links, moments and seals are random letters and digits, and once in a few
 * hundred runs a price looked for «nowhere in the answer» is found inside one (2026-12-30, a release stood on it).
 */
export function saidToPeople(answer: unknown): string {
  const mark = (value: string) => /^[a-z0-9_-]{16,}$/i.test(value) || /^\d{4}-\d{2}-\d{2}T/.test(value) || /^([0-9A-F]{4}-)+[0-9A-F]{4}$/i.test(value)
  const text = typeof answer === "string" ? answer : JSON.stringify(answer, (_key, value) => (typeof value === "string" && mark(value) ? "" : value))
  return text.replace(/https?:\/\/[^\s"'<>]+/g, (link) => link.replace(/[0-9a-f]{16,}|c[a-z0-9]{20,}/gi, "")).replace(/([0-9A-F]{4}-){3,}[0-9A-F]{4}/gi, "")
}
