/**
 * A contract template from an old Word file (.doc) or a PDF (owner 2026-12-20, «сделай» on «.doc и PDF при загрузке
 * из Word»).
 *
 * The .doc is a real Word 97 file built byte by byte (fixtures/doc97-builder.ts: the Compound File and the piece
 * table as [MS-CFB] and [MS-DOC] lay them out) read by the real reader. The PDF is written by hand (one page,
 * Helvetica, the text placed line by line as a word processor places it) and read back
 * by the very pdf.js the browser uses (public/vendor/pdfjs) — what the page sends the server is what comes out of
 * here. Both end in the same template builder as a .docx, which finds the number, the date, the parties.
 */
import { describe, expect, it } from "vitest"
import { doc97, compoundFile } from "./fixtures/doc97-builder"
import { readWord97, looksLikeWord97, paragraphsOfWordText, Word97Error } from "@/lib/clm/word97-read"
import { paragraphsOfLines, pdfPageLines, plainParagraphsOf, plainWordDocument, PLAIN_LIMITS, type PdfTextItem } from "@/lib/clm/plain-document"
import { wordTemplateDraft } from "@/lib/clm/word-template-draft"

const texts = (doc: Buffer) => readWord97(doc).map((p) => p.text)

describe("an old Word file (.doc)", () => {
  it("reads the main text of a Word 97 file, a piece in two bytes a character and a piece in one", () => {
    const doc = doc97({
      pieces: [
        { text: "XİDMƏT MÜQAVİLƏSİ № 7/2026\r" },
        { text: "Baki, 1 dekabr 2026\r1. Predmet\r", compressed: true },
        { text: "1.1. İcraçı xidməti göstərir.\r" },
      ],
    })
    expect(looksLikeWord97(doc)).toBe(true)
    expect(texts(doc)).toEqual(["XİDMƏT MÜQAVİLƏSİ № 7/2026", "Baki, 1 dekabr 2026", "1. Predmet", "1.1. İcraçı xidməti göstərir."])
  })

  it("reads «compressed» text as Windows-1252: quotes, the dash and the euro come out as Word showed them", () => {
    // 0x93 0x94 — the curly quotes, 0x96 — the en dash, 0x80 — the euro sign
    const raw = String.fromCharCode(0x93) + "Alfa" + String.fromCharCode(0x94) + " " + String.fromCharCode(0x96) + " 100 " + String.fromCharCode(0x80) + "\r"
    expect(texts(doc97({ pieces: [{ text: raw, compressed: true }] }))).toEqual(["“Alfa” – 100 €"])
  })

  it("keeps a field's result and drops its code; a table row is one paragraph of its cells", () => {
    const doc = doc97({
      pieces: [
        { text: "Sayt: \u0013 HYPERLINK \"https://example.az\" \u0014example.az\u0015, səhifə \u0013 PAGE \u00142\u0015\r" },
        { text: "Bank\u0007AZ00NABZ00000000000000000001\u0007\u0007Son söz\r" },
      ],
    })
    expect(readWord97(doc)).toEqual([
      { text: "Sayt: example.az, səhifə 2", table: null },
      { text: "Bank — AZ00NABZ00000000000000000001", table: 0 },
      { text: "Son söz", table: null },
    ])
  })

  it("finds the table stream either way, past property runs, and a stream small enough for the mini stream", () => {
    const doc = doc97({ pieces: [{ text: "Qısa müqavilə\r" }], table: "0Table", withPrc: true, smallWordStream: true })
    expect(texts(doc)).toEqual(["Qısa müqavilə"])
  })

  it("reads the contract's own text, not a Word file embedded in it", () => {
    const doc = doc97({ pieces: [{ text: "Əsas müqavilə\r" }], embedded: [{ text: "Daxil edilmiş sənəd\r" }] })
    expect(texts(doc)).toEqual(["Əsas müqavilə"])
  })

  it("refuses what it cannot read: a password, Word 95, a file that is not a compound file, a cut file", () => {
    expect(() => readWord97(doc97({ pieces: [{ text: "Gizli\r" }], encrypted: true }))).toThrow(Word97Error)
    expect(() => readWord97(doc97({ pieces: [{ text: "Köhnə\r" }], nFib: 0x68 }))).toThrow(Word97Error)
    expect(() => readWord97(Buffer.from("PK\u0003\u0004 a docx renamed"))).toThrow(Word97Error)
    expect(looksLikeWord97(Buffer.from("PK\u0003\u0004"))).toBe(false)
    const whole = doc97({ pieces: [{ text: "Müqavilə ".repeat(400) + "\r" }] })
    expect(() => readWord97(whole.subarray(0, 1200))).toThrow(Word97Error)
    // a compound file with no Word document in it — an Excel file renamed
    expect(() => readWord97(compoundFile([{ name: "Workbook", data: Buffer.alloc(5000) }]))).toThrow(Word97Error)
  })

  it("drops pictures, note marks and soft hyphens; keeps a non-breaking hyphen and line breaks as spaces", () => {
    expect(paragraphsOfWordText("Şə\u001fkil\u0001 burada\u0002\u000bsətir\u001e2\rİkinci\fÜçüncü\r")).toEqual([
      { text: "Şəkil burada sətir-2", table: null },
      { text: "İkinci", table: null },
      { text: "Üçüncü", table: null },
    ])
  })

  it("becomes a template as a .docx does: the number, the date and both parties are found", () => {
    const doc = doc97({
      pieces: [
        {
          text: [
            "XİDMƏT MÜQAVİLƏSİ № 7/2026",
            "Bakı şəhəri\t\t\t«___» ________ 2026-cı il",
            "«Nümunə Texnologiya» MMC (VÖEN 1234567891), direktor ____________ şəxsində, bundan sonra — «İcraçı», bir tərəfdən, və ____________, bundan sonra — «Sifarişçi», digər tərəfdən, bu müqaviləni bağladılar.",
            "1. Müqavilənin predmeti",
            "1.1. İcraçı xidməti ____ iş günü ərzində göstərir.",
            "",
          ].join("\r"),
        },
      ],
    })
    const draft = wordTemplateDraft(plainWordDocument(readWord97(doc)), { fileName: "Xidmət.doc", ours: [] })
    expect(draft.clauses.map((c) => c.title)).toContain("1. Müqavilənin predmeti")
    expect(draft.roles).toEqual(["İcraçı", "Sifarişçi"])
    const kinds = draft.places.map((p) => (p.choice.kind === "field" ? p.choice.field : p.choice.kind))
    expect(kinds).toContain("contract_number")
    expect(kinds).toContain("contract_date")
  })
})

