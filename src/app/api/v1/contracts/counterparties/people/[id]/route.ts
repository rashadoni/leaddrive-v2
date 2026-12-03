/**
 * A private person's card in «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»):
 * their name, phone and e-mail as the role's field permissions show them. The identity document is the next route
 * (`./identity`), with the same rules as on the CRM's contact card.
 *
 * Only a person the organization has a contract with, made with them rather than with a company
 * (src/lib/clm/counterparties.ts `counterpartyOf`).
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { getFieldPermissions, filterEntityFields } from "@/lib/field-filter"
import { counterpartyPerson } from "@/lib/clm/counterparty-records"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("contracts", "read", async (_req, { orgId, role }, { params }) => {
  const { id } = await params
  if (!checkPermission(role, "contacts", "read")) return NextResponse.json({ error: "No right to see contacts", code: "CONTACT_READ_DENIED" }, { status: 403 })
  try {
    const person = await counterpartyPerson(orgId, id)
    if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const fieldPerms = await getFieldPermissions(orgId, role, "contact")
    return NextResponse.json({ success: true, data: { person: filterEntityFields(person, fieldPerms, role) } })
  } catch (e) {
    console.error("[contracts/counterparties/people GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
