import { describe, expect, it } from "vitest"
import {
  quoteAddressee,
  quoteBuyerName,
  quoteCustomerChoiceOf,
  quoteCustomerKind,
  quoteCustomerLinksOf,
  quoteCustomerRows,
  quoteRecipientContactId,
  resolveQuoteCustomer,
  type QuoteCustomerLinks,
} from "@/lib/cpq/quote-customer"

/**
 * Who a quote is for (owner 2026-12-07: «кп может быть и конкретному человеку и компании так как может
 * запросить физ лицо»): the rules the card, the PDF, the customer's page, the send panel and the contract
 * all read. The routes on a real Postgres are in `quote-client-link-postgres.test.ts`; here — every
 * branch of the rule, with a stand-in for the three tables that records what it was asked.
 */
const ORG = "org-1"
const NOBODY: QuoteCustomerLinks = { dealId: null, companyId: null, contactId: null }

function db(rows: { deals?: string[]; companies?: string[]; contacts?: Record<string, string | null>; companyPeople?: Record<string, string[]> } = {}) {
  const asked: string[] = []
  const found = <T,>(table: string, pick: (id: string) => T | null) => ({
    findFirst: async ({ where }: { where: { id: string; organizationId: string } }) => {
      asked.push(`${table}:${where.id}`)
      return where.organizationId === ORG ? pick(where.id) : null
    },
  })
  return {
    asked,
    client: {
      deal: found("deal", (id) => (rows.deals?.includes(id) ? { id } : null)),
      company: found("company", (id) => (rows.companies?.includes(id) ? { id } : null)),
      contact: {
        ...found("contact", (id) => (rows.contacts && id in rows.contacts ? { id, companyId: rows.contacts[id] } : null)),
        findMany: async ({ where }: { where: { companyId: string } }) => {
          asked.push(`people:${where.companyId}`)
          return (rows.companyPeople?.[where.companyId] ?? []).slice(0, 2).map((id) => ({ id }))
        },
      },
    } as never,
  }
}
const ALL = { companies: true, contacts: true }
const decide = (client: never, existing: QuoteCustomerLinks, named: Partial<QuoteCustomerLinks>, may = ALL) =>
  resolveQuoteCustomer(client, { organizationId: ORG, existing, named, may })

describe("who the quote names", () => {
  it("the buyer is the typed name, else the company, else the person, else the deal's company", () => {
    const everyone = { customerName: " ACME ", company: { name: "Oyuncaq mağazası" }, contact: { fullName: "Azad" }, deal: { name: "D", company: { name: "Deal Co" } } }
    expect(quoteBuyerName(everyone)).toBe("ACME")
    expect(quoteBuyerName({ ...everyone, customerName: "  " })).toBe("Oyuncaq mağazası")
    expect(quoteBuyerName({ customerName: null, contact: { fullName: "Leyla Kərimova" } })).toBe("Leyla Kərimova")
    expect(quoteBuyerName({ deal: { name: "D", company: { name: "Deal Co" } } })).toBe("Deal Co")
    expect(quoteBuyerName({ deal: { name: "D", company: null } })).toBeNull()
    expect(quoteBuyerName({})).toBeNull()
  })

  it("a company's person is the addressee; a private person is the buyer, not an addressee", () => {
    expect(quoteAddressee({ company: { name: "Oyuncaq mağazası" }, contact: { fullName: "Azad Gülmuradov" } })).toBe("Azad Gülmuradov")
    expect(quoteAddressee({ company: null, contact: { fullName: "Leyla Kərimova" } })).toBeNull()
    expect(quoteAddressee({ company: { name: "Oyuncaq mağazası" } })).toBeNull()
  })

  it("the kind is the deal, else the person, else the company", () => {
    expect(quoteCustomerKind({ dealId: "d" })).toBe("deal")
    expect(quoteCustomerKind({ companyId: "c", contactId: "p" })).toBe("person")
    expect(quoteCustomerKind({ companyId: "c" })).toBe("company")
    expect(quoteCustomerKind({})).toBeNull()
  })
})