/** A one-page PDF with the lines placed where given, in Helvetica (bold where asked) — built by hand, as a file is. */
function handWrittenPdf(lines: Array<{ text: string; x: number; y: number; bold?: boolean }>): Uint8Array {
  const escape = (text: string) => text.replace(/[\\()]/gu, (c) => `\\${c}`)
  const content = lines.map((l) => `BT /${l.bold ? "F2" : "F1"} 11 Tf ${l.x} ${l.y} Td (${escape(l.text)}) Tj ET`).join("\n")
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
  ]
  let out = "%PDF-1.4\n"
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, "latin1"))
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = Buffer.byteLength(out, "latin1")
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, "latin1"))
}

/** A line of a PDF page as pdf.js gives it: the text and where it stands. */
const item = (str: string, x: number, y: number, size = 11, width = str.length * size * 0.5): PdfTextItem => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width,
  height: size,
})

describe("a PDF's lines into paragraphs", () => {
  it("puts a page's pieces into lines top to bottom and joins a paragraph's lines", () => {
    const page = pdfPageLines([
      item("bağladılar.", 72, 686),
      item("Bu müqaviləni tərəflər aşağıdakı", 72, 700),
      item("şərtlərlə", 260, 700),
      item("XİDMƏT MÜQAVİLƏSİ", 200, 740, 14),
    ])
    expect(page.map((l) => l.text)).toEqual(["XİDMƏT MÜQAVİLƏSİ", "Bu müqaviləni tərəflər aşağıdakı şərtlərlə", "bağladılar."])
    expect(paragraphsOfLines([page])).toEqual(["XİDMƏT MÜQAVİLƏSİ", "Bu müqaviləni tərəflər aşağıdakı şərtlərlə bağladılar."])
  })

  it("starts a paragraph at a clause number, after a wide gap and after a short line that ended a sentence", () => {
    const line = (text: string, y: number, x = 72, width?: number) => item(text, x, y, 11, width ?? 450)
    const page = pdfPageLines([
      line("1. Müqavilənin predmeti", 700, 72, 140),
      line("1.1. İcraçı Sifarişçiyə proqram təminatı üzrə xidmət göstərir və bu xidmətin", 686),
      line("həcmi Əlavə 1-də göstərilir.", 672, 72, 160),
      line("Ödəniş hər ay aparılır.", 640, 72, 140),
      line("1.2. Xidmətin müddəti bir ildir.", 626, 72, 200),
    ])
    expect(paragraphsOfLines([page])).toEqual([
      "1. Müqavilənin predmeti",
      "1.1. İcraçı Sifarişçiyə proqram təminatı üzrə xidmət göstərir və bu xidmətin həcmi Əlavə 1-də göstərilir.",
      "Ödəniş hər ay aparılır.",
      "1.2. Xidmətin müddəti bir ildir.",
    ])
  })

  it("joins a word broken at the line's end, and drops page numbers and the line every page repeats", () => {
    const body = [
      ["1. Bu müqavilənin şərtləri tərəflər üçün məcburi-", "dir və dəyişdirilmir."],
      ["2. İcraçı xidməti vaxtında göstərməyə borclu-", "dur."],
      ["3. Mübahisələr Bakı şəhərinin məhkəmə-", "lərində həll edilir."],
    ]
    const page = (n: number) =>
      pdfPageLines([
        item(`«Nümunə» MMC — Xidmət müqaviləsi № ${n}/2026`, 72, 800, 9),
        item(body[n - 1][0], 72, 700, 11, 450),
        item(body[n - 1][1], 72, 686, 11, 150),
        item(`səhifə ${n} / 3`, 280, 40, 9),
      ])
    expect(paragraphsOfLines([page(1), page(2), page(3)])).toEqual([
      "1. Bu müqavilənin şərtləri tərəflər üçün məcburidir və dəyişdirilmir.",
      "2. İcraçı xidməti vaxtında göstərməyə borcludur.",
      "3. Mübahisələr Bakı şəhərinin məhkəmələrində həll edilir.",
    ])
  })

  it("reads a PDF drawn from a contract back through the browser's own pdf.js", async () => {
    const placed: Array<{ text: string; x: number; y: number; bold?: boolean }> = []
    let y = 780
    const write = (text: string, options: { bold?: boolean; gap?: number; x?: number } = {}) => {
      placed.push({ text, x: options.x ?? 60, y, bold: options.bold })
      y -= options.gap ?? 15
    }
    write("XIDMET MUQAVILESI No 7/2026", { bold: true, x: 200, gap: 30 })
    write("Baki seheri                                                   \"___\" ________ 2026-ci il", { gap: 30 })
    write("\"Numune Texnologiya\" MMC, direktor ____________ sexsinde, bundan sonra - \"Icraci\", bir terefden,")
    write("ve ____________, bundan sonra - \"Sifarisci\", diger terefden, bu muqavileni bagladilar.", { gap: 30 })
    write("1. Muqavilenin predmeti", { bold: true })
    write("1.1. Icraci xidmeti ____ is gunu erzinde gosterir.")
    const bytes = handWrittenPdf(placed)

    const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
    const lib = (await import(/* @vite-ignore */ address)) as {
      GlobalWorkerOptions: { workerSrc: string }
      getDocument: (o: unknown) => { promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: PdfTextItem[] }> }> }> }
    }
    lib.GlobalWorkerOptions.workerSrc = address.replace("pdf.min.mjs", "pdf.worker.min.mjs")
    const doc = await lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
    const lines = pdfPageLines((await (await doc.getPage(1)).getTextContent()).items)
    const paragraphs = paragraphsOfLines([lines])
    expect(paragraphs).toEqual([
      "XIDMET MUQAVILESI No 7/2026",
      "Baki seheri \"___\" ________ 2026-ci il",
      "\"Numune Texnologiya\" MMC, direktor ____________ sexsinde, bundan sonra - \"Icraci\", bir terefden, ve ____________, bundan sonra - \"Sifarisci\", diger terefden, bu muqavileni bagladilar.",
      "1. Muqavilenin predmeti",
      "1.1. Icraci xidmeti ____ is gunu erzinde gosterir.",
    ])

    // …and what the page sends is a template as from a .docx: a clause and the blanks to fill.
    const draft = wordTemplateDraft(plainWordDocument(plainParagraphsOf(paragraphs)!), { fileName: "Xidmet.pdf", ours: [] })
    expect(draft.clauses.map((c) => c.title)).toContain("1. Muqavilenin predmeti")
    expect(draft.places.length).toBeGreaterThan(0)
  })
})

describe("what the route takes from the page", () => {
  it("takes an array of strings within the limits, cleaned; refuses anything else", () => {
    expect(plainParagraphsOf(["  Bir\u0000 iki ", "", "üç"])).toEqual(["Bir iki", "üç"])
    expect(plainParagraphsOf([])).toBeNull()
    expect(plainParagraphsOf(["", "  "])).toBeNull()
    expect(plainParagraphsOf("Bir")).toBeNull()
    expect(plainParagraphsOf([1, "iki"])).toBeNull()
    expect(plainParagraphsOf(["x".repeat(PLAIN_LIMITS.chars + 1)])).toBeNull()
    expect(plainParagraphsOf(Array.from({ length: PLAIN_LIMITS.paragraphs + 1 }, () => "a"))).toBeNull()
  })
})
