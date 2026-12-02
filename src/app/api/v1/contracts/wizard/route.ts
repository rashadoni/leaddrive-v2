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
 * POST { preview: true }  — the document as it will be, nothing written.
 * POST { preview: false } — the company card gains what it lacked (and the bank
 *                    when asked), and the draft contract with its first version
 *                    is made, in one transaction.
 *
 * Auth: contracts:write. Writing a company card also needs companies:write;
 * without it the wizard still makes a contract for a company that needs no change.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { createNotification } from "@/lib/notifications"
import { routeNewCompanyToTerritories } from "@/lib/territory-routing"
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
  ourSide,
  parseDay,
  wizardText,
  type CompanyRow,
  type CounterpartyInput,
  type WizardTemplate,
} from "@/lib/clm/contract-wizard"
import { isStandardField, type FieldLang } from "@/lib/clm/standard-fields"
import { STARTER_TEMPLATES, hasAutoRenewClause, requiredTermFields, starterAsWizardTemplate, starterByKey, starterCard } from "@/lib/clm/starter-templates"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { normalizeContractRow } from "@/lib/prisma-decimal"

const COMPANY_SELECT = {
  id: true,
  name: true,
  voen: true,
  address: true,
  director: true,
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

async function loadDeal(orgId: string, dealId: string) {
  return prisma.deal.findFirst({
    where: { id: dealId, organizationId: orgId },
    select: { id: true, name: true, valueAmount: true, currency: true, company: { select: COMPANY_SELECT } },
  })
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

export const GET = withRlsAuth("contracts", "write", async (req, { orgId }) => {
  const params = new URL(req.url).searchParams
  const dealId = params.get("deal")
  const companyId = params.get("company")
  const lang = langOf(params.get("lang"))
  try {
    const now = today()
    const [our, templates, deal, suggestedNumber, defaultCurrency, companyCard] = await Promise.all([
      loadOurSide(orgId),
      prisma.contractTemplate.findMany({
        where: { organizationId: orgId, isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, description: true, defaultContractType: true, defaultDurationMonths: true, clauses: true, variables: true },
      }),
      dealId ? loadDeal(orgId, dealId) : Promise.resolve(null),
      suggestContractNumber(prisma, orgId, now),
      resolveOrgDefaultCurrency(orgId),
      companyId
        ? prisma.company.findFirst({ where: { id: companyId, organizationId: orgId }, select: COMPANY_SELECT })
        : Promise.resolve(null),
    ])
    return NextResponse.json({
      success: true,
      data: {
        our: our.party,
        ourBanks: our.banks,
        templates: templates.map((t: { id: string; name: string; description: string | null; defaultContractType: string; defaultDurationMonths: number | null; clauses: unknown; variables: unknown }) => {
          const variables = (Array.isArray(t.variables) ? t.variables : []) as unknown as TemplateVariable[]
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
          }
        }),
        // Ready-made templates every organization has (src/lib/clm/starter-templates.ts).
        starters: STARTER_TEMPLATES.map((starter) => starterCard(starter, lang)),
        suggestedNumber,
        defaultCurrency,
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
  counterparty: z.object({
    voen: z.string().max(40).nullable().optional(),
    name: z.string().trim().min(1).max(200),
    address: optionalText(500),
    director: optionalText(200),
    bank: bankRequisitesSchema.optional(),
    saveBank: z.boolean().default(false),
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

  const voenRaw = input.counterparty.voen?.trim() ?? ""
  const voen = voenRaw ? normaliseVoen(voenRaw) : null
  if (voenRaw && !voen) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })

  try {
    // ── What the text is made of ─────────────────────────────────────────
    const starter = starterByKey(input.starter)
    if (input.starter && !starter) return NextResponse.json({ error: "Template not found" }, { status: 404 })
    if (starter && input.templateId) {
      return NextResponse.json({ error: "Pick one template", code: "TWO_TEMPLATES" }, { status: 400 })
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
      name: input.counterparty.name,
      address: input.counterparty.address,
      director: input.counterparty.director,
      bank,
      saveBank: input.counterparty.saveBank,
    }

    // ── Which company card this is ────────────────────────────────────────
    const companyId = input.companyId ?? deal?.company?.id ?? (voen ? (await companyWithVoen(orgId, voen))?.id : null) ?? null
    const company: CompanyRow | null = companyId
      ? await prisma.company.findFirst({ where: { id: companyId, organizationId: orgId }, select: COMPANY_SELECT })
      : null
    if (companyId && !company) return NextResponse.json({ error: "Company not found" }, { status: 404 })
    const changes = company ? companyChanges(company, counterpartyInput) : {}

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
    const amount = terms ? (terms.amount ?? null) : toNumber(deal?.valueAmount)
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

    const companyPlan = company
      ? { action: "update" as const, id: company.id, name: company.name, fields: Object.keys(changes) }
      : { action: "create" as const, id: null, name: counterpartyInput.name, fields: [] as string[] }

    if (input.preview) {
      return NextResponse.json({
        success: true,
        data: {
          renderedBody: text.renderedBody,
          missing: text.missing,
          asked: text.asked,
          standard: text.standard,
          company: companyPlan,
          terms: {
            number,
            numberTaken,
            date: date.toISOString().slice(0, 10),
            endDate: endDate ? endDate.toISOString().slice(0, 10) : null,
            amount,
            currency,
            autoRenew,
          },
        },
      })
    }

    // ── Create ────────────────────────────────────────────────────────────
    if (text.missing.length > 0) {
      return NextResponse.json({ error: "Fill in the remaining fields", code: "MISSING_FIELDS", missing: text.missing }, { status: 400 })
    }
    if (numberTaken) {
      return NextResponse.json({ error: "CONTRACT_NUMBER_TAKEN", code: "CONTRACT_NUMBER_TAKEN" }, { status: 409 })
    }
    const writesCompany = !company || Object.keys(changes).length > 0
    if (writesCompany && !checkPermission(role, "companies", "write")) {
      return NextResponse.json({ error: "No right to change companies", code: "COMPANY_WRITE_DENIED" }, { status: 403 })
    }
    const fieldPerms = writesCompany ? await getFieldPermissions(orgId, role, "company") : {}

    const title = input.title || (template ? `${template.name} — ${counterpartyInput.name}` : counterpartyInput.name)

    const outcome = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      let companyRef: { id: string; name: string; created: boolean }
      if (company) {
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
        companyId: companyRef.id,
        dealId: deal?.id ?? null,
        startDate: date,
        endDate: endDate ?? undefined,
        valueAmount: amount ?? undefined,
        currency,
        autoRenew,
      })
      return { contract, company: companyRef }
    })

    logAudit(orgId, "create", "contract", outcome.contract.id, outcome.contract.title, {
      newValue: { via: "wizard", templateId: templateRow?.id ?? null, starter: starter?.key ?? null, companyId: outcome.company.id, dealId: deal?.id ?? null },
      ...(userId ? { userId } : {}),
    })
    if (outcome.company.created) {
      logAudit(orgId, "create", "company", outcome.company.id, outcome.company.name)
      createNotification({
        organizationId: orgId,
        type: "info",
        title: "Новая компания",
        message: `Добавлена компания «${outcome.company.name}»`,
        entityType: "company",
        entityId: outcome.company.id,
      }).catch(() => {})
      routeNewCompanyToTerritories(prisma, {
        orgId,
        company: { id: outcome.company.id, name: outcome.company.name, country: null, industry: null, employeeCount: null },
      }).catch(() => {})
    } else if (Object.keys(changes).length > 0) {
      logAudit(orgId, "update", "company", outcome.company.id, outcome.company.name, { newValue: { via: "contract-wizard", ...changes } })
    }

    return NextResponse.json(
      { success: true, data: { contract: normalizeContractRow(outcome.contract), company: outcome.company } },
      { status: 201 },
    )
  } catch (e) {
    if (isContractNumberTaken(e)) {
      return NextResponse.json({ error: "CONTRACT_NUMBER_TAKEN", code: "CONTRACT_NUMBER_TAKEN" }, { status: 409 })
    }
    console.error("[contracts/wizard POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
