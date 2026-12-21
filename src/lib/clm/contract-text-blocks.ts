/**
 * How a contract's plain text reads as a document (audit 2026-12-03): the first line in capitals is its name,
 * «1. Müqavilənin predmeti» followed by «1.1. …» is a clause heading, the rest are paragraphs. «Просмотр документа»
 * drew the text in a typewriter font and the editor opened it as one run of paragraphs, so the outline was empty.
 * Pure: the preview and the editor's seed read it the same way, and the text itself never changes.
 */
export type ContractTextBlockKind = "title" | "heading" | "paragraph"
export interface ContractTextBlock {
  kind: ContractTextBlockKind
  text: string
}

const HEADING = /^(\d+)\.\s+\S/
const MAX_TITLE = 80
const MAX_HEADING = 100

const isCapitals = (line: string) => line === line.toUpperCase() && line !== line.toLowerCase()

/**
 * The kind of the line at `index` among the document's non-empty lines (already trimmed). A heading needs its own
 * sub-clause right after it («2.» then «2.1»), so a numbered list item or a sentence that happens to start with a
 * number stays a paragraph.
 */
export function contractLineKind(lines: readonly string[], index: number): ContractTextBlockKind {
  const line = lines[index]
  if (index === 0 && line.length <= MAX_TITLE && isCapitals(line)) return "title"
  const m = HEADING.exec(line)
  if (m && line.length <= MAX_HEADING) {
    const next = lines[index + 1]
    if (next !== undefined && next.startsWith(`${m[1]}.1`)) return "heading"
  }
  return "paragraph"
}

export function contractTextBlocks(text: string | null | undefined): ContractTextBlock[] {
  const lines = (text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  return lines.map((line, index) => ({ kind: contractLineKind(lines, index), text: line }))
}
