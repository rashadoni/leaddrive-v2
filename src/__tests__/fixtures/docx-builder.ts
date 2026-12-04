/**
 * Builds real .docx files for tests: the parts Word writes (content types, relationships, styles, numbering,
 * headers, comments), so the reader under test is the real mammoth reading a real archive.
 */
import JSZip from "jszip"

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

export interface RunOptions {
  bold?: boolean
  /** Word's highlight colour, e.g. "yellow". */
  highlight?: string
  caps?: boolean
  underline?: boolean
  /** A run's shading colour (`w:shd` fill), e.g. "D9D9D9". */
  shade?: string
}

/** A run of text; "\t" becomes a tab, "\n" a line break. */
export function run(text: string, options: RunOptions = {}): string {
  const props = [
    options.bold ? "<w:b/>" : "",
    options.caps ? "<w:caps/>" : "",
    options.highlight ? `<w:highlight w:val="${options.highlight}"/>` : "",
    options.underline ? '<w:u w:val="single"/>' : "",
    options.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${options.shade}"/>` : "",
  ].join("")
  const parts = text.split(/(\t|\n)/).map((part) =>
    part === "\t" ? "<w:tab/>" : part === "\n" ? "<w:br/>" : part ? `<w:t xml:space="preserve">${esc(part)}</w:t>` : "",
  )
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${parts.join("")}</w:r>`
}

export interface ParagraphOptions {
  /** A style of styles.xml: "Heading1", "Title". */
  style?: string
  /** A list of numbering.xml: 1 — decimal, 2 — bullets. */
  list?: { numId: 1 | 2; level: number }
  align?: "center" | "right" | "both"
}

/** A paragraph of runs (a plain string is one run). */
export function para(runs: string | string[], options: ParagraphOptions = {}): string {
  const body = typeof runs === "string" ? run(runs) : runs.join("")
  const props = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : "",
    options.list ? `<w:numPr><w:ilvl w:val="${options.list.level}"/><w:numId w:val="${options.list.numId}"/></w:numPr>` : "",
    options.align ? `<w:jc w:val="${options.align}"/>` : "",
  ].join("")
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ""}${body}</w:p>`
}

/** A table of rows of cells, each cell one paragraph. */
export function table(rows: string[][]): string {
  return `<w:tbl><w:tblPr/>${rows
    .map((cells) => `<w:tr>${cells.map((cell) => `<w:tc>${para(cell)}</w:tc>`).join("")}</w:tr>`)
    .join("")}</w:tbl>`
}

/** Text Word keeps as a tracked insertion, and text it keeps as a tracked deletion. */
export const inserted = (text: string) => `<w:ins w:id="91" w:author="Hüquqşünas" w:date="2026-12-01T10:00:00Z">${run(text)}</w:ins>`
export const deleted = (text: string) =>
  `<w:del w:id="92" w:author="Hüquqşünas" w:date="2026-12-01T10:00:00Z"><w:r><w:delText xml:space="preserve">${esc(text)}</w:delText></w:r></w:del>`

/** A Word content control still showing its prompt; `alias` is its title in Word. */
export const control = (prompt: string, alias?: string) =>
  `<w:sdt><w:sdtPr>${alias ? `<w:alias w:val="${esc(alias)}"/>` : ""}<w:id w:val="7"/><w:showingPlcHdr/><w:text/></w:sdtPr><w:sdtContent>${run(prompt)}</w:sdtContent></w:sdt>`

/** A comment anchored on a run. */
export const commented = (text: string, id = 0) =>
  `<w:commentRangeStart w:id="${id}"/>${run(text)}<w:commentRangeEnd w:id="${id}"/><w:r><w:commentReference w:id="${id}"/></w:r>`

/** A picture: a drawing pointing at a media part. */
export const picture = () =>
  `<w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><wp:docPr id="1" name="Logo"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`

// A 1×1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
)

export interface DocxOptions {
  /** Paragraphs and tables, in order. */
  body: string[]
  /** Text of a page header. */
  header?: string
  /** Comment texts, by id. */
  comments?: string[]
}

export async function docx(options: DocxOptions): Promise<Buffer> {
  const zip = new JSZip()
  const hasHeader = options.header !== undefined
  const hasComments = (options.comments?.length ?? 0) > 0
  zip.file(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
${hasHeader ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : ""}
${hasComments ? '<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>' : ""}
</Types>`,
  )
  zip.file(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
  )
  zip.file(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
<Relationship Id="rIdImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>
${hasHeader ? '<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' : ""}
${hasComments ? '<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>' : ""}
</Relationships>`,
  )
  zip.file("word/media/logo.png", PNG)
  zip.file(
    "word/styles.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
</w:styles>`,
  )
  const level = (ilvl: number, format: string, text: string) =>
    `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`
  zip.file(
    "word/numbering.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0">${level(0, "decimal", "%1.")}${level(1, "decimal", "%1.%2.")}${level(2, "decimal", "%1.%2.%3.")}</w:abstractNum>
<w:abstractNum w:abstractNumId="1">${level(0, "bullet", "•")}${level(1, "bullet", "o")}</w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`,
  )
  if (hasHeader) {
    zip.file(
      "word/header1.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${para(options.header ?? "")}</w:hdr>`,
    )
  }
  if (hasComments) {
    zip.file(
      "word/comments.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${(options.comments ?? [])
        .map((text, id) => `<w:comment w:id="${id}" w:author="Hüquqşünas">${para(text)}</w:comment>`)
        .join("")}</w:comments>`,
    )
  }
  zip.file(
    "word/document.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">
<w:body>${options.body.join("")}${hasHeader ? '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/></w:sectPr>' : ""}</w:body>
</w:document>`,
  )
  return zip.generateAsync({ type: "nodebuffer" })
}
