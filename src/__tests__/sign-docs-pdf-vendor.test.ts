import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { PDFDocument } from "pdf-lib"
import { describe, expect, it } from "vitest"

/** pdf.js is served as files, outside the bundler: these are the files, whole and of one version. */
const DIR = path.join(process.cwd(), "public/vendor/pdfjs")

describe("pdf.js beside the app", () => {
  it("the library, its worker and the README name one version", () => {
    const version = /pdfjs-dist` (\d+\.\d+\.\d+)/.exec(readFileSync(path.join(DIR, "README.md"), "utf8"))![1]
    for (const file of ["pdf.min.mjs", "pdf.worker.min.mjs"]) expect(readFileSync(path.join(DIR, file), "utf8"), file).toContain(version)
    expect(existsSync(path.join(DIR, "LICENSE"))).toBe(true)
    expect(existsSync(path.join(DIR, "standard_fonts/LiberationSans-Regular.ttf"))).toBe(true)
  })

  it("opens a PDF", async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage([300, 400])
    pdf.addPage([400, 300])
    const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
    const lib = (await import(/* @vite-ignore */ address)) as { GlobalWorkerOptions: { workerSrc: string }; getDocument(o: unknown): { promise: Promise<{ numPages: number }> } }
    lib.GlobalWorkerOptions.workerSrc = address.replace("pdf.min.mjs", "pdf.worker.min.mjs")
    expect((await lib.getDocument({ data: await pdf.save(), isEvalSupported: false, verbosity: 0 }).promise).numPages).toBe(2)
  })

  it("is loaded from this site only, with the handwriting the file is signed with", () => {
    const view = readFileSync(path.join(process.cwd(), "src/lib/client/pdf-view.ts"), "utf8")
    expect(view).toContain('const BASE = "/vendor/pdfjs"')
    expect(view).toContain("isEvalSupported: false")
    const page = readFileSync(path.join(process.cwd(), "src/app/sign/[token]/page.tsx"), "utf8")
    expect(page).not.toContain("fonts.googleapis.com")
    for (const font of ["dancing-script-600.woff2", "caveat-600.woff2"]) expect(existsSync(path.join(process.cwd(), "public/vendor/sign-fonts", font)), font).toBe(true)
  })
})
