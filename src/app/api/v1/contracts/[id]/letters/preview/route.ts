/**
 * POST /api/v1/contracts/:id/letters/preview — the PDF a letter would be («Скачать PDF» in the letter dialog,
 * src/components/contracts/contract-letter-dialog.tsx), with the number it would get. Nothing is stored or
 * sent. The same body as a letter, without `to` (src/app/api/v1/contracts/[id]/letters/route.ts).
 *
 * The preview never carries the signer's signature or the company stamp — a place for the stamp instead, as a
 * letter on paper has. Those images go only on a letter that is recorded and sent by e-mail: here nothing is
 * numbered, stored or logged, so a preview with them was an unrecorded signed letter with any text in it, for
 * anyone who edits contracts. And, as a letter, only for a contract in force: 409 CONTRACT_NOT_IN_FORCE.
 */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { generateContractLetterPdf } from "@/lib/clm/contract-letter-pdf"
import { letterProblem, letterText } from "@/lib/clm/contract-letters"
import { LETTER_STATUSES, letterBodySchema, letterContractOf, letterFileName, letterInputOf, letterSetting, loadLetterContract } from "@/lib/clm/contract-letters-server"

const refuse = (code: string, status: number, extra?: Record<string, unknown>) => NextResponse.json({ error: code, code, ...extra }, { status })

export const POST = withRlsAuth("contracts", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  const parsed = letterBodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID_REQUEST", 400)
  try {
    const row = await loadLetterContract(auth.orgId, id)
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (!(LETTER_STATUSES as readonly string[]).includes(row.status)) return refuse("CONTRACT_NOT_IN_FORCE", 409, { status: row.status })
    const chosen = letterInputOf(parsed.data, new Date())
    if (!chosen.ok) return refuse(chosen.code, 400)
    const contract = letterContractOf(row)
    const problem = letterProblem(contract, chosen.input)
    if (problem) return refuse(problem, 400)
    const [setting, last] = await Promise.all([
      letterSetting(auth.orgId, row),
      prisma.contractLetter.aggregate({ where: { organizationId: auth.orgId, contractId: id }, _max: { number: true } }),
    ])
    const n = (last._max.number ?? 0) + 1
    const text = letterText(contract, setting.parties, chosen.input, n, parsed.data.lang)
    const pdf = generateContractLetterPdf({ text, ourName: setting.parties.our.name, lang: parsed.data.lang, marks: null })
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${letterFileName(row.contractNumber, n)}"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (e) {
    console.error("[contracts/:id/letters/preview POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
