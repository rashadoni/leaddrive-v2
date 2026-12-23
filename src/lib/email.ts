import { readFile, realpath, stat } from "node:fs/promises"
import path from "node:path"
import { withSignedRedirect } from "@/lib/tracking-link"
import { prisma } from "@/lib/prisma"
import { NOREPLY_EMAIL, EMAIL_FROM_ADDRESS, EMAIL_FROM_NAME_FALLBACK } from "@/lib/constants"
import { runtimePrivateUploadDirectory } from "@/lib/runtime-paths"
import {
  assertSafeMailHeaderValue,
  createSecureSmtpTransport,
  sanitizeMailHeaders,
} from "@/lib/secure-smtp"
import { sanitizeEmailHtml } from "@/lib/sanitize"
import { getSmtpConfig, MAIL_NOT_CONNECTED, platformSenderAddress, type SmtpConfig } from "@/lib/email-sender"
import { verifiedCompanyMail } from "@/lib/company-mail/sender"

function createTransporter(config: SmtpConfig) {
  return createSecureSmtpTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    user: config.smtpUser,
    pass: config.smtpPass,
    tls: config.smtpTls,
  })
}

const MAX_SMTP_ATTACHMENT_BYTES = 25 * 1024 * 1024
type MaterializedAttachment = { filename: string; content: Buffer; contentType?: string }

function attachmentContentType(filename: string): string | undefined {
  switch (path.extname(filename).toLowerCase()) {
    case ".pdf": return "application/pdf"
    case ".xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    case ".ics": return "text/calendar; charset=utf-8; method=PUBLISH"
    default: return undefined
  }
}

function isWithinRoot(filePath: string, root: string): boolean {
  const relative = path.relative(root, filePath)
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

async function materializeLocalAttachments(attachments?: { filename: string; path: string }[]): Promise<MaterializedAttachment[] | undefined> {
  if (!attachments?.length) return undefined
  const configuredRoots = [
    runtimePrivateUploadDirectory("email-attachments"),
    path.resolve("/tmp"),
    path.resolve("/private/tmp"),
  ]
  const roots = await Promise.all(configuredRoots.map(async root => realpath(root).catch(() => root)))

  return Promise.all(attachments.map(async attachment => {
    const filename = assertSafeMailHeaderValue("Attachment filename", attachment.filename)
    const resolved = await realpath(path.resolve(attachment.path))
    if (!roots.some(root => isWithinRoot(resolved, root))) {
      throw new Error("Email attachment path is outside approved temporary roots")
    }
    const metadata = await stat(resolved)
    if (!metadata.isFile() || metadata.size > MAX_SMTP_ATTACHMENT_BYTES) {
      throw new Error("Email attachment is not a bounded regular file")
    }
    const content = await readFile(resolved)
    if (content.length > MAX_SMTP_ATTACHMENT_BYTES) throw new Error("Email attachment exceeded its validated size")
    const contentType = attachmentContentType(filename)
    return { filename, content, ...(contentType ? { contentType } : {}) }
  }))
}

// Resend provider — transactional-email service with much better deliverability than
// self-hosted Gmail SMTP. Activated automatically when RESEND_API_KEY is set in env.
// Falls back to the SMTP path on any error.
async function sendViaResend(params: {
  from: string
  to: string
  subject: string
  html: string
  text?: string
  replyTo?: string
  headers?: Record<string, string>
  attachments?: MaterializedAttachment[]
}): Promise<{ messageId: string } | null> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) return null
  try {
    // A 429 means the letter was not taken — the provider's rate limit is shared by every letter and the
    // company-domain checks — so it is safe to hand it over again after the wait it asks for.
    for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.resend.com/emails", {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        from: params.from,
        to: params.to,
        subject: params.subject,
        html: params.html,
        ...(params.text ? { text: params.text } : {}),
        ...(params.replyTo ? { reply_to: params.replyTo } : {}),
        ...(params.headers ? { headers: params.headers } : {}),
        ...(params.attachments?.length ? {
          attachments: params.attachments.map(({ filename, content }) => ({
            filename, content: content.toString("base64"),
          })),
        } : {}),
      }),
    })
    if (res.status === 429 && attempt < 3) {
      const wait = Math.min(Number(res.headers.get("retry-after")) || 1, 5)
      await new Promise((resolve) => setTimeout(resolve, wait * 1000))
      continue
    }
    if (!res.ok) {
      const t = await res.text()
      console.error("[email] Resend failed:", res.status, t)
      return null
    }
    const json = await res.json()
    return { messageId: json.id || "resend" }
    }
  } catch (e) {
    console.error("[email] Resend exception:", e)
    return null
  }
}

