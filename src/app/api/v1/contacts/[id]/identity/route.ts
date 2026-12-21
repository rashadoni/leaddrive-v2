/**
 * «Документ человека» on a contact card (owner 2026-12-02, mock «Договор с физлицом по FİN»): the identity
 * document a contract with this person was made by (src/lib/contacts/person-document.ts), kept sealed with the
 * organization's key.
 *
 * GET — someone who may change contacts gets the whole document; someone who only reads them gets the name, the
 *       kind of document and the FİN's last three signs (`masked: true`). No document — `data: null`. `canEdit` says
 *       whether the card may offer to add or change it.
 * PUT — the document as the card's form sends it (contacts:write); `null` takes it away.
 *
 * The journal says the document was kept or removed, never what it says.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { maskedPersonDocument, personDocumentInput, personDocumentOf } from "@/lib/contacts/person-document"
import { loadPersonDocument, savePersonDocument } from "@/lib/contacts/person-document-store"

type Ctx = { params: Promise<{ id: string }> }

async function contactOf(orgId: string, id: string) {
  return prisma.contact.findFirst({ where: { id, organizationId: orgId }, select: { id: true, fullName: true } })
}

export const GET = withRlsAuth<Ctx>("contacts", "read", async (_req, { orgId, role }, { params }) => {
  const { id } = await params
  try {
    const contact = await contactOf(orgId, id)
    if (!contact) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const document = await loadPersonDocument(orgId, contact.id)
    const full = checkPermission(role, "contacts", "write")
    return NextResponse.json({
      success: true,
      // `canEdit` — whether the card may offer «Добавить» / «Изменить»
      canEdit: full,
      data: !document ? null : full ? { masked: false, document } : { masked: true, document: maskedPersonDocument(document) },
    })
  } catch (e) {
    console.error("[contacts/identity GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const bodySchema = z.object({ document: personDocumentInput.nullable() })

export const PUT = withRlsAuth<Ctx>("contacts", "write", async (req, { orgId, userId }, { params }) => {
  const { id } = await params
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  try {
    const contact = await contactOf(orgId, id)
    if (!contact) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (parsed.data.document === null) {
      await prisma.contactIdentityDocument.deleteMany({ where: { organizationId: orgId, contactId: contact.id } })
      logAudit(orgId, "update", "contact", contact.id, contact.fullName, { newValue: { fields: ["identityDocument"], removed: true } })
      return NextResponse.json({ success: true, data: null })
    }
    const kept = personDocumentOf(parsed.data.document)
    if (!kept.ok) return NextResponse.json({ error: kept.problem, code: `PERSON_${kept.problem}` }, { status: 400 })
    await savePersonDocument(orgId, contact.id, kept.document, userId ?? null)
    logAudit(orgId, "update", "contact", contact.id, contact.fullName, { newValue: { fields: ["identityDocument"] } })
    return NextResponse.json({ success: true, data: { masked: false, document: kept.document } })
  } catch (e) {
    console.error("[contacts/identity PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