describe("what a save makes of the quote's customer", () => {
  it("a request that repeats what the quote holds changes nothing and looks nobody up", async () => {
    const { client, asked } = db()
    const held = { dealId: null, companyId: "c-old", contactId: "p-1" }
    expect(await decide(client, held, held)).toEqual({ ok: true, links: held, changed: false })
    // A tab from before this day knows only the deal.
    expect(await decide(client, held, { dealId: null })).toEqual({ ok: true, links: held, changed: false })
    expect(await decide(client, held, {})).toEqual({ ok: true, links: held, changed: false })
    expect(asked).toEqual([])
  })

  it("a deal named drops the company and the person", async () => {
    const { client } = db({ deals: ["d-1"] })
    expect(await decide(client, { dealId: null, companyId: "c-1", contactId: "p-1" }, { dealId: "d-1" })).toEqual({
      ok: true, links: { dealId: "d-1", companyId: null, contactId: null }, changed: true,
    })
  })

  it("a person named brings their own company, whatever the request says beside them, and drops the deal", async () => {
    const { client } = db({ contacts: { "p-1": "c-own", "p-2": null } })
    expect(await decide(client, { dealId: "d-1", companyId: null, contactId: null }, { dealId: null, contactId: "p-1", companyId: "c-other" })).toEqual({
      ok: true, links: { dealId: null, companyId: "c-own", contactId: "p-1" }, changed: true,
    })
    // A private person: nobody's company.
    expect(await decide(client, NOBODY, { contactId: "p-2", companyId: "c-other" })).toEqual({
      ok: true, links: { dealId: null, companyId: null, contactId: "p-2" }, changed: true,
    })
    // Named alone over a deal: the deal goes.
    expect((await decide(client, { dealId: "d-1", companyId: null, contactId: null }, { contactId: "p-2" }))).toMatchObject({ links: { dealId: null, contactId: "p-2" } })
  })

  it("a company named alone drops whoever was on the quote before", async () => {
    const { client } = db({ companies: ["c-2"] })
    expect(await decide(client, { dealId: null, companyId: "c-1", contactId: "p-1" }, { companyId: "c-2", contactId: "p-1", dealId: null })).toEqual({
      ok: true, links: { dealId: null, companyId: "c-2", contactId: null }, changed: true,
    })
  })

  it("taking the person off keeps the company; taking everybody off leaves nobody", async () => {
    const { client, asked } = db()
    expect(await decide(client, { dealId: null, companyId: "c-1", contactId: "p-1" }, { contactId: null })).toEqual({
      ok: true, links: { dealId: null, companyId: "c-1", contactId: null }, changed: true,
    })
    expect(await decide(client, { dealId: "d-1", companyId: null, contactId: null }, { dealId: null, companyId: null, contactId: null })).toEqual({
      ok: true, links: NOBODY, changed: true,
    })
    expect(asked).toEqual([])
  })

  it("a deal together with a company or a person is refused before anybody is looked up", async () => {
    const { client, asked } = db({ deals: ["d-1"], companies: ["c-1"], contacts: { "p-1": null } })
    expect(await decide(client, NOBODY, { dealId: "d-1", companyId: "c-1" })).toMatchObject({ ok: false, code: "CUSTOMER_AMBIGUOUS", status: 400 })
    expect(await decide(client, NOBODY, { dealId: "d-1", contactId: "p-1" })).toMatchObject({ ok: false, code: "CUSTOMER_AMBIGUOUS", status: 400 })
    expect(asked).toEqual([])
  })

  it("somebody who is not this organization's is not found", async () => {
    const { client } = db()
    expect(await decide(client, NOBODY, { dealId: "d-x" })).toMatchObject({ ok: false, code: "DEAL_NOT_FOUND", status: 404 })
    expect(await decide(client, NOBODY, { companyId: "c-x" })).toMatchObject({ ok: false, code: "COMPANY_NOT_FOUND", status: 404 })
    expect(await decide(client, NOBODY, { contactId: "p-x" })).toMatchObject({ ok: false, code: "CONTACT_NOT_FOUND", status: 404 })
  })

  it("an id is not a way to read a card the role cannot open", async () => {
    const { client, asked } = db({ companies: ["c-1"], contacts: { "p-1": null } })
    expect(await decide(client, NOBODY, { contactId: "p-1" }, { companies: true, contacts: false })).toMatchObject({ ok: false, code: "CUSTOMER_READ_DENIED", status: 403 })
    expect(await decide(client, NOBODY, { companyId: "c-1" }, { companies: false, contacts: true })).toMatchObject({ ok: false, code: "CUSTOMER_READ_DENIED", status: 403 })
    expect(asked).toEqual([])
    // What the quote already holds is kept by a role that could not have chosen it.
    const held = { dealId: null, companyId: "c-1", contactId: "p-1" }
    expect(await decide(client, held, held, { companies: false, contacts: false })).toEqual({ ok: true, links: held, changed: false })
  })
})