// Postmark provider — transactional service used as automatic fallback if
// Resend rejects or errors. Activated when POSTMARK_SERVER_TOKEN is set.
// Converts our unified shape into Postmark's JSON schema (capitalized fields).
async function sendViaPostmark(params: {
  from: string
  to: string
  subject: string
  html: string
  text?: string
  replyTo?: string
  headers?: Record<string, string>
  attachments?: MaterializedAttachment[]
}): Promise<{ messageId: string } | null> {
  const token = process.env.POSTMARK_SERVER_TOKEN
  if (!token) return null
  try {
    const res = await fetch("https://api.postmarkapp.com/email", {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Postmark-Server-Token": token,
      },
      body: JSON.stringify({
        From: params.from,
        To: params.to,
        Subject: params.subject,
        HtmlBody: params.html,
        ...(params.text ? { TextBody: params.text } : {}),
        ...(params.replyTo ? { ReplyTo: params.replyTo } : {}),
        ...(params.headers
          ? { Headers: Object.entries(params.headers).map(([Name, Value]) => ({ Name, Value })) }
          : {}),
        MessageStream: process.env.POSTMARK_MESSAGE_STREAM || "outbound",
        ...(params.attachments?.length ? {
          Attachments: params.attachments.map(({ filename, content, contentType }) => ({
            Name: filename, Content: content.toString("base64"), ContentType: contentType ?? "application/octet-stream",
          })),
        } : {}),
      }),
    })
    if (!res.ok) {
      const t = await res.text()
      console.error("[email] Postmark failed:", res.status, t)
      return null
    }
    const json = await res.json()
    return { messageId: json.MessageID || "postmark" }
  } catch (e) {
    console.error("[email] Postmark exception:", e)
    return null
  }
}

// Plain-text fallback derived from HTML — reduces spam score: text/html multipart
// messages that carry both versions are trusted more than HTML-only ones.
function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** A link to one of our own unsubscribe pages — never rewritten for click tracking. */
function isUnsubscribeLink(url: string): boolean {
  try {
    const path = new URL(url.replace(/&amp;/g, "&")).pathname.replace(/\/$/, "")
    return path === "/unsubscribe" || path === "/s/unsubscribe" || path === "/portal/unsubscribe"
  } catch {
    return false
  }
}

/** What the mail log shows in place of a letter with a one-time link. */
const ONE_TIME_LINK_BODY =
  "<p>Birdəfəlik keçid göndərilib, məktubun mətni saxlanılmır.</p>" +
  "<p>Отправлена одноразовая ссылка, текст письма не хранится.</p>" +
  "<p>A one-time link was sent; the text of the letter is not kept.</p>"

