/**
 * A stored or answered row as text, with nothing random left in it: a record's id, a file's name and a token are
 * letters and digits, and once in a few hundred runs one of them holds the very sum the test says is not there
 * (27.12.2026: «1400» in an id stopped a release).
 */
export const withoutIds = (rows: unknown) => JSON.stringify(rows, (key, value) => {
  if (/^id$|Id$|At$/.test(key)) return undefined
  return typeof value === "string" ? value.replace(/(?<![A-Za-z0-9-])(?=[a-z-]*\d)[a-z0-9-]{16,}(?![A-Za-z0-9-])/g, "…") : value
})
