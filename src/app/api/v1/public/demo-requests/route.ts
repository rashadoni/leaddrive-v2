import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { tellOwnerOfAsk } from "@/lib/access-gate/asks"
import { abroadCountry, askedWithoutVoen } from "@/lib/access-gate/abroad"
import { checkCompany } from "@/lib/access-gate/company"
import type { CompanyRefusal } from "@/lib/access-gate/rules"
import {
  DEMO_REQUEST_ALLOWED_HEADERS,
  DEMO_REQUEST_ALLOWED_METHODS,
  DEMO_REQUEST_PREFLIGHT_MAX_AGE_SECONDS,
  withDemoRequestCors,
} from "@/lib/demo-request-cors"
import { sendDemoRequestPartnerNotification } from "@/lib/demo-center/email"
import { demoPartnerSiteForOrigin, getSitePartnerSetting } from "@/lib/demo-center/site-partner"
import { verifyDemoFormSolution } from "@/lib/demo-center/form-challenge"
import { emailDomain } from "@/lib/demo-center/security"
import { demoRequestSchema } from "@/lib/demo-center/validation"
import { runWithRlsBypass } from "@/lib/rls-context"

/** How long a second press of the same person is answered by their first request. */
const ASKED_ONCE_MS = 24 * 60 * 60_000

function jsonResponse(request: Request, body: unknown, init?: ResponseInit) {
  return withDemoRequestCors(request, NextResponse.json(body, init))
}

export function OPTIONS(request: Request) {
  return withDemoRequestCors(
    request,
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: DEMO_REQUEST_ALLOWED_METHODS,
        "Access-Control-Allow-Methods": DEMO_REQUEST_ALLOWED_METHODS,
        "Access-Control-Allow-Headers": DEMO_REQUEST_ALLOWED_HEADERS,
        "Access-Control-Max-Age": String(DEMO_REQUEST_PREFLIGHT_MAX_AGE_SECONDS),
      },
    }),
  )
}

