/**
 * The contract wizard (src/lib/clm/contract-wizard.ts).
 *
 * GET  ?deal=<id>  — what the wizard starts from: the organization's active
 *                    templates and the ready-made ones (starter-templates.ts),
 *                    our side from «Settings → Invoices» with the banks it may
 *                    name, the number to offer, the organization's currency,
 *                    and the deal's money and company when opened from one.
 *      ?company=<id> — the company's card, when opened from its «Договоры» tab
 *                    (owner 2026-12-02); a deal's company wins over it.
 *      ?contact=<id> — a private person, when opened from their contact card
 *                    (owner 2026-12-02, mock «Договор с физлицом по FİN»): the
 *                    card and its identity document, for someone who reads contacts.
 *      `vatRate` — the organization's VAT (a fraction), what a contract in two parts starts from.
 * POST { preview: true }  — the document as it will be, nothing written.
 *      `terms.parts` — a contract in two parts (src/lib/clm/contract-parts.ts, owner 2026-12-08): the one-time and
 *                    monthly lines, each part's discount, the VAT, the payment order, the monthly invoice's day.
 *                    The amount is counted from them, not taken from `terms.amount`; the preview answers it with
 *                    `terms.parts` (each part's figures, the monthly invoices, the shares, what still keeps it).
 * POST { preview: false } — the company card gains what it lacked (and the bank
 *                    when asked), and the draft contract with its first version
 *                    is made, in one transaction — with `terms.parts` also Əlavə №1, the price protocol in two
 *                    sections with their discounts and payment order (a draft, number 1). For a person
 *                    (`counterparty.kind = "person"`) it is the contact card
 *                    instead — created, or given its identity document — and
 *                    the contract names the contact, not a company.
 *
 * Auth: contracts:write. Writing a company card also needs companies:write;
 * without it the wizard still makes a contract for a company that needs no change.
 * Writing a contact card needs contacts:write the same way.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { createNotification } from "@/lib/notifications"
import { newCompanyNotice, wizardNoticeLocale } from "@/lib/contract-lifecycle/notification-text"
import { routeNewCompanyToTerritories } from "@/lib/territory-routing"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import { getFieldPermissions, filterWritableFields } from "@/lib/field-filter"
import { normaliseVoen } from "@/lib/companies/az-taxpayer-registry"
import { companyWithVoen } from "@/lib/companies/voen-duplicate"
import { BANK_FIELDS, bankRequisitesSchema, emptyBank, readBank } from "@/lib/companies/bank-requisites"
import type { TemplateClause, TemplateVariable } from "@/lib/contract-lifecycle/types"
import { createContractDraft } from "@/lib/clm/create-contract-draft"
import { isContractNumberTaken } from "@/lib/clm/contract-safety"
import { suggestContractNumber } from "@/lib/clm/contract-number"
import {
  companyChanges,
  counterpartyParty,
  defaultEndDate,
  namesCompanySigner,
  ourSide,
  parseDay,
  wizardText,
  type CompanyRow,
  type CounterpartyInput,
  type WizardTemplate,
} from "@/lib/clm/contract-wizard"
import { isStandardField, type FieldLang } from "@/lib/clm/standard-fields"
import { personDocumentInput, personDocumentOf, type PersonDocument } from "@/lib/contacts/person-document"
import { contactIdsWithFin, loadPersonDocument, savePersonDocument } from "@/lib/contacts/person-document-store"
import { STARTER_TEMPLATES, hasAutoRenewClause, requiredTermFields, starterAsWizardTemplate, starterByKey, starterCard } from "@/lib/clm/starter-templates"
import { starterOffered } from "@/lib/clm/template-library"
import { readStarterState } from "@/lib/clm/template-library-store"
import { createRestActorContext } from "@/lib/crm-commands/actor-context"
import { createContactCommand } from "@/lib/crm-commands/contact/contact"
import { CrmCommandError } from "@/lib/crm-commands/errors"
import { dispatchCollectedCommandEffects, type CrmCommandPostCommitEffect } from "@/lib/crm-commands/execution-context"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { normalizeContractRow } from "@/lib/prisma-decimal"
import { loadInvoiceSettings } from "@/lib/clm/contract-documents-server"
import { lineAmount } from "@/lib/clm/contract-documents"
import { DEFAULT_PAYMENT_DAYS, MAX_BILLING_DAY, MAX_PAYMENT_DAYS, MAX_STAGES, STAGE_TRIGGERS, discountsToStore, protocolTotals } from "@/lib/clm/payment-schedule"
import { PART_MAX_LINES, contractPartsFigures, partsProblem, partsProtocolLines, type ContractPartsInput } from "@/lib/clm/contract-parts"

const COMPANY_SELECT = {
  id: true,
  name: true,
  voen: true,
  address: true,
  director: true,
  email: true,
  externalSource: true,
  bankName: true,
  bankCode: true,
  bankSwift: true,
  bankAccount: true,
  bankVoen: true,
  bankCorrAccount: true,
} as const

async function loadOurSide(orgId: string) {
  const [organization, accounts] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { name: true, settings: true } }),
    prisma.bankAccount.findMany({
      where: { organizationId: orgId, isActive: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
      select: { id: true, accountName: true, accountNumber: true, bankName: true, bankCode: true, swiftCode: true, currency: true },
    }),
  ])
  const settings = (organization?.settings ?? {}) as Record<string, unknown>
  return ourSide(settings.invoice as Record<string, unknown> | undefined, organization?.name ?? "", accounts)
}

const CONTACT_SELECT = { id: true, fullName: true, phone: true, email: true } as const
type ContactRow = { id: string; fullName: string; phone: string | null; email: string | null }

/**
 * A deal and the person on it. `Deal` keeps only `contactId` — the schema has no relation to Contact — so
 * the person is read by that id. Selecting `contact` on the deal is a Prisma validation error: from
 * 2026-12-02 to 2026-12-03 every wizard opened from a deal answered 500 that way, while the mocked route
 * test passed.
 */
