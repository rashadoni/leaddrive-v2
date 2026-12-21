/**
 * A company's card in «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»).
 *
 * GET   — the requisites a contract takes from the company (name, VÖEN, address, director, phone, e-mail, bank),
 *         as the role's field permissions show them, plus `canEdit` and the fields this reader may not change
 *         (`locked`: closed by field permissions, or owned by an outside register — a 1C pharmacy's name and address),
 *         and the organization's last check of its VÖEN in the tax registry (`taxCheck`, 2026-12-04) — null when
 *         the VÖEN was never checked or the reader may not see the VÖEN.
 * PATCH — change them. Contracts write and companies write, as the wizard asks for the same change; a field the
 *         role may not write is refused by name (403 `FIELD_LOCKED`) instead of being dropped in silence. The journal
 *         keeps what each changed field was and became.
 *
 * Only a company the organization has a contract with: this is the contracts module's view of it, not the CRM's.
 * A signed contract keeps the requisites it was signed with — its text is frozen; the next one from the wizard
 * takes these.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { getFieldPermissions, filterEntityFields, filterWritableFields } from "@/lib/field-filter"
import { voenInput } from "@/lib/companies/az-taxpayer-registry"
import { BANK_FIELDS, companyBankFields } from "@/lib/companies/bank-requisites"
import { PHARMACY_SOURCE_FIELDS } from "@/lib/pharmacy-orders/pharmacy-source"
import { readTaxChecks } from "@/lib/clm/counterparty-check-store"

type Ctx = { params: Promise<{ id: string }> }

const REQUISITE_FIELDS = ["name", "voen", "address", "director", "phone", "email", ...BANK_FIELDS] as const
type RequisiteField = (typeof REQUISITE_FIELDS)[number]

const SELECT = Object.fromEntries([["id", true], ["externalSource", true], ...REQUISITE_FIELDS.map((field) => [field, true])]) as Record<string, true>

const blankToNull = (max: number) =>
  z.string().max(max).nullable().optional().transform((v) => (v === undefined ? undefined : v?.trim() ? v.trim().replace(/\s+/g, " ") : null))

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    voen: z.string().max(40).nullable().optional(),
    address: blankToNull(500),
    director: blankToNull(200),
    phone: blankToNull(50),
    email: blankToNull(200),
    ...companyBankFields,
  })
  .strict()

async function counterpartyCompany(orgId: string, id: string) {
  const company = await prisma.company.findFirst({ where: { id, organizationId: orgId, contracts: { some: { organizationId: orgId } } }, select: SELECT })
  return company as (Record<RequisiteField, string | null> & { id: string; externalSource: string | null }) | null
}

/** The fields this role may not change on this company. */
function lockedFields(company: { externalSource: string | null }, fieldPerms: Record<string, string>, role: string): RequisiteField[] {
  const writable = filterWritableFields(Object.fromEntries(REQUISITE_FIELDS.map((field) => [field, true])), fieldPerms, role)
  const owned = company.externalSource ? (PHARMACY_SOURCE_FIELDS as readonly string[]) : []
  return REQUISITE_FIELDS.filter((field) => !(field in writable) || owned.includes(field))
}

export const GET = withRlsAuth<Ctx>("contracts", "read", async (_req, { orgId, role }, { params }) => {
  const { id } = await params
  if (!checkPermission(role, "companies", "read")) return NextResponse.json({ error: "No right to see companies", code: "COMPANY_READ_DENIED" }, { status: 403 })
  try {
    const company = await counterpartyCompany(orgId, id)
    if (!company) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const fieldPerms = await getFieldPermissions(orgId, role, "company")
    const canEdit = checkPermission(role, "contracts", "write") && checkPermission(role, "companies", "write")
    const shown = filterEntityFields(company, fieldPerms, role) as Record<string, unknown>
    // The check names the VÖEN it was made for: a reader the field permissions hide the VÖEN from does not get it.
    const voen = typeof shown.voen === "string" ? shown.voen : null
    const taxCheck = voen ? ((await readTaxChecks(orgId, [voen])).get(voen) ?? null) : null
    return NextResponse.json({
      success: true,
      data: {
        company: shown,
        fromRegister: Boolean(company.externalSource),
        canEdit,
        locked: canEdit ? lockedFields(company, fieldPerms, role) : [...REQUISITE_FIELDS],
        taxCheck,
        canCheck: checkPermission(role, "contracts", "write"),
      },
    })
  } catch (e) {
    console.error("[contracts/counterparties/companies GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const PATCH = withRlsAuth<Ctx>("contracts", "write", async (req, { orgId, role, userId }, { params }) => {
  const { id } = await params
  if (!checkPermission(role, "companies", "write")) return NextResponse.json({ error: "No right to change companies", code: "COMPANY_WRITE_DENIED" }, { status: 403 })
  const parsed = patchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message, code: "INVALID" }, { status: 400 })
  const voen = voenInput(parsed.data.voen)
  if (!voen.ok) return NextResponse.json({ error: "VÖEN is ten digits", code: "INVALID_VOEN" }, { status: 400 })
  const sent: Record<string, unknown> = { ...parsed.data, voen: voen.value }
  for (const [key, value] of Object.entries(sent)) if (value === undefined) delete sent[key]

  try {
    const current = await counterpartyCompany(orgId, id)
    if (!current) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "")
    const changes = Object.fromEntries(Object.entries(sent).filter(([field, value]) => !same(current[field as RequisiteField], value)))
    if (Object.keys(changes).length === 0) return NextResponse.json({ success: true, data: { changed: [] } })

    const fieldPerms = await getFieldPermissions(orgId, role, "company")
    const refused = lockedFields(current, fieldPerms, role).filter((field) => field in changes)
    if (refused.length > 0) {
      const code = current.externalSource && refused.some((field) => (PHARMACY_SOURCE_FIELDS as readonly string[]).includes(field)) ? "SOURCE_MANAGED" : "FIELD_LOCKED"
      return NextResponse.json({ error: "These fields are not yours to change", code, fields: refused }, { status: code === "SOURCE_MANAGED" ? 409 : 403 })
    }

    const updated = await prisma.company.updateMany({ where: { id, organizationId: orgId }, data: changes })
    if (updated.count === 0) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const changed = Object.keys(changes)
    logAudit(orgId, "update", "company", id, (changes.name as string | undefined) ?? current.name ?? "", {
      oldValue: Object.fromEntries(changed.map((field) => [field, current[field as RequisiteField] ?? null])),
      newValue: { ...changes, via: "contracts.counterparties" },
      // who: a changed bank account with nobody's name next to it is no journal (audit 2026-12-05)
      ...(userId ? { userId } : {}),
    })
    return NextResponse.json({ success: true, data: { changed } })
  } catch (e) {
    console.error("[contracts/counterparties/companies PATCH]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