describe("who the send panel offers", () => {
  const ask = (client: never, input: { contactId?: string | null; companyId?: string | null; deal?: { contactId: string | null; companyId?: string | null } | null }) =>
    quoteRecipientContactId(client, { organizationId: ORG, contactId: input.contactId ?? null, companyId: input.companyId ?? null, deal: input.deal })

  it("the quote's own person, else the deal's contact — without asking about the company", async () => {
    const { client, asked } = db({ companyPeople: { "c-1": ["p-9"] } })
    expect(await ask(client, { contactId: "p-1", companyId: "c-1" })).toBe("p-1")
    expect(await ask(client, { deal: { contactId: "p-2", companyId: "c-1" } })).toBe("p-2")
    expect(asked).toEqual([])
  })

  it("a company's only person is offered; of several nobody is guessed", async () => {
    const { client } = db({ companyPeople: { "c-one": ["p-1"], "c-many": ["p-1", "p-2", "p-3"], "c-none": [] } })
    expect(await ask(client, { companyId: "c-one" })).toBe("p-1")
    expect(await ask(client, { companyId: "c-many" })).toBeNull()
    expect(await ask(client, { companyId: "c-none" })).toBeNull()
    expect(await ask(client, { deal: { contactId: null, companyId: "c-one" } })).toBe("p-1")
    expect(await ask(client, {})).toBeNull()
  })
})

describe("the card's field", () => {
  it("a loaded quote's value, and what a save sends for it — all three links, so «nobody» is said too", () => {
    const deal = quoteCustomerChoiceOf({ deal: { id: "d-1", name: "Numune — kameralar", company: { name: "Nümunə" } } })
    expect(deal).toEqual({ kind: "deal", id: "d-1", label: "Nümunə", detail: "Numune — kameralar", companyId: null })
    expect(quoteCustomerLinksOf(deal)).toEqual({ dealId: "d-1", companyId: null, contactId: null })

    const person = quoteCustomerChoiceOf({ company: { id: "c-1", name: "Oyuncaq mağazası" }, contact: { id: "p-1", fullName: "Azad Gülmuradov" } })
    expect(person).toEqual({ kind: "person", id: "p-1", label: "Azad Gülmuradov", detail: "Oyuncaq mağazası", companyId: "c-1" })
    expect(quoteCustomerLinksOf(person)).toEqual({ dealId: null, companyId: "c-1", contactId: "p-1" })

    const privatePerson = quoteCustomerChoiceOf({ contact: { id: "p-2", fullName: "Leyla Kərimova" } })
    expect(quoteCustomerLinksOf(privatePerson)).toEqual({ dealId: null, companyId: null, contactId: "p-2" })

    const company = quoteCustomerChoiceOf({ company: { id: "c-1", name: "Oyuncaq mağazası" } })
    expect(quoteCustomerLinksOf(company)).toEqual({ dealId: null, companyId: "c-1", contactId: null })

    expect(quoteCustomerChoiceOf({})).toBeNull()
    expect(quoteCustomerLinksOf(null)).toEqual({ dealId: null, companyId: null, contactId: null })
  })

  it("the search's answer becomes named groups; a group the role cannot read, or an empty one, is not drawn", () => {
    const groups = quoteCustomerRows({
      companies: [{ id: "c-1", name: "Oyuncaq mağazası" }],
      people: null,
      deals: [],
    })
    expect(groups.map((group) => group.kind)).toEqual(["company"])
    expect(quoteCustomerRows({ companies: null, people: null, deals: null })).toEqual([])
    const all = quoteCustomerRows({
      companies: [{ id: "c-1", name: "Oyuncaq mağazası" }],
      people: [{ id: "p-1", fullName: "Azad Gülmuradov", company: { id: "c-1", name: "Oyuncaq mağazası" } }, { id: "p-2", fullName: "Leyla Kərimova", company: null }],
      deals: [{ id: "d-1", name: "Kameralar", company: null }],
    })
    expect(all.map((group) => [group.kind, group.rows.map((row) => [row.label, row.detail])])).toEqual([
      ["company", [["Oyuncaq mağazası", null]]],
      ["person", [["Azad Gülmuradov", "Oyuncaq mağazası"], ["Leyla Kərimova", null]]],
      ["deal", [["Kameralar", "Kameralar"]]],
    ])
  })
})