export async function sendEmail({
  to,
  subject,
  html,
  text,
  replyTo,
  headers,
  organizationId,
  campaignId,
  templateId,
  contactId,
  leadId,
  variantId,
  sentBy,
  sequenceId,
  attachments,
  transactional = false,
  allowProviderFallback = true,
  companyMailOnly = false,
  oneTimeLink = false,
  fromName,
}: {
  to: string
  subject: string
  html: string
  text?: string
  replyTo?: string
  headers?: Record<string, string>
  organizationId?: string
  campaignId?: string
  templateId?: string
  contactId?: string
  /** The lead the email went to — a campaign also writes to leads, and a lead id is not a contact id. */
  leadId?: string
  variantId?: string
  sentBy?: string
  /** E4/E5 — tags cadence emails on the EmailLog (daily-limit count + step stats). */
  sequenceId?: string
  attachments?: { filename: string; path: string }[]
  /**
   * When true, skips the global SurveyUnsubscribe check. Use for registration
   * emails, password reset, ticket replies — anything a customer can't opt out
   * of without losing access to their own data. Defaults to false (= marketing).
   */
  transactional?: boolean
  /** Set false for delivery jobs that must not make a second handoff after an unknown outcome. */
  allowProviderFallback?: boolean
  /**
   * Campaign letters (owner 2026-12-05: «Только своя почта»): they leave only from the organization's
   * verified domain (src/lib/company-mail) — never from the platform's shared address or an SMTP box.
   * Without one the letter is not sent and the result says `MAIL_NOT_CONNECTED`.
   */
  companyMailOnly?: boolean
  /**
   * The letter carries a link that signs its reader in or sets a password. The mail log is read by the
   * organization's staff, so the log keeps that the letter went, not what it said.
   */
  oneTimeLink?: boolean
  /**
   * Who the letter says it is from when it leaves from the platform's shared address (a partner's demo,
   * src/lib/demo-center/brand.ts). A company's own verified address keeps the name set with it.
   */
  fromName?: string
}) {
  let safeHeaders: Record<string, string> | undefined
  try {
    to = assertSafeMailHeaderValue("Recipient", to)
    subject = assertSafeMailHeaderValue("Subject", subject)
    if (replyTo) replyTo = assertSafeMailHeaderValue("Reply-To", replyTo)
    safeHeaders = sanitizeMailHeaders(headers)
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : "Invalid email header" }
  }

  // Authoritative XSS/HTML choke point. EVERY sender flows through here —
  // workflow send_email, campaigns, sales sequences, transactional mail — so
  // sanitizing once, before the body is logged to `email_logs` or handed to any
  // provider, covers them all. A workflow/template author who stored
  // `<img src=x onerror=…>` (as happened 2026-07-24) can no longer make the
  // platform's signed domain emit an event handler or a `<script>`. Callers
  // that build trusted internal HTML (password reset, ticket replies) pass the
  // rich subset this profile keeps, so nothing legitimate is lost.
  html = sanitizeEmailHtml(html)
  const loggedBody = oneTimeLink ? ONE_TIME_LINK_BODY : html

  // Respect global opt-out unless this is a transactional email. We look up by
  // (organizationId, email) — if any row has surveyId=null we treat it as a
  // universal "do not send" flag.
  if (!transactional && organizationId) {
    const optedOut = await prisma.surveyUnsubscribe.findFirst({
      where: { organizationId, email: to.toLowerCase(), surveyId: null },
      select: { id: true },
    })
    if (optedOut) {
      console.log(`[EMAIL] Skipping — ${to} globally unsubscribed from ${organizationId}`)
      await prisma.emailLog.create({
        data: {
          organizationId,
          direction: "outbound",
          fromEmail: process.env.EMAIL_FROM_ADDRESS || NOREPLY_EMAIL,
          toEmail: to,
          subject,
          body: loggedBody,
          status: "skipped_unsubscribed",
          campaignId,
          templateId,
          contactId,
          leadId,
          variantId,
          sentBy,
          sequenceId,
        },
      }).catch(() => {})
      return { success: false, error: "Recipient unsubscribed" }
    }
  }

  // The organization's own verified domain comes first for every letter it sends; campaigns have no other way.
  const companyMail = organizationId ? await verifiedCompanyMail(organizationId) : null
  if (companyMailOnly && !companyMail) {
    if (organizationId) {
      await prisma.emailLog.create({
        data: {
          organizationId, direction: "outbound", fromEmail: NOREPLY_EMAIL, toEmail: to, subject, body: loggedBody,
          status: "failed", errorMessage: MAIL_NOT_CONNECTED.code, campaignId, templateId, contactId, leadId, variantId, sentBy, sequenceId,
        },
      }).catch(() => {})
    }
    return { success: false, error: MAIL_NOT_CONNECTED.code }
  }
  const companyFromStr = companyMail ? `"${companyMail.fromName}" <${companyMail.fromEmail}>` : null

  const config = await getSmtpConfig(organizationId)

  // When at least one transactional provider (Resend or Postmark) is enabled
  // AND EMAIL_FROM_ADDRESS is explicitly set, we use a single technical sender
  // address for ALL tenants and swap the friendly name to the organization's
  // display name. Postmark serves as automatic fallback for Resend.
  //
  // EMAIL_FROM_ADDRESS MUST be explicitly set: without it we'd try to send from
  // the constants default which won't be a verified domain → every email would
  // 400 from both APIs.
  // The same rule as `emailSenderStatus` (lib/email-sender), which the campaign
  // screens and the campaign send ask before anything goes out.
  let centralFromStr: string | null = null
  const explicitFrom = platformSenderAddress()
  if (explicitFrom) {
    let orgName = fromName ? assertSafeMailHeaderValue("Sender name", fromName).replaceAll('"', "") : EMAIL_FROM_NAME_FALLBACK
    if (organizationId && !fromName) {
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true },
      })
      orgName = org?.name || orgName
    }
    centralFromStr = `"${orgName}" <${explicitFrom}>`
  }

  const fallbackFromEmail = centralFromStr
    ? EMAIL_FROM_ADDRESS
    : config?.fromEmail || NOREPLY_EMAIL
  const fromEmail = companyMail ? companyMail.fromEmail : fallbackFromEmail

  // If neither the company domain, Resend nor SMTP is configured, log and bail.
  if (!companyMail && !config && !centralFromStr) {
    console.log(`[EMAIL] SMTP not configured | To: ${to} | Subject: ${subject}`)

    if (organizationId) {
      await prisma.emailLog.create({
        data: {
          organizationId,
          direction: "outbound",
          fromEmail,
          toEmail: to,
          subject,
          body: loggedBody,
          status: "failed",
          errorMessage: "SMTP not configured",
          campaignId,
          templateId,
          contactId,
          variantId,
          sentBy,
          sequenceId,
        },
      }).catch(() => {})
    }

    return { success: false, error: "SMTP not configured" }
  }

  try {
    // Validate/read once before any provider can send. Every fallback receives
    // these exact bytes; no provider dereferences paths or silently drops files.
    const materializedAttachments = await materializeLocalAttachments(attachments)
    const transporter = config ? createTransporter(config) : null
    const smtpFromStr = config
      ? (config.fromName ? `"${config.fromName}" <${config.fromEmail}>` : config.fromEmail)
      : null
    // Resend path gets the centralized sender; SMTP path keeps per-tenant from.
    const fromStr = centralFromStr || smtpFromStr || NOREPLY_EMAIL
    const textBody = text || htmlToPlainText(html)

    // Create log first to get ID for tracking pixel
    let logId: string | undefined
    if (organizationId && campaignId) {
      try {
        const log = await prisma.emailLog.create({
          data: {
            organizationId,
            direction: "outbound",
            fromEmail,
            toEmail: to,
            subject,
            body: loggedBody,
            status: "pending",
            campaignId,
            templateId,
            contactId,
            leadId,
            variantId,
            sentBy,
            sequenceId,
          },
        })
        logId = log.id
      } catch {}
    }

    // Inject tracking pixel and rewrite links for campaign emails
    let finalHtml = html
    if (logId && campaignId) {
      const baseUrl = process.env.NEXTAUTH_URL || "https://app.leaddrivecrm.org"
      // Inject open tracking pixel before </body> or at the end
      const trackingPixel = `<img src="${baseUrl}/api/v1/tracking/open?logId=${logId}" width="1" height="1" style="display:none" alt="" />`
      if (finalHtml.includes("</body>")) {
        finalHtml = finalHtml.replace("</body>", `${trackingPixel}</body>`)
      } else {
        finalHtml += trackingPixel
      }
      // Rewrite links for click tracking (only http/https links in href)
      finalHtml = finalHtml.replace(/href="(https?:\/\/[^"]+)"/g, (match, url) => {
        // The unsubscribe link stays as it is: a recipient leaving the list is
        // not a click on the campaign (it would count as engagement and as an
        // attribution touchpoint).
        if (isUnsubscribeLink(url)) return match
        // F-29: sign the redirect target so this domain cannot be borrowed to
        // front someone else's page. See src/lib/tracking-link.ts.
        return `href="${withSignedRedirect(`${baseUrl}/api/v1/tracking/click?logId=${logId}&url=${encodeURIComponent(url)}`, url)}"`
      })
    }

    // The company's own domain first (src/lib/company-mail): the letter leaves from its address, and the
    // customer's answer goes to its mailbox unless the caller routes replies elsewhere (a ticket's token).
    let info: { messageId: string } | null = null
    let sentFrom = fromEmail
    if (companyMail && companyFromStr) {
      info = await sendViaResend({
        from: companyFromStr,
        to,
        subject,
        html: finalHtml,
        text: textBody,
        replyTo: replyTo || companyMail.replyTo,
        headers: safeHeaders,
        attachments: materializedAttachments,
      })
      if (!info && (companyMailOnly || !allowProviderFallback)) {
        throw new Error("Email delivery failed: the company mail domain did not take the letter")
      }
      // Not taken: an ordinary letter still reaches the customer the old way, under the company's name.
      if (!info && !config && !centralFromStr) {
        throw new Error("Email delivery failed: the company mail domain did not take the letter")
      }
    }
    const fallbackReplyTo = replyTo || companyMail?.replyTo

    if (!info) {
    sentFrom = fallbackFromEmail
    // Provider fallback chain: Resend → Postmark → per-tenant SMTP. First
    // provider that returns a messageId wins. Postmark only fires if Resend
    // returned null (= no key OR API rejected). The SMTP branch only fires if
    // both transactional services are unavailable.
    const resendResult = await sendViaResend({
      from: fromStr,
      to,
      subject,
      html: finalHtml,
      text: textBody,
      replyTo: fallbackReplyTo,
      headers: safeHeaders,
      attachments: materializedAttachments,
    })
    if (!resendResult && !allowProviderFallback && process.env.RESEND_API_KEY) {
      throw new Error("Email delivery failed: Resend did not confirm delivery")
    }

    const postmarkResult = resendResult
      ? null
      : await sendViaPostmark({
          from: fromStr,
          to,
          subject,
          html: finalHtml,
          text: textBody,
          replyTo: fallbackReplyTo,
          headers: safeHeaders,
          attachments: materializedAttachments,
        })
    if (!resendResult && !postmarkResult && !allowProviderFallback && process.env.POSTMARK_SERVER_TOKEN) {
      throw new Error("Email delivery failed: Postmark did not confirm delivery")
    }

    if (resendResult) {
      info = { messageId: resendResult.messageId }
    } else if (postmarkResult) {
      info = { messageId: postmarkResult.messageId }
    } else if (transporter) {
      info = await transporter.sendMail({
        from: fromStr,
        to,
        subject,
        html: finalHtml,
        text: textBody,
        ...(fallbackReplyTo ? { replyTo: fallbackReplyTo } : {}),
        ...(safeHeaders ? { headers: safeHeaders } : {}),
        ...(materializedAttachments?.length ? { attachments: materializedAttachments } : {}),
      })
    } else {
      throw new Error("Email delivery failed: Resend + Postmark rejected and no SMTP fallback configured")
    }
    }

    // Update log with success
    if (logId) {
      await prisma.emailLog.update({
        where: { id: logId },
        data: { status: "sent", messageId: info.messageId, fromEmail: sentFrom },
      }).catch(() => {})
    } else if (organizationId) {
      await prisma.emailLog.create({
        data: {
          organizationId,
          direction: "outbound",
          fromEmail: sentFrom,
          toEmail: to,
          subject,
          body: loggedBody,
          status: "sent",
          messageId: info.messageId,
          campaignId,
          templateId,
          contactId,
          variantId,
          sentBy,
          sequenceId,
        },
      }).catch(() => {})
    }

    return { success: true, messageId: info.messageId }
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : "Unknown error"
    // Log failure
    if (organizationId) {
      await prisma.emailLog.create({
        data: {
          organizationId,
          direction: "outbound",
          fromEmail,
          toEmail: to,
          subject,
          body: loggedBody,
          status: "failed",
          errorMessage,
          campaignId,
          templateId,
          contactId,
          variantId,
          sentBy,
          sequenceId,
        },
      }).catch(() => {})
    }

    return { success: false, error: "Failed to send email" }
  }
}

function escapeHtmlValue(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

export function renderTemplate(htmlBody: string, variables: Record<string, string>): string {
  let rendered = htmlBody
  for (const [key, value] of Object.entries(variables)) {
    rendered = rendered.replaceAll(`{{${key}}}`, escapeHtmlValue(value))
  }
  return rendered
}