async function loadDeal(orgId: string, dealId: string) {
  const deal = await prisma.deal.findFirst({
    where: { id: dealId, organizationId: orgId },
    select: { id: true, name: true, valueAmount: true, currency: true, contactId: true, company: { select: COMPANY_SELECT } },
  })
  if (!deal) return null
  const contact: ContactRow | null = deal.contactId
    ? await prisma.contact.findFirst({ where: { id: deal.contactId, organizationId: orgId }, select: CONTACT_SELECT })
    : null
  return { ...deal, contact }
}

/** A contact as the wizard's «Физлицо» starts from: the card, and its document for someone who reads contacts. */
async function personCard(orgId: string, contact: ContactRow, mayReadContacts: boolean) {
  const document = mayReadContacts ? await loadPersonDocument(orgId, contact.id) : null
  return { id: contact.id, fullName: contact.fullName, phone: contact.phone, email: contact.email, document }
}

const EMAIL = z.string().trim().email().max(200)

/** The answer to a template's `counterparty_email` question as an address a card may keep; null when it is not one. */
function typedEmail(value: unknown): string | null {
  const parsed = EMAIL.safeParse(value)
  return parsed.success ? parsed.data : null
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null
  const n = Number(typeof value === "object" ? String(value) : value)
  return Number.isFinite(n) ? n : null
}

function today(): Date {
  const day = new Date()
  day.setUTCHours(0, 0, 0, 0)
  return day
}

const langOf = (value: string | null): FieldLang => (value === "ru" || value === "en" ? value : "az")

