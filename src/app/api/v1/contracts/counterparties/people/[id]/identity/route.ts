/**
 * «Документ человека» in «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): the
 * same document and the same rules as `/api/v1/contacts/[id]/identity` on the CRM's contact card, answered under the
 * contracts module — a client with Contracts and no CRM has no contact card to open.
 *
 * GET — whoever may change contacts gets the whole document; whoever only reads them gets the name, the kind and
 *       «••••P7Q» (`masked: true`). No document — `data: null`. `canEdit` — the card may offer to add or change it.
 * PUT — contracts write and contacts write; `null` takes the document away. The journal says the document was kept
 *       or removed, never what it says.
 *
 * Only a person the organization has a contract with as a private person (src/lib/clm/counterparty-records.ts).
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { maskedPersonDocument, personDocumentInput, personDocumentOf } from "@/lib/contacts/person-document"
import { loadPersonDocument, savePersonDocument } from "@/lib/contacts/person-document-store"
import { counterpartyPerson } from "@/lib/clm/counterparty-records"

type Ctx = { params: Promise<{ id: string }> }

export const GET = withRlsAuth<Ctx>("contracts", "read", async (_req, { orgId, role }, { params }) => {
  const { id } = await params
  if (!checkPermission(role, "contacts", "read")) return NextResponse.json({ error: "No right to see contacts", code: "CONTACT_READ_DENIED" }, { status: 403 })
  try {
    const person = await counterpartyPerson(orgId, id)
    if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const document = await loadPersonDocument(orgId, person.id)
    const full = checkPermission(role, "contacts", "write")
    return NextResponse.json({
      success: true,
      canEdit: full && checkPermission(role, "contracts", "write"),
      data: !document ? null : full ? { masked: false, document } : { masked: true, document: maskedPersonDocument(document) },
    })
  } catch (e) {
    console.error("[contracts/counterparties/people/identity GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const bodySchema = z.object({ document: personDocumentInput.nullable() })

export const PUT = withRlsAuth<Ctx>("contracts", "write", async (req, { orgId, userId, role }, { params }) => {
  const { id } = await params
  if (!checkPermission(role, "contacts", "write")) return NextResponse.json({ error: "No right to change contacts", code: "CONTACT_WRITE_DENIED" }, { status: 403 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const person = await counterpartyPerson(orgId, id)
    if (!person) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (parsed.data.document === null) {
      await prisma.contactIdentityDocument.deleteMany({ where: { organizationId: orgId, contactId: person.id } })
      logAudit(orgId, "update", "contact", person.id, person.fullName, { newValue: { fields: ["identityDocument"], removed: true, via: "contracts.counterparties" }, ...(userId ? { userId } : {}) })
      return NextResponse.json({ success: true, data: null })
    }
    const kept = personDocumentOf(parsed.data.document)
    if (!kept.ok) return NextResponse.json({ error: kept.problem, code: `PERSON_${kept.problem}` }, { status: 400 })
    await savePersonDocument(orgId, person.id, kept.document, userId ?? null)
    logAudit(orgId, "update", "contact", person.id, person.fullName, { newValue: { fields: ["identityDocument"], via: "contracts.counterparties" }, ...(userId ? { userId } : {}) })
    return NextResponse.json({ success: true, data: { masked: false, document: kept.document } })
  } catch (e) {
    console.error("[contracts/counterparties/people/identity PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
