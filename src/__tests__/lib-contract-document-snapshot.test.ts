/**
 * The facts a contract document was frozen with (src/lib/clm/document-snapshot.ts; owner 2026-12-07, «5. изменяй»).
 *
 * A protocol, act or amendment out for signing or signed prints the parties, contract number and date its text was
 * built from, not today's requisites. The snapshot goes through JSON (the `signedFacts` column), so what is written
 * must read back as the same facts, and anything else must read back as nothing — the document then prints today's
 * facts, as every document signed before the snapshot did.
 */
import { describe, expect, it } from "vitest"
import { DOCUMENT_SNAPSHOT_VERSION, documentSnapshot, factsToPrint, readDocumentSnapshot } from "@/lib/clm/document-snapshot"
import { documentSigningText, type DocumentFacts } from "@/lib/clm/contract-documents"

const FACTS: DocumentFacts = {
  kind: "acceptance_act",
  number: 2,
  documentDate: new Date("2026-12-31T00:00:00.000Z"),
  validFrom: new Date("2026-12-01T00:00:00.000Z"),
  validTo: null,
  contractNumber: "XS/2026-0042",
  contractDate: new Date("2026-10-03T00:00:00.000Z"),
  contractTitle: "Xidmət müqaviləsi",
  our: { name: "Nümunə Texnologiya MMC", director: "Rəşad Rəhimov" },
  counterparty: { name: "Kaspi Logistika MMC", director: null },
  invoiceNumber: "INV-2026-00017",
  vatRate: 0.18,
}

const TODAY: DocumentFacts = {
  ...FACTS,
  contractNumber: "XS/2026-0042/1",
  our: { name: "Yeni Ad MMC", director: "Başqa Direktor" },
  counterparty: { name: "Kaspi Logistics LLC", director: "Elçin Məmmədov" },
}

/** What the column holds after Postgres: JSON text parsed back. */
const throughJson = (value: unknown) => JSON.parse(JSON.stringify(value))

describe("documentSnapshot / readDocumentSnapshot", () => {
  it("reads back exactly the facts it was written from, through JSON", () => {
    const stored = throughJson(documentSnapshot(FACTS))
    expect(stored.v).toBe(DOCUMENT_SNAPSHOT_VERSION)
    expect(stored.documentDate).toBe("2026-12-31T00:00:00.000Z")
    expect(readDocumentSnapshot(stored)).toEqual(FACTS)
  })

  it("the text built from the read-back facts is the text that was signed", () => {
    const lines = [{ productId: null, name: "Texniki dəstək", unit: "ay", quantity: 1, unitPrice: 970, section: null }]
    const signed = documentSigningText(FACTS, lines, "AZN", "az")
    expect(documentSigningText(readDocumentSnapshot(throughJson(documentSnapshot(FACTS)))!, lines, "AZN", "az")).toBe(signed)
  })

  it("keeps the empty sides and dates a protocol may have", () => {
    const protocol: DocumentFacts = { ...FACTS, kind: "price_protocol", validFrom: null, validTo: null, invoiceNumber: null, counterparty: { name: "—", director: null } }
    expect(readDocumentSnapshot(throughJson(documentSnapshot(protocol)))).toEqual(protocol)
  })

  it("anything that is not exactly a snapshot reads back as nothing", () => {
    const good = throughJson(documentSnapshot(FACTS))
    const broken: unknown[] = [
      null,
      undefined,
      "facts",
      42,
      [],
      {},
      { ...good, v: 2 },
      { ...good, v: "1" },
      { ...good, kind: "letter" },
      { ...good, number: "2" },
      { ...good, number: 2.5 },
      { ...good, vatRate: null },
      { ...good, contractNumber: 42 },
      { ...good, contractTitle: undefined },
      { ...good, invoiceNumber: 17 },
      { ...good, documentDate: "31.12.2026" },
      { ...good, documentDate: "2026-12-31" },
      { ...good, contractDate: null },
      { ...good, validFrom: "not a day" },
      { ...good, validTo: 0 },
      { ...good, our: null },
      { ...good, our: { name: "X" } },
      { ...good, counterparty: { name: 1, director: null } },
      { ...good, counterparty: { name: "X", director: 7 } },
    ]
    for (const value of broken) expect(readDocumentSnapshot(value)).toBeNull()
  })
})

describe("factsToPrint", () => {
  const snapshot = throughJson(documentSnapshot(FACTS))

  it("a document out for signing or signed prints the facts it was frozen with", () => {
    expect(factsToPrint({ status: "signed", signedFacts: snapshot }, TODAY)).toEqual(FACTS)
    expect(factsToPrint({ status: "in_signing", signedFacts: snapshot }, TODAY)).toEqual(FACTS)
  })

  it("a draft or a cancelled document prints today's facts, even with a snapshot left from a recalled send", () => {
    expect(factsToPrint({ status: "draft", signedFacts: snapshot }, TODAY)).toBe(TODAY)
    expect(factsToPrint({ status: "cancelled", signedFacts: snapshot }, TODAY)).toBe(TODAY)
  })

  it("a document signed before snapshots, or with one that does not read, prints today's facts", () => {
    expect(factsToPrint({ status: "signed", signedFacts: null }, TODAY)).toBe(TODAY)
    expect(factsToPrint({ status: "signed" }, TODAY)).toBe(TODAY)
    expect(factsToPrint({ status: "signed", signedFacts: { ...snapshot, v: 99 } }, TODAY)).toBe(TODAY)
  })
})