export const GET = withRlsAuth("contracts", "write", async (req, { orgId, role }) => {
  const params = new URL(req.url).searchParams
  const dealId = params.get("deal")
  const companyId = params.get("company")
  const contactId = params.get("contact")
  const lang = langOf(params.get("lang"))
  try {
    const now = today()
    const mayReadContacts = checkPermission(role, "contacts", "read")
    const [our, templates, deal, suggestedNumber, defaultCurrency, companyCard, contactRow, invoiceSettings] = await Promise.all([
      loadOurSide(orgId),
      prisma.contractTemplate.findMany({
        where: { organizationId: orgId, isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, description: true, defaultContractType: true, defaultDurationMonths: true, clauses: true, variables: true, starterKey: true },
      }),
      dealId ? loadDeal(orgId, dealId) : Promise.resolve(null),
      suggestContractNumber(prisma, orgId, now),
      resolveOrgDefaultCurrency(orgId),
      companyId
        ? prisma.company.findFirst({ where: { id: companyId, organizationId: orgId }, select: COMPANY_SELECT })
        : Promise.resolve(null),
      contactId && mayReadContacts
        ? prisma.contact.findFirst({ where: { id: contactId, organizationId: orgId }, select: CONTACT_SELECT })
        : Promise.resolve(null),
      loadInvoiceSettings(orgId),
    ])
    // A deal with a person and no company starts on «Физлицо» with that person.
    const dealPerson = deal && !deal.company && deal.contact && mayReadContacts ? deal.contact : null
    const person = contactRow ?? dealPerson
    const personData = person ? await personCard(orgId, person, mayReadContacts) : null
    const starterState = await readStarterState(orgId)
    const offered = { hidden: starterState.hidden, replaced: new Set(starterState.wordings.keys()) }
    // Where each ready-made template stands among the others: an organization's own wording of one stands there too.
    const readyOrder = new Map(STARTER_TEMPLATES.map((starter, order) => [starter.key, order]))
    return NextResponse.json({
      success: true,
      data: {
        our: our.party,
        ourBanks: our.banks,
        // the same rule as PUT /api/v1/settings/invoice: «Doldur» only for whoever that save accepts
        ourEditable: checkPermission(role, "settings", "write"),
        templates: templates.map((t: { id: string; name: string; description: string | null; defaultContractType: string; defaultDurationMonths: number | null; clauses: unknown; variables: unknown; starterKey: string | null }) => {
          const variables = (Array.isArray(t.variables) ? t.variables : []) as unknown as TemplateVariable[]
          const replaces = t.starterKey ? starterByKey(t.starterKey) : null
          return {
            id: t.id,
            name: t.name,
            description: t.description,
            defaultContractType: t.defaultContractType,
            defaultDurationMonths: t.defaultDurationMonths ?? null,
            clauseCount: Array.isArray(t.clauses) ? t.clauses.length : 0,
            // what a person may have to type: the template's own fields, not the standard ones
            ownFieldCount: variables.filter((v) => !isStandardField(v.name)).length,
            // the contract's terms this template cannot be filled without
            termFields: requiredTermFields(variables),
            // the text has the auto-renewal clause: the tick on step 3 writes it into the contract
            autoRenewClause: hasAutoRenewClause(variables),
            // The organization's own wording of a ready-made template (owner 2026-12-09: «почему бокс стал мелким и не
            // попал в ряды других»): it stands in that template's place among the ready-made ones, with its words.
            ready: replaces
              ? { key: replaces.key, order: readyOrder.get(replaces.key) ?? 0, description: starterCard(replaces, lang).description }
              : null,
          }
        }),
        // Ready-made templates every organization has (src/lib/clm/starter-templates.ts) — but the ones it hid,
        // and the ones it has its own wording of: that wording is among `templates` (or hidden with them).
        starters: STARTER_TEMPLATES.filter((starter) => starterOffered(starter.key, offered)).map((starter) => ({ ...starterCard(starter, lang), order: readyOrder.get(starter.key) ?? 0 })),
        suggestedNumber,
        defaultCurrency,
        // The VAT a contract in two parts starts from: the organization's, as its invoices (src/lib/clm/contract-parts.ts).
        vatRate: invoiceSettings.defaultVatRate,
        today: now.toISOString().slice(0, 10),
        deal: deal
          ? {
              id: deal.id,
              name: deal.name,
              valueAmount: toNumber(deal.valueAmount),
              currency: deal.currency,
              company: deal.company ? { ...deal.company, bank: readBank(deal.company) } : null,
            }
          : null,
        company: companyCard ? { ...companyCard, bank: readBank(companyCard) } : null,
        person: personData,
      },
    })
  } catch (e) {
    console.error("[contracts/wizard GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v?.trim() ? v.trim().replace(/\s+/g, " ") : null))

const dayText = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const partLineSchema = z.object({
  productId: z.string().max(64).nullable().optional(),
  name: z.string().max(500),
  unit: z.string().max(40).nullable().optional(),
  quantity: z.number().finite(),
  unitPrice: z.number().finite(),
})
/** A contract in two parts (src/lib/clm/contract-parts.ts): what is paid once and what every month. */
const partsSchema = z.object({
  vatRate: z.number().finite().min(0).max(1),
  oneTime: z.object({
    lines: z.array(partLineSchema).max(PART_MAX_LINES),
    discountPct: z.number().finite().min(0).max(100).default(0),
    stages: z
      .array(z.object({ percent: z.number().finite(), trigger: z.enum(STAGE_TRIGGERS), eventText: z.string().trim().max(300).nullable().optional() }))
      .max(MAX_STAGES)
      .default([]),
  }),
  monthly: z.object({
    lines: z.array(partLineSchema).max(PART_MAX_LINES),
    discountPct: z.number().finite().min(0).max(100).default(0),
    billingDay: z.number().int().min(1).max(MAX_BILLING_DAY),
    paymentDays: z.number().int().min(0).max(MAX_PAYMENT_DAYS).default(DEFAULT_PAYMENT_DAYS),
  }),
})

/**
 * The contract's own terms, as step 3 asks them. A client that sends no
 * `terms` at all (a tab opened before 2026-11-30) gets what the wizard did
 * then: today, the template's default term, the deal's money, a number made up
 * by the server.
 */
const termsSchema = z.object({
  number: optionalText(100),
  date: dayText.nullable().optional(),
  endDate: dayText.nullable().optional(),
  amount: z.number().finite().min(0).max(1_000_000_000_000).nullable().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  /** «The contract renews by itself»: for how many months, and how many days before the end a party may object. */
  autoRenew: z
    .object({ months: z.number().int().min(1).max(120), noticeDays: z.number().int().min(0).max(365) })
    .nullable()
    .optional(),
  /** A contract in two parts: the amount is counted from them, and Əlavə №1 is made with the contract. */
  parts: partsSchema.nullable().optional(),
})

const bodySchema = z.object({
  preview: z.boolean().default(true),
  templateId: z.string().max(64).nullable().optional(),
  /** A ready-made template's key instead of `templateId` (starter-templates.ts). */
  starter: z.string().max(40).nullable().optional(),
  terms: termsSchema.optional(),
  dealId: z.string().max(64).nullable().optional(),
  /** An existing company the person picked; else found by VÖEN, else created. */
  companyId: z.string().max(64).nullable().optional(),
  /** A private person's contact card the person picked; else found by the whole FİN, else created. */
  contactId: z.string().max(64).nullable().optional(),
  counterparty: z.object({
    /** A company by VÖEN (as before 2026-12-02), or a private person by FİN. */
    kind: z.enum(["company", "person"]).default("company"),
    voen: z.string().max(40).nullable().optional(),
    name: z.string().trim().min(1).max(200),
    address: optionalText(500),
    director: optionalText(200),
    bank: bankRequisitesSchema.optional(),
    saveBank: z.boolean().default(false),
    /** The person's identity document (src/lib/contacts/person-document.ts). */
    person: personDocumentInput.optional(),
    /** The person's mobile: the requisites name it and the signing code goes to it. */
    phone: optionalText(40),
    email: z.string().trim().email().max(200).nullable().optional().or(z.literal("")).transform((v) => v || null),
    /** Keep the document on the contact card, so the next contract fills it by itself. */
    saveDocument: z.boolean().default(true),
  }),
  /** `settings`, a BankAccount id, or null for no bank of ours in the text. */
  ourBank: z.string().max(64).nullable().optional(),
  typed: z.record(z.string(), z.union([z.string().max(5000), z.number(), z.boolean()])).default({}),
  title: z.string().trim().max(255).optional(),
  lang: z.enum(["az", "ru", "en"]).default("az"),
})

export const POST = withRlsAuth("contracts", "write", async (req, { orgId, userId, role }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const input = parsed.data

  // ── A private person: their document, as the form sent it ────────────────
  const isPerson = input.counterparty.kind === "person"
  let personDoc: PersonDocument | null = null
  if (isPerson) {
    if (!input.counterparty.person) return NextResponse.json({ error: "The person's document is missing", code: "PERSON_REQUIRED" }, { status: 400 })
    const kept = personDocumentOf(input.counterparty.person)
    if (!kept.ok) return NextResponse.json({ error: kept.problem, code: `PERSON_${kept.problem}` }, { status: 400 })
    personDoc = kept.document
  }

  const voenRaw = isPerson ? "" : (input.counterparty.voen?.trim() ?? "")
  const voen = voenRaw ? normaliseVoen(voenRaw) : null
  if (voenRaw && !voen) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })

  try {
    // ── What the text is made of ─────────────────────────────────────────
    const starter = starterByKey(input.starter)
    if (input.starter && !starter) return NextResponse.json({ error: "Template not found" }, { status: 404 })
    if (starter && input.templateId) {
      return NextResponse.json({ error: "Pick one template", code: "TWO_TEMPLATES" }, { status: 400 })
    }
    if (isPerson && starter?.companiesOnly) {
      return NextResponse.json({ error: "This contract is made between companies", code: "PERSON_NOT_FOR_TEMPLATE" }, { status: 400 })
    }
    const [our, templateRow, deal] = await Promise.all([
      loadOurSide(orgId),
      input.templateId
        ? prisma.contractTemplate.findFirst({ where: { id: input.templateId, organizationId: orgId } })
        : Promise.resolve(null),
      input.dealId ? loadDeal(orgId, input.dealId) : Promise.resolve(null),
    ])
    if (input.templateId && !templateRow) return NextResponse.json({ error: "Template not found" }, { status: 404 })
    if (templateRow && !templateRow.isActive) return NextResponse.json({ error: "Template is not active" }, { status: 422 })
    if (input.dealId && !deal) return NextResponse.json({ error: "Deal not found" }, { status: 404 })

    const ourBank = input.ourBank ? our.banks.find((b) => b.id === input.ourBank) : undefined
    if (input.ourBank && !ourBank) return NextResponse.json({ error: "Unknown bank account", code: "INVALID_OUR_BANK" }, { status: 400 })

    const bank = emptyBank()
    for (const field of BANK_FIELDS) bank[field] = input.counterparty.bank?.[field] ?? null
    const counterpartyInput: CounterpartyInput = {
      voen,
      name: personDoc?.legalName ?? input.counterparty.name,
      address: input.counterparty.address,
      director: input.counterparty.director,
      bank,
      saveBank: input.counterparty.saveBank,
      person: personDoc ? { document: personDoc, phone: input.counterparty.phone } : null,
    }

    // ── Which company card this is ────────────────────────────────────────
    const companyId = isPerson ? null : (input.companyId ?? deal?.company?.id ?? (voen ? (await companyWithVoen(orgId, voen))?.id : null) ?? null)
    const company: CompanyRow | null = companyId
      ? await prisma.company.findFirst({ where: { id: companyId, organizationId: orgId }, select: COMPANY_SELECT })
      : null
    if (companyId && !company) return NextResponse.json({ error: "Company not found" }, { status: 404 })

    // ── Which contact card the person is ─────────────────────────────────
    // The one picked; else the only card with exactly this FİN; else a new card.
    let contact: ContactRow | null = null
    if (personDoc) {
      const byFin = !input.contactId && personDoc.fin ? await contactIdsWithFin(orgId, personDoc.fin) : []
      const contactId = input.contactId ?? (byFin.length === 1 ? byFin[0] : null)
      if (contactId) {
        contact = await prisma.contact.findFirst({ where: { id: contactId, organizationId: orgId }, select: CONTACT_SELECT })
        if (!contact) return NextResponse.json({ error: "Contact not found" }, { status: 404 })
      }
    }
    // The address notices go to (2026-12-09): what the form sent, else the card's. One the manager typed for the
    // template's question goes to a card that has none, so the next contract fills it by itself.
    counterpartyInput.email = input.counterparty.email ?? (isPerson ? contact?.email : company?.email) ?? null
    counterpartyInput.cardEmail = counterpartyInput.email ?? typedEmail(input.typed.counterparty_email)
    const changes = company ? companyChanges(company, counterpartyInput) : {}
    // A card gains a phone or an e-mail it lacked; what it has stays.
    const contactChanges: Record<string, string> = {}
    if (contact && input.counterparty.phone && !contact.phone) contactChanges.phone = input.counterparty.phone
    if (contact && counterpartyInput.cardEmail && !contact.email) contactChanges.email = counterpartyInput.cardEmail
    const savesDocument = Boolean(personDoc) && input.counterparty.saveDocument

    const template: WizardTemplate | null = templateRow
      ? {
          id: templateRow.id,
          name: templateRow.name,
          version: templateRow.version,
          defaultContractType: templateRow.defaultContractType,
          defaultDurationMonths: templateRow.defaultDurationMonths,
          clauses: templateRow.clauses as unknown as TemplateClause[],
          variables: (Array.isArray(templateRow.variables) ? templateRow.variables : []) as unknown as TemplateVariable[],
        }
      : starter
        ? starterAsWizardTemplate(starter, input.lang)
        : null

    // ── The contract's own terms ──────────────────────────────────────────
    const terms = input.terms
    const date = terms?.date ? parseDay(terms.date) : today()
    if (!date) return NextResponse.json({ error: "Not a calendar day", code: "INVALID_DATE" }, { status: 400 })
    // Step 3 sends the end date it shows, empty included; without `terms` the template's default term stands.
    const endDate = terms ? (terms.endDate ? parseDay(terms.endDate) : null) : (defaultEndDate(date, template?.defaultDurationMonths ?? null) ?? null)
    if (terms?.endDate && !endDate) return NextResponse.json({ error: "Not a calendar day", code: "INVALID_DATE" }, { status: 400 })
    if (endDate && endDate.getTime() < date.getTime()) {
      return NextResponse.json({ error: "The end date is before the contract's date", code: "END_BEFORE_START" }, { status: 400 })
    }
    // A contract without an end has no term to renew.
    const autoRenew = terms?.autoRenew ?? null
    if (autoRenew && !endDate) return NextResponse.json({ error: "Auto-renewal needs an end date", code: "AUTO_RENEW_NEEDS_END_DATE" }, { status: 400 })
    // ── A contract in two parts: the amount is counted, Əlavə №1 made with it ──
    const parts: ContractPartsInput | null = terms?.parts
      ? {
          vatRate: terms.parts.vatRate,
          oneTime: {
            lines: terms.parts.oneTime.lines,
            discountPct: terms.parts.oneTime.discountPct,
            stages: terms.parts.oneTime.stages.map((s) => ({ percent: s.percent, trigger: s.trigger, eventText: s.trigger === "event" ? s.eventText?.trim() || null : null })),
          },
          monthly: terms.parts.monthly,
        }
      : null
    const partsFigures = parts ? contractPartsFigures(parts, date, endDate) : null
    const partsTrouble = parts ? partsProblem(parts, date, endDate) : null
    const amount = partsFigures ? partsFigures.amount : terms ? (terms.amount ?? null) : toNumber(deal?.valueAmount)
    const currency = terms?.currency ?? deal?.currency ?? (await resolveOrgDefaultCurrency(orgId))
    // A number a person typed is theirs: taken means refused, never quietly changed.
    // An empty one is made up here, so the text can name it.
    const typedNumber = terms?.number ?? null
    const number = typedNumber ?? (await suggestContractNumber(prisma, orgId, date))
    const numberTaken = typedNumber
      ? Boolean(await prisma.contract.findFirst({ where: { organizationId: orgId, contractNumber: typedNumber }, select: { id: true } }))
      : false

    const ourParty = { ...our.party, bank: ourBank?.bank ?? emptyBank() }
    const text = wizardText({
      template,
      our: ourParty,
      counterparty: counterpartyParty(counterpartyInput),
      date,
      endDate,
      number,
      amount,
      currency,
      autoRenew,
      typed: input.typed,
      // A ready-made text closes with the requisites in its own language, whatever the interface speaks.
      lang: starter ? starter.lang : input.lang,
      preview: input.preview,
    })
    if ("error" in text) {
      return NextResponse.json({ error: "Variable substitution failed", code: "TEMPLATE_INVALID", details: text.details }, { status: 422 })
    }

    const companyPlan = isPerson
      ? null
      : company
        ? { action: "update" as const, id: company.id, name: company.name, fields: Object.keys(changes) }
        : { action: "create" as const, id: null, name: counterpartyInput.name, fields: [] as string[] }
    const contactPlan = !personDoc
      ? null
      : contact
        ? { action: "update" as const, id: contact.id, name: contact.fullName, fields: [...Object.keys(contactChanges), ...(savesDocument ? ["document"] : [])] }
        : { action: "create" as const, id: null, name: personDoc.legalName, fields: savesDocument ? ["document"] : [] }
    // A template written for a company names who signs for the other side: for a person that line is wrong.
    const warnings = personDoc && templateRow && namesCompanySigner(templateRow.clauses as unknown as TemplateClause[]) ? ["TEMPLATE_NAMES_COMPANY_SIGNER"] : []

    if (input.preview) {
      return NextResponse.json({
        success: true,
        data: {
          renderedBody: text.renderedBody,
          missing: text.missing,
          asked: text.asked,
          standard: text.standard,
          company: companyPlan,
          contact: contactPlan,
          warnings,
          terms: {
            number,
            numberTaken,
            date: date.toISOString().slice(0, 10),
            endDate: endDate ? endDate.toISOString().slice(0, 10) : null,
            amount,
            currency,
            autoRenew,
            parts: partsFigures
              ? {
                  oneTime: partsFigures.oneTime,
                  monthly: partsFigures.monthly,
                  invoices: {
                    count: partsFigures.invoices.count,
                    open: partsFigures.invoices.open,
                    first: partsFigures.invoices.first?.toISOString().slice(0, 10) ?? null,
                    last: partsFigures.invoices.last?.toISOString().slice(0, 10) ?? null,
                  },
                  shares: partsFigures.shares.map((share) => share.totalAmount),
                  problem: partsTrouble,
                }
              : null,
          },
        },
      })
    }

    // ── Create ────────────────────────────────────────────────────────────
    if (partsTrouble) {
      return NextResponse.json({ error: "The contract's parts do not add up", code: `PARTS_${partsTrouble.code}`, problem: partsTrouble }, { status: 400 })
    }
    if (text.missing.length > 0) {
      return NextResponse.json({ error: "Fill in the remaining fields", code: "MISSING_FIELDS", missing: text.missing }, { status: 400 })
    }
    if (numberTaken) {
      return NextResponse.json({ error: "CONTRACT_NUMBER_TAKEN", code: "CONTRACT_NUMBER_TAKEN" }, { status: 409 })
    }
    const writesCompany = !isPerson && (!company || Object.keys(changes).length > 0)
    if (writesCompany && !checkPermission(role, "companies", "write")) {
      return NextResponse.json({ error: "No right to change companies", code: "COMPANY_WRITE_DENIED" }, { status: 403 })
    }
    const writesContact = Boolean(personDoc) && (!contact || savesDocument || Object.keys(contactChanges).length > 0)
    if (writesContact && !checkPermission(role, "contacts", "write")) {
      return NextResponse.json({ error: "No right to change contacts", code: "CONTACT_WRITE_DENIED" }, { status: 403 })
    }
    const fieldPerms = writesCompany ? await getFieldPermissions(orgId, role, "company") : {}
    // Əlavə №1's lines keep a product only when it is this organization's, as the protocol's own PUT does.
    const protocolLines = parts ? partsProtocolLines(parts) : []
    const productIds = [...new Set(protocolLines.map((line) => line.productId).filter((id): id is string => Boolean(id)))]
    const ownProducts = productIds.length
      ? new Set((await prisma.product.findMany({ where: { organizationId: orgId, id: { in: productIds } }, select: { id: true } })).map((p: { id: string }) => p.id))
      : new Set<string>()

    const title = input.title || (template ? `${template.name} — ${counterpartyInput.name}` : counterpartyInput.name)

    // A new contact is made by the CRM's own command — the plan's contact limit, the role's fields, and
    // what follows a new contact (workflows, the notification) after this transaction commits.
    const contactEffects: CrmCommandPostCommitEffect[] = []
    const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      let companyRef: { id: string; name: string; created: boolean } | null = null
      let contactRef: { id: string; name: string; created: boolean } | null = null
      if (personDoc) {
        if (contact) {
          if (Object.keys(contactChanges).length > 0) {
            await tx.contact.updateMany({ where: { id: contact.id, organizationId: orgId }, data: contactChanges })
          }
          contactRef = { id: contact.id, name: contact.fullName, created: false }
        } else {
          const { entity: created } = await createContactCommand(
            createRestActorContext({ organizationId: orgId, userId, role }),
            {
              fullName: personDoc.legalName,
              ...(input.counterparty.phone ? { phone: input.counterparty.phone } : {}),
              ...(counterpartyInput.cardEmail ? { email: counterpartyInput.cardEmail } : {}),
              source: "contract",
            },
            { transaction: tx, postCommitEffects: contactEffects },
          )
          contactRef = { id: created.id, name: created.fullName, created: true }
        }
        if (savesDocument) await savePersonDocument(orgId, contactRef.id, personDoc, userId ?? null, tx)
      } else if (company) {
        const allowed = filterWritableFields(changes, fieldPerms, role)
        if (Object.keys(allowed).length > 0) {
          await tx.company.updateMany({ where: { id: company.id, organizationId: orgId }, data: allowed })
        }
        companyRef = { id: company.id, name: company.name, created: false }
      } else {
        const data = filterWritableFields(
          {
            name: counterpartyInput.name,
            voen: counterpartyInput.voen,
            address: counterpartyInput.address,
            director: counterpartyInput.director,
            ...(counterpartyInput.cardEmail ? { email: counterpartyInput.cardEmail } : {}),
            status: "active",
            ...(counterpartyInput.saveBank ? counterpartyInput.bank : {}),
          },
          fieldPerms,
          role,
        )
        const created = await tx.company.create({ data: { organizationId: orgId, name: counterpartyInput.name, ...data } })
        companyRef = { id: created.id, name: created.name, created: true }
      }
      const contract = await createContractDraft(tx, {
        organizationId: orgId,
        userId,
        // The text may name this number, so it is saved as it is: a number someone
        // took meanwhile is the unique index's refusal (409), not a silent `-2`.
        contractNumber: number,
        title,
        type: template?.defaultContractType ?? "other",
        // A ready-made template is not a row of `contract_templates`: the contract keeps its text, not a link.
        templateId: templateRow?.id ?? null,
        templateVersion: templateRow?.version ?? null,
        renderedBody: text.renderedBody,
        companyId: companyRef?.id ?? null,
        contactId: contactRef?.id ?? null,
        dealId: deal?.id ?? null,
        startDate: date,
        endDate: endDate ?? undefined,
        valueAmount: amount ?? undefined,
        currency,
        autoRenew,
      })
      // A contract in two parts gets its Əlavə №1 at once — a draft, in sections, with each section's discount,
      // the one-time part's payment order and the monthly invoice's day (src/lib/clm/payment-schedule.ts): the
      // lines are typed once, here, and «Создать документы» and the invoices read them from it.
      let protocol: { id: string; number: number } | null = null
      if (parts) {
        const lines = protocolLines.map((line) => ({ ...line, productId: line.productId && ownProducts.has(line.productId) ? line.productId : null }))
        const discounts = { one_time: parts.oneTime.discountPct, monthly: parts.monthly.discountPct }
        const monthly = parts.monthly.lines.length > 0
        protocol = await tx.contractDocument.create({
          data: {
            organizationId: orgId,
            contractId: contract.id,
            kind: "price_protocol",
            number: 1,
            status: "draft",
            documentDate: date,
            validFrom: date,
            validTo: endDate,
            currency,
            vatRate: parts.vatRate,
            ...protocolTotals(lines, parts.vatRate, discounts),
            ...discountsToStore(lines, discounts),
            billingDay: monthly ? parts.monthly.billingDay : null,
            paymentDays: monthly ? parts.monthly.paymentDays : DEFAULT_PAYMENT_DAYS,
            createdBy: userId ?? null,
            lines: {
              create: lines.map((line, position) => ({
                organizationId: orgId,
                position,
                productId: line.productId,
                name: line.name,
                unit: line.unit,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                amount: lineAmount(line),
                section: line.section ?? null,
              })),
            },
          },
          select: { id: true, number: true },
        })
        if (parts.oneTime.lines.length > 0 && parts.oneTime.stages.length > 0) {
          await tx.contractPaymentStage.createMany({
            data: parts.oneTime.stages.map((stage, position) => ({
              organizationId: orgId,
              contractId: contract.id,
              documentId: protocol!.id,
              position,
              percent: stage.percent,
              trigger: stage.trigger,
              eventText: stage.eventText,
            })),
          })
        }
      }
      return { contract, company: companyRef, contact: contactRef, protocol }
    })
    void dispatchCollectedCommandEffects(contactEffects)

    logAudit(orgId, "create", "contract", outcome.contract.id, outcome.contract.title, {
      newValue: {
        via: "wizard",
        templateId: templateRow?.id ?? null,
        starter: starter?.key ?? null,
        companyId: outcome.company?.id ?? null,
        contactId: outcome.contact?.id ?? null,
        dealId: deal?.id ?? null,
        ...(outcome.protocol ? { protocol: outcome.protocol.id, parts: true } : {}),
      },
      ...(userId ? { userId } : {}),
    })
    if (outcome.contact) {
      // The journal says the document was kept, never what it says.
      const fields = [...Object.keys(contactChanges), ...(savesDocument ? ["identityDocument"] : [])]
      // A new card's «create» line is the command's; this one says what the wizard added to it.
      if (fields.length > 0) logAudit(orgId, "update", "contact", outcome.contact.id, outcome.contact.name, { newValue: { via: "contract-wizard", fields }, ...(userId ? { userId } : {}) })
    }
    if (outcome.company?.created) {
      logAudit(orgId, "create", "company", outcome.company.id, outcome.company.name, { newValue: { via: "contract-wizard" }, ...(userId ? { userId } : {}) })
      const companyName = outcome.company.name
      const companyId = outcome.company.id
      const contractId = outcome.contract.id
      const screenLocale = req.cookies?.get("NEXT_LOCALE")?.value ?? null
      void (async () => {
        const [user, organization] = await Promise.all([
          userId ? prisma.user.findFirst({ where: { id: userId, organizationId: orgId }, select: { preferredLanguage: true } }) : null,
          prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true, plan: true, addons: true, features: true, modules: true } }),
        ])
        // The bell shows a notice to those whose module it belongs to, and a company's is the CRM's
        // (notifications/taxonomy.ts). An organization with «Договоры» alone never saw this one: there it is
        // the contract's, and opens the contract the company was added with.
        const inCrm = orgFieldsHaveModule(organization, "crm")
        await createNotification({
          organizationId: orgId,
          type: "info",
          ...newCompanyNotice(wizardNoticeLocale({ preferredLanguage: user?.preferredLanguage, screenLocale, organizationSettings: organization?.settings }), companyName),
          entityType: inCrm ? "company" : "contract",
          entityId: inCrm ? companyId : contractId,
        })
      })().catch(() => {})
      routeNewCompanyToTerritories(prisma, {
        orgId,
        company: { id: outcome.company.id, name: outcome.company.name, country: null, industry: null, employeeCount: null },
      }).catch(() => {})
    } else if (outcome.company && Object.keys(changes).length > 0) {
      logAudit(orgId, "update", "company", outcome.company.id, outcome.company.name, { newValue: { via: "contract-wizard", ...changes }, ...(userId ? { userId } : {}) })
    }

    return NextResponse.json(
      { success: true, data: { contract: normalizeContractRow(outcome.contract), company: outcome.company, contact: outcome.contact, protocol: outcome.protocol } },
      { status: 201 },
    )
  } catch (e) {
    if (e instanceof CrmCommandError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status })
    if (isContractNumberTaken(e)) {
      return NextResponse.json({ error: "CONTRACT_NUMBER_TAKEN", code: "CONTRACT_NUMBER_TAKEN" }, { status: 409 })
    }
    console.error("[contracts/wizard POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