export async function POST(request: Request) {
  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return jsonResponse(request, { success: false, error: "Sorğu formatı düzgün deyil" }, { status: 400 })
  }

  const parsed = demoRequestSchema.safeParse(payload)
  if (!parsed.success) {
    return jsonResponse(
      request,
      {
        success: false,
        error: parsed.error.issues[0]?.message || "Məlumatları yoxlayın",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 },
    )
  }

  // Filled honeypots receive the same generic response without creating a row.
  if (parsed.data.website) {
    return quietlyDropped(request)
  }

  // The bot check (src/lib/demo-center/form-challenge.ts). A person can end up
  // without a usable one — it did not load, the tab sat open for hours — and
  // is asked to send again. Everything else only a script produces, and gets
  // the honeypot's answer so it cannot tell which check stopped it.
  const verdict = verifyDemoFormSolution(parsed.data.challenge)
  if (verdict === "missing" || verdict === "expired") {
    return jsonResponse(
      request,
      { success: false, code: `challenge_${verdict}`, error: "Səhifəni yeniləyib sorğunu yenidən göndərin." },
      { status: 400 },
    )
  }
  if (verdict !== "ok") {
    console.warn("[demo-request] bot check refused", { verdict })
    return quietlyDropped(request)
  }
  const challengeSalt = (parsed.data.challenge as { salt: string }).salt

  // A demo is asked for in a real company's name (owner, 2026-12-27: «я хочу, чтоб без VÖEN они не
  // могли запрашивать демо»). The registry silent today — the request goes with the name as typed,
  // and the owner is told that it was not checked: he decides on every one.
  // A company abroad has none and is asked for its name instead; the owner is told the country.
  const country = abroadCountry(request.headers)
  const abroad = askedWithoutVoen(parsed.data.voen, country) ? country : null
  const company = abroad ? { voen: null, state: null, name: null } : await checkCompany(parsed.data.voen)
  if (!company) return companyRefused(request, "VOEN_REQUIRED", "VÖEN-i yazın: 10 rəqəm.")
  if (company.state === "missing") return companyRefused(request, "VOEN_NOT_FOUND", "Vergi orqanında bu VÖEN ilə şirkət tapılmadı. Rəqəmləri yoxlayın.")
  if (company.state === "closed") return companyRefused(request, "COMPANY_CLOSED", "Bu şirkət fəaliyyətini dayandırıb, demo açmaq olmur.")
  const companyName = company.name ?? parsed.data.company
  if (!companyName) return companyRefused(request, "COMPANY_REQUIRED", "Şirkətin adını yazın.")

  // The same person of the same company asking again while the first request waits: one request, one
  // letter to the owner, the same answer.
  const waiting = await runWithRlsBypass(() =>
    prisma.demoRequest.findFirst({
      where: { voen: company.voen, emailNormalized: parsed.data.email, status: "SUBMITTED", createdAt: { gt: new Date(Date.now() - ASKED_ONCE_MS) } },
      select: { id: true },
    }),
  ).catch(() => null)
  if (waiting) return jsonResponse(request, { success: true, requestId: waiting.id, waiting: true, message: "Demo sorğusu qəbul edildi" }, { status: 201 })

  // The partner's own site the form sits on, from the browser's Origin. It is
  // stored as the request's source, and from there names whose demo this is
  // (src/lib/demo-center/brand.ts).
  const partnerSite = demoPartnerSiteForOrigin(request.headers.get("Origin"))

  const created = await runWithRlsBypass(() =>
    prisma.demoRequest.create({
      data: {
        ...(partnerSite ? { source: partnerSite } : {}),
        name: parsed.data.name,
        company: companyName,
        voen: company.voen,
        registryState: company.state,
        abroadCountry: abroad,
        jobTitle: parsed.data.jobTitle || null,
        email: parsed.data.email,
        emailNormalized: parsed.data.email,
        emailDomain: emailDomain(parsed.data.email),
        phone: parsed.data.phone || null,
        message: parsed.data.message || null,
        requestedModules: parsed.data.requestedModules,
        locale: parsed.data.locale,
        consentAt: new Date(),
        noCopyAt: new Date(),
        formChallengeSalt: challengeSalt,
      },
      select: {
        id: true,
        name: true,
        company: true,
        jobTitle: true,
        email: true,
        emailNormalized: true,
        locale: true,
        source: true,
        phone: true,
        message: true,
        requestedModules: true,
      },
    }),
  ).catch((error: unknown) => {
    // A solved challenge already spent on another request: a replay.
    if ((error as { code?: string })?.code === "P2002") return "replayed" as const
    console.error("[demo-request] could not store the request", error)
    return null
  })

  if (created === "replayed") {
    console.warn("[demo-request] bot check refused", { verdict: "replayed" })
    return quietlyDropped(request)
  }

  if (!created) {
    return jsonResponse(
      request,
      { success: false, error: "Sorğunu hazırda saxlaya bilmədik. Bir qədər sonra yenidən cəhd edin." },
      { status: 503 },
    )
  }

  // A request from a partner's own site (biznesdoktoru.az) reaches that
  // partner now, unconfirmed (owner, 2026-11-25): site, company, time and how
  // to reach the person — name, phone, email (owner, 2026-12-21). The address
  // is set in Demo Center, not in code. A missing address or a mail outage
  // never costs the prospect the request.
  if (partnerSite) {
    try {
      const partner = await getSitePartnerSetting(partnerSite)
      if (partner.available && partner.email) {
        const sent = await sendDemoRequestPartnerNotification({
          to: partner.email,
          site: partnerSite,
          company: created.company,
          name: created.name,
          email: created.email,
          phone: created.phone,
          at: new Date(),
        })
        const outcome = sent as { success?: boolean; error?: unknown } | null | undefined
        if (outcome?.success === false) {
          console.error("[demo-request] partner notification not sent", { requestId: created.id, site: partnerSite, error: outcome.error })
        }
      }
    } catch (error) {
      console.error("[demo-request] partner notification failed", { requestId: created.id, site: partnerSite }, error)
    }
  }

  // Nothing opens here. The owner gets the request with «allow» and «refuse» (src/lib/access-gate),
  // and the link leaves only after his «allow». A mail outage does not cost the request: it stands in
  // Demo Center with the same two buttons.
  await tellOwnerOfAsk("demo", created.id)

  return jsonResponse(
    request,
    { success: true, requestId: created.id, waiting: true, message: "Demo sorğusu qəbul edildi" },
    { status: 201 },
  )
}

/** What the form shows at its VÖEN field: the code for a page with its own words, the text for one without. */
function companyRefused(request: Request, code: CompanyRefusal, error: string) {
  return jsonResponse(request, { success: false, code, field: code === "COMPANY_REQUIRED" ? "company" : "voen", error }, { status: 400 })
}

function quietlyDropped(request: Request) {
  return jsonResponse(request, { success: true, message: "Demo sorğusu qəbul edildi" }, { status: 201 })
}
