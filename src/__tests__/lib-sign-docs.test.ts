import { PDFDocument, degrees } from "pdf-lib"
import { describe, expect, it } from "vitest"
import { canvasDensity } from "@/lib/client/pdf-view"
import { clampPlace, MAX_EACH, MAX_SIGNERS, placeAt, readDraft, readPeopleList, readPlaces, readPlaceValues, sendProblems, swapSigners, templateDraft, withoutSigner, type SignPlace } from "@/lib/sign-docs/places"
import { inspectPdf, mergePdfs } from "@/lib/sign-docs/pdf-file"
import { monthStartIn } from "@/lib/sign-docs/server"
import { signatureFont, stampPdf, type StampSigner } from "@/lib/sign-docs/stamp"
import { documentStatus, linkNotDelivered, rowAction, signerState, type EnvelopeFacts, type SignerFacts } from "@/lib/sign-docs/view"

const place = (over: Partial<SignPlace> = {}): SignPlace => ({ id: "p1", signer: 1, kind: "signature", page: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.05, ...over })
const now = new Date("2026-12-13T10:00:00Z")
const blank = async (rotate = 0) => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([600, 800])
  page.drawText("x", { x: 10, y: 10 })
  if (rotate) page.setRotation(degrees(rotate))
  return Buffer.from(await pdf.save())
}

describe("places to sign", () => {
  it("a place is put with its middle where the person pressed and never leaves the page", () => {
    const page = { width: 595, height: 842 }
    const middle = placeAt("signature", page, { x: 0.5, y: 0.5 })
    expect(middle.x + middle.w / 2).toBeCloseTo(0.5, 3)
    const corner = placeAt("signature", page, { x: 1, y: 1 })
    expect(corner.x + corner.w).toBeLessThanOrEqual(1)
    expect(corner.y + corner.h).toBeLessThanOrEqual(1)
    expect(clampPlace({ x: -1, y: 5, w: 0.2, h: 0.1 })).toEqual({ x: 0, y: 0.9, w: 0.2, h: 0.1 })
  })

  it("what does not read as a place on an existing page of an existing signer is refused whole", () => {
    expect(readPlaces([place()], 1, 1)).toHaveLength(1)
    for (const bad of [{ signer: 2 }, { page: 2 }, { x: 0.9 }, { w: 0 }, { kind: "stamp" as never }, { x: Number.NaN }]) expect(readPlaces([place(bad)], 1, 1), JSON.stringify(bad)).toBeNull()
    expect(readPlaces([place(), place()], 1, 1)).toBeNull() // one id twice
  })

  it("removing or moving a signer keeps every place with its person", () => {
    const places = [place({ id: "a" }), place({ id: "b", signer: 2 }), place({ id: "c", signer: 3 })]
    expect(withoutSigner(places, 2).map((p) => [p.id, p.signer])).toEqual([["a", 1], ["c", 2]])
    expect(swapSigners(places, 1, 3).map((p) => [p.id, p.signer])).toEqual([["a", 3], ["b", 2], ["c", 1]])
  })

  it("nothing goes while a signer has no name or no place for a signature; a date is not a place to sign", () => {
    const draft = readDraft({ signers: [{ fullName: "Aysel" }, { fullName: " " }] })
    expect(sendProblems(readDraft(null), [])).toEqual([{ code: "NO_SIGNERS" }])
    expect(sendProblems(draft, [place({ kind: "date" }), place({ id: "b", signer: 2 })])).toEqual([{ code: "NO_PLACE", signer: 0 }, { code: "SIGNER_NAME", signer: 1 }])
  })

  it("a signer answers for their own text fields only", () => {
    const places = [place({ id: "mine", kind: "text" }), place({ id: "theirs", kind: "text", signer: 2 })]
    expect(readPlaceValues({ theirs: "x" }, places, 1)).toEqual({ ok: false, missing: ["mine"] })
    expect(readPlaceValues({ mine: " Direktor\n ", theirs: "x" }, places, 1)).toEqual({ ok: true, values: { mine: "Direktor" } })
  })
})

