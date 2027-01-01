import { programOrigin } from "@/lib/oauth-starting-address"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { withLegacyCredentialMaintenance } from "@/lib/identity/legacy-credential-write"
import { sendEmail } from "@/lib/email"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { checkRateLimit, hashForRateLimit } from "@/lib/rate-limit"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { clientIp } from "@/lib/request-ip"
import { generateOneTimeToken } from "@/lib/one-time-token"
import { BRAND_NAME, companyAddress, isStaffDriveHost, type Brand } from "@/lib/brand"
import { COMPANY_BRAND_SELECT } from "@/lib/company-brand"
import { productLineOf } from "@/lib/product-line"
import { passwordResetLetter } from "@/lib/emails/account-letter"
import { locales, type Locale } from "@/i18n/routing"

// An unauthenticated endpoint that sends mail on demand is an abuse primitive
// twice over: it floods a victim's inbox, and it burns our sending reputation
// on a domain the whole product depends on. The same class was already closed
// for the registration endpoint after the 2026-08 pentest; this one was missed.
const IP_RATE_LIMIT = { maxRequests: 5, windowMs: 15 * 60_000 }
const EMAIL_RATE_LIMIT = { maxRequests: 3, windowMs: 60 * 60_000 }

const MAX_BODY_SIZE = 8 * 1024
// A single address legitimately belongs to a handful of tenants at most. The cap
// bounds the work one request can cause; anything beyond it is a data problem,
// not a user with many accounts.
const MAX_ACCOUNTS_PER_EMAIL = 10

const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().max(320).email(),
}).strict()

/** The person's own language, else the page's they asked on, else the company's; Azerbaijani when none is known. */
function letterLocale(...choices: unknown[]): Locale {
  return choices.find((choice): choice is Locale => locales.includes(choice as Locale)) ?? "az"
}

export async function POST(req: NextRequest) {
  const requestBody = await readJsonRequestWithinLimit(req, MAX_BODY_SIZE)
  if (!requestBody.ok) {
    return NextResponse.json(
      { error: requestBody.reason === "too_large" ? "Request body too large" : "Invalid JSON" },
      { status: requestBody.reason === "too_large" ? 413 : 400 },
    )
  }

  // The uniform answer below is what keeps this endpoint from confirming which
  // addresses exist, so every later exit returns exactly this object.
  const successResponse = () => NextResponse.json({
    success: true,
    message: "If the email exists, a reset link has been sent.",
  })

  const parsed = forgotPasswordSchema.safeParse(requestBody.value)
  // A malformed address is answered like a valid unknown one — a 400 here would
  // be a cheap oracle for probing address shapes.
  if (!parsed.success) return successResponse()
  const { email } = parsed.data

  if (!checkRateLimit(`forgot-password:ip:${clientIp(req)}`, IP_RATE_LIMIT)) {
    return successResponse()
  }
  // Hashed so the address never reaches the in-memory limiter or its logs.
  const emailKey = await hashForRateLimit(`forgot-password:${email}`)
  if (!checkRateLimit(`forgot-password:email:${emailKey}`, EMAIL_RATE_LIMIT)) {
    return successResponse()
  }

  return runWithRlsBypass(async () => {
    // Every account on this address, not the first one found.
    //
    // The previous `findFirst` was a multi-tenancy defect: the same person often
    // holds accounts in several tenants, and an arbitrary pick meant the link
    // could reset a different tenant's account than the one the user was locked
    // out of — repeatedly, since the pick is stable. Issuing one link per
    // account leaks nothing: only the owner of the mailbox receives them.
    const users = await prisma.user.findMany({
      where: { email, isActive: true },
      select: {
        id: true,
        name: true,
        role: true,
        organizationId: true,
        preferredLanguage: true,
        organization: { select: { name: true, ...COMPANY_BRAND_SELECT } },
      },
      take: MAX_ACCOUNTS_PER_EMAIL,
    })
    if (users.length === 0) return successResponse()

    const staffAddress = isStaffDriveHost(req.headers.get("host"))
    const pageLocale = req.cookies.get("NEXT_LOCALE")?.value
    // The link leads to the address the person asked at.
    const baseUrl = programOrigin(req)
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000)

    // One email PER ACCOUNT, each sent under its own tenant.
    //
    // The first version of this fix put every link into a single message sent
    // through users[0]'s organization. `sendEmail` writes the rendered body into
    // EmailLog, and EmailLog is scoped per organization — so tenant A's
    // operators would have found a working reset link for tenant B's account
    // sitting in their own email log. That is a cross-tenant account takeover,
    // and it is worse than the arbitrary-pick behaviour it replaced.
    //
    // Sending separately keeps each tenant's credentials inside that tenant's
    // mail log and provider. The recipient owns the mailbox either way, so a
    // second message costs them nothing but a line in the inbox.
    for (const user of users) {
      const { token, tokenHash } = generateOneTimeToken()
      const issued = await runWithTenant(user.organizationId, () => withLegacyCredentialMaintenance(prisma, user.organizationId,
        [{ kind: "USER", userId: user.id }], async tx => {
          // Bind issuance to the same active, non-anonymous mailbox owner.
          // Only the digest is stored; network delivery remains outside the TX.
          const changed = await tx.user.updateMany({
            where: { id: user.id, organizationId: user.organizationId, email, isActive: true, anonymizedAt: null },
            data: { resetToken: tokenHash, resetTokenExp: expiresAt },
          })
          return changed.count === 1
        }))
      if (!issued.allowed || !issued.value) continue

      // StaffDrive's client, and whoever asked at a StaffDrive address, is written to by StaffDrive and led there.
      const company = user.organization
      const brand: Brand = user.role !== "superadmin" && company?.slug && (staffAddress || productLineOf(company) === "staffdrive") ? "staffdrive" : "leaddrive"
      // After «#»: a browser does not send that part, so the token is in no server log.
      const resetUrl = `${brand === "staffdrive" ? companyAddress(company.slug, brand) : baseUrl}/reset-password#token=${token}`
      const letter = passwordResetLetter({
        brand, url: resetUrl, name: user.name ?? "", company: company?.name ?? "",
        locale: letterLocale(user.preferredLanguage, pageLocale, (company?.settings as { language?: unknown } | null)?.language),
      })

      await sendEmail({
        to: email,
        // The platform administrator's link never travels through a company: its administrators choose
        // that company's mail server and read its mail log.
        organizationId: user.role === "superadmin" ? undefined : user.organizationId,
        oneTimeLink: true,
        subject: letter.subject,
        html: letter.html,
        fromName: BRAND_NAME[brand],
        transactional: true,
      })
    }

    return successResponse()
  })
}
