/**
 * How a knowledge-base article is read (2026-12-28, owner: «убери знаки «\n» в старых статьях»). The form is a plain
 * text field, so an article is lines, «## » headings and «- » lists; the screens put it out as HTML, and every company's
 * article stood as one lump with its «##» in it. An article that is HTML already is left as it is.
 *
 * Pure. The result still goes through `sanitizeRichHtml`: that is the boundary, this only lays the text out.
 */
const HTML = /<(?:p|div|h[1-6]|ul|ol|li|table|br|hr|blockquote|a|b|i|u|em|strong|img|span|font|pre|code)(?:\s[^>]*)?\/?>/i

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")

/** The first articles were written with the two characters «\n» for a line break. One with real breaks means what it says. */
export function articleLines(content: string): string {
  const text = content.replace(/\r\n?/g, "\n")
  return text.includes("\n") ? text : text.replace(/(?:\\r)?\\n/g, "\n")
}

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/\[([^\][]+)\]\((https?:\/\/[^\s()"']+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
}

export function articleHtml(content: string | null | undefined): string {
  if (!content) return ""
  if (HTML.test(content)) return content
  const html: string[] = []
  const list = { tag: "" as "" | "ul" | "ol", items: [] as string[] }
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length) html.push(`<p>${paragraph.join("<br>")}</p>`)
    if (list.tag) html.push(`<${list.tag}>${list.items.map((item) => `<li>${item}</li>`).join("")}</${list.tag}>`)
    paragraph = []
    list.tag = ""
    list.items = []
  }
  for (const raw of articleLines(content).split("\n")) {
    const line = raw.trim()
    const heading = /^(#{1,6})\s+(.+)$/.exec(line)
    const item = /^(?:([-*•])|\d{1,3}[.)])\s+(.+)$/.exec(line)
    if (!line) {
      flush()
    } else if (heading) {
      flush()
      // The article's own title is the page's h1.
      const level = Math.min(Math.max(heading[1].length, 2), 4)
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`)
    } else if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      flush()
      html.push("<hr>")
    } else if (item) {
      const tag = item[1] ? "ul" : "ol"
      if (list.tag !== tag) {
        flush()
        list.tag = tag
      }
      list.items.push(inline(item[2]))
    } else {
      if (list.tag) flush()
      paragraph.push(inline(line))
    }
  }
  flush()
  return html.join("")
}

/** One line for a list of articles: the words without their marks. */
export function articleSummary(content: string | null | undefined, most = Infinity): string {
  if (!content) return ""
  const plain = articleLines(content)
    .replace(/<[^>]+>/g, " ")
    .replace(/^\s*(?:#{1,6}|[-*•])\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\[(.+?)\]\(.+?\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
  return plain.length > most ? `${plain.slice(0, most)}…` : plain
}