describe("how a document stands", () => {
  const signer = (over: Partial<SignerFacts>): SignerFacts => ({ id: "s1", fullName: "Aysel", role: "signer", order: 1, status: "sent", whatsappStatus: "sent", ...over })
  const envelope = (signers: SignerFacts[], over: Partial<EnvelopeFacts> = {}): EnvelopeFacts => ({ status: "sent", expiresAt: null, signers, ...over })

  it("a link whose day has passed is expired though nobody has marked it so", () => {
    expect(documentStatus(null, now)).toBe("draft")
    expect(documentStatus(envelope([], { expiresAt: new Date("2026-12-13T09:59:00Z") }), now)).toBe("expired")
    expect(documentStatus(envelope([], { expiresAt: new Date("2026-12-14T00:00:00Z") }), now)).toBe("waiting")
    expect(documentStatus(envelope([], { status: "voided" }), now)).toBe("recalled")
  })

  it("the turn is mine only after everybody before me has signed", () => {
    const first = signer({}), second = signer({ id: "s2", order: 2, status: "pending", userId: "me" })
    expect(signerState(second, envelope([first, second]), "me", now)).toBe("waiting")
    const signed = signer({ status: "signed" }), invited = { ...second, status: "sent" }
    expect(signerState(invited, envelope([signed, invited]), "me", now)).toBe("turn")
    expect(signerState(invited, envelope([signed, invited]), "someone", now)).toBe("sent")
  })

  it("a refused WhatsApp message is «not delivered» unless the e-mail went", () => {
    expect(linkNotDelivered({ whatsappStatus: "failed", emailSentAt: null })).toBe(true)
    expect(linkNotDelivered({ whatsappStatus: "failed", emailSentAt: now })).toBe(false)
  })

  it("the row offers one thing: sign my turn, else correct a lost number, else remind — the last two to who may", () => {
    const row = (state: "turn" | "not_delivered" | "viewed" | "waiting", id = state) => ({ id, fullName: "x", state, at: null })
    const may = (manage: boolean) => ({ manage, url: (kind: string, id: string) => `${kind}:${id}` })
    expect(rowAction([row("viewed"), row("turn")], may(false))?.url).toBe("sign:turn")
    expect(rowAction([row("viewed"), row("not_delivered")], may(true))?.url).toBe("fix:not_delivered")
    expect(rowAction([row("viewed"), row("waiting")], may(true))?.url).toBe("remind:viewed")
    expect(rowAction([row("viewed")], may(false))).toBeNull()
  })

  it("the month starts at the organization's own midnight", () => {
    expect(monthStartIn("Asia/Baku", new Date("2026-11-30T20:30:00Z")).toISOString()).toBe("2026-11-30T20:00:00.000Z")
    expect(monthStartIn("UTC", new Date("2026-11-30T20:30:00Z")).toISOString()).toBe("2026-11-01T00:00:00.000Z")
    expect(monthStartIn("America/New_York", new Date("2026-03-20T12:00:00Z")).toISOString()).toBe("2026-03-01T05:00:00.000Z")
  })
})

