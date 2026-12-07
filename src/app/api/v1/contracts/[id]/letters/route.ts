/**
 * Letters to the other side of a contract — «Письмо клиенту» (owner 2026-12-02, mock «Договор после подписи»,
 * screen «Письмо контрагенту», «Давай»; the words in src/lib/clm/contract-letters.ts).
 *
 *   GET  — the letters sent, and what the dialog starts from: the contract's days, both sides, the address the
 *          e-mail goes to, the letter's language and its next number.
 *   POST — send one: { kind, letterDate?, days?, effectiveDate?, claimText?, lang, via: "email" | "paper", to? }.
 *
 * Only a contract in force (active, renewing): 409 CONTRACT_NOT_IN_FORCE otherwise. Under the contract's lock the
 * letter gets its number, its text is frozen, its PDF is filed with the contract (purpose «letter»), and a
 * refusal to renew a contract that renews by itself stops that — as «Не продлевать» on the card does, with the
 * same who and when; a notice of termination schedules the termination on the day the letter names, as
 * «Расторгнуть договор» does, withdrawable on the card until then (owner 2026-12-07, «пофикси»). A proposal to end
 * it by agreement does not: the other side has to agree first, and the card then offers it with the day filled in
 * (`terminationOffer` on GET /contracts/:id). The e-mail goes after the commit: it may fail, and the letter is then on record as not
 * delivered (the history says so), with its PDF to send another way. Nothing is sent to anyone on «paper».
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { Prisma } from "@prisma/client"
import { mkdir, mkdtemp, rm, unlink, writeFile } from "fs/promises"
import { tmpdir } from "os"
import path from "path"
import crypto from "crypto"
import { prisma } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { checkPermission, type Role } from "@/lib/permissions"
import { runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { sealTenantFile } from "@/lib/crypto/tenant-file-encryption"
import { sendEmail } from "@/lib/email"
import { upsertRenewalAlerts } from "@/lib/contract-lifecycle/upsert-renewal-alerts"
import { generateContractLetterPdf } from "@/lib/clm/contract-letter-pdf"
import { letterDates, letterPlainText, letterProblem, letterText, type LetterLang } from "@/lib/clm/contract-letters"
import { planTermination } from "@/lib/clm/contract-closing"
import { EnvelopeVoidConflict } from "@/lib/clm/void-open-envelopes"
import { TerminationConflict, recordTermination } from "@/lib/clm/contract-termination-server"
import {
  LETTER_STATUSES,
  letterBodySchema,
  letterContractOf,
  letterInputOf,
  letterEmail,
  letterFileName,
  letterSetting,
  letterSuggestion,
  loadLetterContract,
} from "@/lib/clm/contract-letters-server"

const refuse = (code: string, status: number, extra: Record<string, unknown> = {}) => NextResponse.json({ error: code, code, ...extra }, { status })

class Conflict extends Error {}

const sendSchema = letterBodySchema.extend({
  via: z.enum(["email", "paper"]),
  to: z.string().max(320).nullable().optional(),
})

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const GET = withRlsAuth("contracts", "read", async (_req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params
  try {
    const row = await loadLetterContract(auth.orgId, id)
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })
    const [setting, letters] = await Promise.all([
      letterSetting(auth.orgId, row),
      prisma.contractLetter.findMany({
        where: { organizationId: auth.orgId, contractId: id },
        orderBy: { number: "desc" },
        select: { id: true, kind: true, number: true, letterDate: true, effectiveDate: true, lang: true, via: true, sentTo: true, emailStatus: true, sentAt: true, sentBy: true, fileId: true },
      }),
    ])
    const sentBy = (letters as Array<{ sentBy: string | null }>).map((l) => l.sentBy)
    const senders = [...new Set(sentBy.filter((v): v is string => Boolean(v)))]
    const users: Array<{ id: string; name: string | null }> = senders.length > 0
      ? await prisma.user.findMany({ where: { organizationId: auth.orgId, id: { in: senders } }, select: { id: true, name: true } })
      : []
    const nameOf = new Map(users.map((u) => [u.id, u.name]))
    const nextNumber = (letters[0]?.number ?? 0) + 1
    return NextResponse.json({
      success: true,
      data: {
        suggestion: letterSuggestion(row, setting, nextNumber, Boolean(auth.role && checkPermission(auth.role as Role, "settings", "write"))),
        letters: (letters as Array<{ sentBy: string | null }>).map((l) => ({ ...l, sentByName: l.sentBy ? nameOf.get(l.sentBy) ?? null : null })),
      },
    })
  } catch (e) {
    console.error("[contracts/:id/letters GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("contracts", "write", async (req, auth, { params }: { params: Promise<{ id: string }> }) => {
  const orgId = auth.orgId
  const userId = auth.userId ?? null
  const { id } = await params
  const parsed = sendSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID_REQUEST", 400)
  const body = parsed.data
  const now = new Date()

  const row = await loadLetterContract(orgId, id)
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (!(LETTER_STATUSES as readonly string[]).includes(row.status)) return refuse("CONTRACT_NOT_IN_FORCE", 409, { status: row.status })
  const chosen = letterInputOf(body, now)
  if (!chosen.ok) return refuse(chosen.code, 400)
  const contract = letterContractOf(row)
  const problem = letterProblem(contract, chosen.input)
  if (problem) return refuse(problem, 400)
  const to = body.via === "email" ? body.to?.trim() ?? "" : null
  if (to !== null && !EMAIL.test(to)) return refuse(to ? "RECIPIENT_INVALID" : "RECIPIENT_REQUIRED", 400)

  const setting = await letterSetting(orgId, row)
  let stored: string | null = null
  try {
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const locked = await tx.$queryRaw<Array<{ status: string; autoRenew: boolean; endDate: Date | null; terminationDate: Date | null }>>`
        SELECT status, "autoRenew", "endDate", "terminationDate" FROM "contracts" WHERE id = ${id} AND "organizationId" = ${orgId} FOR UPDATE`
      const current = locked[0]
      // What was read is what is written about: a status, an end, an auto-renewal or a termination changed meanwhile
      // is another decision.
      if (
        !current || current.status !== row.status || current.autoRenew !== row.autoRenew ||
        current.endDate?.getTime() !== row.endDate?.getTime() || current.terminationDate?.getTime() !== row.terminationDate?.getTime()
      ) {
        throw new Conflict("The contract changed concurrently")
      }
      const last = await tx.contractLetter.aggregate({ where: { organizationId: orgId, contractId: id }, _max: { number: true } })
      const n = (last._max.number ?? 0) + 1
      const text = letterText(contract, setting.parties, chosen.input, n, body.lang)
      const dates = letterDates(contract, chosen.input)
      // by e-mail — with the signature and the stamp; for paper — the place for them, signed by hand
      const pdf = Buffer.from(generateContractLetterPdf({ text, ourName: setting.parties.our.name, lang: body.lang, marks: body.via === "email" ? setting.marks : null }))

      const uploadDir = runtimePublicUploadDirectory("contracts")
      await mkdir(uploadDir, { recursive: true })
      const fileName = `${crypto.randomBytes(16).toString("hex")}.pdf`
      stored = path.join(uploadDir, fileName)
      await writeFile(stored, sealTenantFile(orgId, pdf))
      const file = await tx.contractFile.create({
        data: {
          organizationId: orgId,
          contractId: id,
          fileName,
          originalName: letterFileName(row.contractNumber, n),
          fileSize: pdf.byteLength,
          mimeType: "application/pdf",
          uploadedBy: userId,
          purpose: "letter",
        },
        select: { id: true },
      })
      const letter = await tx.contractLetter.create({
        data: {
          organizationId: orgId,
          contractId: id,
          kind: chosen.input.kind,
          number: n,
          letterDate: chosen.input.letterDate,
          lang: body.lang,
          effectiveDate: dates.effectiveDate,
          days: dates.days,
          claimText: chosen.input.kind === "claim" ? chosen.input.claimText?.trim() ?? null : null,
          body: letterPlainText(text),
          via: body.via,
          sentTo: to,
          sentAt: now,
          sentBy: userId,
          fileId: file.id,
        },
        select: { id: true, number: true },
      })

      // «Не продлевать» by letter: the contract stops renewing itself, as the card's button does it.
      const stopsAutoRenewal = chosen.input.kind === "non_renewal" && row.autoRenew
      if (stopsAutoRenewal) {
        const moved = await tx.contract.updateMany({
          where: { id, organizationId: orgId, status: row.status, endDate: row.endDate, autoRenew: true },
          data: { autoRenew: false, autoRenewStoppedAt: now, autoRenewStoppedBy: userId, autoRenewKeptFor: null },
        })
        if (moved.count !== 1) throw new Conflict("The contract changed concurrently")
      }

      // A notice of termination: the contract ends on the day the letter names — scheduled as «Расторгнуть договор»
      // schedules it (or at once, for a letter dated so far back that the day has come). Not when a termination is
      // already on record, nor when the day falls after the contract's own end: it runs out first.
      const ends = chosen.input.kind === "termination_notice" && !row.terminationDate && userId && dates.effectiveDate
        ? planTermination(
          { status: row.status, endDate: row.endDate, terminationDate: null },
          { terminationDate: dates.effectiveDate.toISOString().slice(0, 10), reason: "our_initiative", note: `${text.subject} ${text.numberLine}` },
          now,
        )
        : null
      const termination = ends?.ok
        ? {
          day: ends.day,
          immediate: ends.immediate,
          ...(await recordTermination(tx, {
            orgId,
            contractId: id,
            title: row.title,
            fromStatus: row.status,
            plan: ends,
            userId: userId!,
            now,
            letter: { id: letter.id, number: n },
            ipAddress: req.headers.get("x-forwarded-for"),
            userAgent: req.headers.get("user-agent"),
          })),
        }
        : null

      await tx.auditLog.create({
        data: {
          organizationId: orgId,
          ...(userId ? { userId } : {}),
          action: "update",
          entityType: "contract",
          entityId: id,
          entityName: row.title,
          ...(stopsAutoRenewal ? { oldValue: { autoRenew: { old: true, new: false } } } : {}),
          newValue: {
            reason: "letter_sent",
            letterId: letter.id,
            kind: chosen.input.kind,
            number: n,
            via: body.via,
            ...(stopsAutoRenewal ? { autoRenewalStopped: true } : {}),
            ...(termination ? { terminationDate: termination.day } : {}),
          },
        },
      })
      return { letterId: letter.id, n, text, pdf, stopsAutoRenewal, termination }
    })

    if (result.stopsAutoRenewal) {
      // The reminders now count from the end, not from the last day to object.
      await upsertRenewalAlerts(orgId, id, row.endDate, now).catch((e: unknown) =>
        console.error("[contracts letters] reminders not rescheduled:", e),
      )
    }

    let email: "sent" | "failed" | null = null
    if (to) {
      email = await sendLetterEmail(orgId, to, result, contract, setting.parties.our.name, body.lang, letterFileName(row.contractNumber, result.n))
      await prisma.contractLetter
        .updateMany({ where: { id: result.letterId, organizationId: orgId }, data: { emailStatus: email } })
        .catch((e: unknown) => console.error("[contracts letters] e-mail outcome not recorded:", e))
    }

    return NextResponse.json({
      success: true,
      data: {
        letterId: result.letterId,
        number: result.n,
        email,
        autoRenewalStopped: result.stopsAutoRenewal,
        // the notice scheduled the termination (or made it, for a day already come)
        termination: result.termination ? { date: result.termination.day, immediate: result.termination.immediate } : null,
      },
    })
  } catch (e) {
    if (stored) await unlink(stored).catch(() => {})
    if (e instanceof Conflict || e instanceof TerminationConflict || e instanceof EnvelopeVoidConflict) return refuse("CONFLICT", 409)
    console.error("[contracts/:id/letters POST]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

async function sendLetterEmail(
  orgId: string,
  to: string,
  letter: { n: number; text: ReturnType<typeof letterText>; pdf: Buffer },
  contract: ReturnType<typeof letterContractOf>,
  ourName: string,
  lang: LetterLang,
  filename: string,
): Promise<"sent" | "failed"> {
  let directory: string | null = null
  try {
    // `/tmp` by name first: it is the root `sendEmail` accepts attachments from.
    directory = await mkdtemp(path.join("/tmp", "contract-letter-")).catch(() => mkdtemp(path.join(tmpdir(), "contract-letter-")))
    const attachment = { filename, path: path.join(directory, "letter.pdf") }
    await writeFile(attachment.path, letter.pdf, { mode: 0o600 })
    const message = letterEmail(letter.text, contract, ourName, letter.n, lang)
    const sent = await sendEmail({ to, subject: message.subject, html: message.html, organizationId: orgId, transactional: true, attachments: [attachment] })
    return sent && typeof sent === "object" && "success" in sent && sent.success === false ? "failed" : "sent"
  } catch (error) {
    console.error("[contracts letters] e-mail failed:", error instanceof Error ? error.name : typeof error)
    return "failed"
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {})
  }
}
