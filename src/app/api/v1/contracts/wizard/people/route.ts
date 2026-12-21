/**
 * «Найти в CRM» for a private person on the wizard's step 2 (owner 2026-12-02, mock «Договор с физлицом по FİN»).
 *
 * GET ?q=<text> — up to eight contact cards found by name, phone, or the whole FİN (seven signs): the FİN is
 *                 found only whole, by its blind index — part of it finds nobody. A hit shows only the FİN's last
 *                 three signs.
 * GET ?id=<contactId> — the picked card with its identity document, to fill the form.
 *
 * Auth: contracts:write and contacts:read — the contract will carry the document in its text anyway, so the person
 * making it sees it; someone who does not read contacts finds nobody here.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission } from "@/lib/permissions"
import { containsInsensitive } from "@/lib/list-view"
import { customerPhonesHiddenFrom } from "@/lib/customer-phone-privacy"
import { maskedFin, normaliseFin } from "@/lib/contacts/person-document"
import { contactIdsWithFin, loadPersonDocument, loadPersonDocuments } from "@/lib/contacts/person-document-store"

const SELECT = { id: true, fullName: true, phone: true, email: true, company: { select: { id: true, name: true } } } as const
const MAX_HITS = 8

export const GET = withRlsAuth("contracts", "write", async (req, auth) => {
  const { orgId, role } = auth
  if (!checkPermission(role, "contacts", "read")) {
    return NextResponse.json({ error: "No right to read contacts", code: "CONTACT_READ_DENIED" }, { status: 403 })
  }
  const params = new URL(req.url).searchParams
  const id = params.get("id")?.trim()
  const q = params.get("q")?.trim().replace(/\s+/g, " ").slice(0, 100) ?? ""
  try {
    if (id) {
      const contact = await prisma.contact.findFirst({ where: { id, organizationId: orgId }, select: SELECT })
      if (!contact) return NextResponse.json({ error: "Not found" }, { status: 404 })
      const document = await loadPersonDocument(orgId, contact.id)
      return NextResponse.json({ success: true, data: { ...contact, document } })
    }
    if (q.length < 2) return NextResponse.json({ success: true, data: [] })

    // Seven Latin letters and digits may be a FİN: that one card first.
    const fin = normaliseFin(q)
    const byFin = fin ? await contactIdsWithFin(orgId, fin) : []
    const phonesHidden = customerPhonesHiddenFrom(auth)
    // A phone is kept as typed («+994 50 123 45 67»): its last digits are found whatever stands between them.
    const digits = q.replace(/\D/g, "").slice(-9)
    const rows: Array<{ id: string; fullName: string; phone: string | null; email: string | null; company: { id: string; name: string } | null }> =
      await prisma.contact.findMany({
        where: {
          organizationId: orgId,
          OR: [
            ...(byFin.length > 0 ? [{ id: { in: byFin } }] : []),
            { fullName: containsInsensitive(q) },
            ...(!phonesHidden && digits.length >= 7 ? [{ phone: { contains: digits.split("").join("%") } }] : []),
          ],
        },
        select: SELECT,
        orderBy: { updatedAt: "desc" },
        take: MAX_HITS * 2,
      })
    const ordered = [...rows.filter((r) => byFin.includes(r.id)), ...rows.filter((r) => !byFin.includes(r.id))].slice(0, MAX_HITS)
    const documents = await loadPersonDocuments(orgId, ordered.map((r) => r.id))
    return NextResponse.json({
      success: true,
      data: ordered.map((row) => {
        const document = documents.get(row.id)
        return {
          id: row.id,
          fullName: row.fullName,
          phone: row.phone,
          company: row.company,
          hasDocument: Boolean(document),
          legalName: document?.legalName ?? null,
          fin: maskedFin(document?.fin),
          finMatch: byFin.includes(row.id),
        }
      }),
    })
  } catch (e) {
    console.error("[contracts/wizard/people GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