describe("the file", () => {
  const signer = (over: Partial<StampSigner> = {}) =>
    ({ id: "s1", order: 1, role: "signer", status: "signed", fullName: "Aysel Məmmədova", email: null, phone: "+994550000011", signatureMethod: "typed", signaturePayload: { typedName: "Aysel Məmmədova", font: "dancing-script" }, signedAt: new Date("2026-12-13T21:30:00Z"), declinedAt: null, viewedAt: null, signedIpAddress: "203.0.113.1", codeVerifiedAt: null, codeChannel: null, codePhone: null, placeValues: null, ...over }) as unknown as StampSigner
  /** Where the line under a signature was drawn, as fractions of the page as it is shown — read back with pdf.js itself. */
  async function linesShown(bytes: Buffer) {
    const address = new URL("../../public/vendor/pdfjs/pdf.min.mjs", import.meta.url).href
    const lib = (await import(/* @vite-ignore */ address)) as { GlobalWorkerOptions: { workerSrc: string }; getDocument: (o: unknown) => { promise: Promise<{ getPage(n: number): Promise<{ getViewport(o: unknown): { width: number; height: number; convertToViewportPoint(x: number, y: number): [number, number] }; getTextContent(): Promise<{ items: Array<{ str: string; transform: number[] }> }> }> }> } }
    lib.GlobalWorkerOptions.workerSrc = address.replace("pdf.min.mjs", "pdf.worker.min.mjs")
    const doc = await lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
    const page = await doc.getPage(1)
    const view = page.getViewport({ scale: 1 })
    return (await page.getTextContent()).items.filter((i) => i.str.trim()).map((i) => {
      const [x, y] = view.convertToViewportPoint(i.transform[4], i.transform[5])
      return { text: i.str, x: x / view.width, y: y / view.height }
    })
  }

  it.each([0, 90, 180, 270])("a date lands in its place on a page turned by %i degrees, on the organization's clock", async (rotate) => {
    const original = await blank(rotate)
    const at = place({ kind: "date", x: 0.6, y: 0.3, w: 0.2, h: 0.03 })
    const stamped = await stampPdf({ original, places: [at], signers: [signer()], timeZone: "Asia/Baku" })
    const written = (await linesShown(stamped)).find((i) => i.text.includes("2026"))
    expect(written?.text).toBe("14.12.2026") // 21:30 UTC is the next day in Baku
    expect(written!.x).toBeGreaterThanOrEqual(0.6 - 0.005)
    expect(written!.x).toBeLessThan(0.8)
    expect(written!.y).toBeGreaterThan(0.3)
    expect(written!.y).toBeLessThanOrEqual(0.33 + 0.005)
  })

  it("somebody who has not signed leaves nothing on the page", async () => {
    const stamped = await stampPdf({ original: await blank(), places: [place({ kind: "date" })], signers: [signer({ status: "sent", signedAt: null } as never)], timeZone: "UTC" })
    expect((await linesShown(stamped)).map((i) => i.text)).toEqual(["x"])
  })

  it("a Cyrillic name is written in a hand that has Cyrillic", () => {
    expect(signatureFont("Aysel Məmmədova")).toBe("dancing-script")
    expect(signatureFont("Кенан Гулиев")).toBe("caveat")
  })

  it("a turned page is measured as it is shown", async () => {
    expect(await inspectPdf(await blank(90))).toMatchObject({ ok: true, pages: [{ width: 800, height: 600 }] })
    expect(await inspectPdf(Buffer.from("hello"))).toEqual({ ok: false, problem: "NOT_PDF" })
  })

  it("a page is drawn at the screen's density, and never larger than a phone can hold", () => {
    expect(canvasDensity(400, 560, 3)).toBe(3)
    expect(canvasDensity(3000, 4200, 2) ** 2 * 3000 * 4200).toBeLessThanOrEqual(12_000_001)
  })
})

describe("a file for many people", () => {
  it("together ten may sign; a copy each goes to a hundred, and one place is everybody's", () => {
    const signers = Array.from({ length: 150 }, (_, i) => ({ fullName: `Person ${i}` }))
    expect(readDraft({ signers }).signers).toHaveLength(MAX_SIGNERS)
    const draft = readDraft({ signers, each: true })
    expect(draft.signers).toHaveLength(MAX_EACH)
    expect(sendProblems(draft, [])).toEqual([{ code: "NO_PLACE", signer: 0 }])
    expect(sendProblems(draft, [place()])).toEqual([])
  })

  it("a pasted list is read however its columns are apart, and a line without a name is not a person", () => {
    expect(readPeopleList("1. Aynur Məmmədova; 050 123 45 67; aynur@firma.az\r\nТурал Велиев\t+994551112233\n\nleyla@firma.az, Leyla Həsənli\n050 000 00 00\n")).toEqual([
      { fullName: "Aynur Məmmədova", phone: "050 123 45 67", email: "aynur@firma.az" },
      { fullName: "Турал Велиев", phone: "+994551112233", email: "" },
      { fullName: "Leyla Həsənli", phone: "", email: "leyla@firma.az" },
    ])
  })

  it("a template forgets the other side and whoever got a copy", () => {
    const kept = templateDraft(readDraft({ signers: [{ fullName: "Aysel", email: "a@n.az", userId: "u1" }, { fullName: "Müştəri", phone: "0500000000" }], copies: [{ email: "x@y.az" }], message: "Salam" }))
    expect(kept).toMatchObject({ signers: [{ fullName: "Aysel", userId: "u1" }, { fullName: "", phone: "", email: "", userId: null }], copies: [], message: "Salam" })
  })

  it("files are joined in their order, each page as it is shown", async () => {
    const merged = await mergePdfs([await blank(0), await blank(90)])
    expect(await inspectPdf(merged)).toMatchObject({ ok: true, pages: [{ width: 600, height: 800 }, { width: 800, height: 600 }] })
  })
})
