/**
 * «İlk addımlar» on the meetings screen (src/lib/booking/first-steps.ts).
 *
 *   GET  → the four steps, the services so far, the hours, the link, the people
 *   POST { step: "service", title, durationMinutes, price, hostIds } → a new service
 *   POST { step: "hours", weekly }       → the same hours on every active service
 *   POST { step: "shared" }              → «Paylaşdım»
 *   POST { step: "whatsapp_skip" }       → «Lazım deyil»
 *
 * Every POST answers with the state as GET would, so the card redraws from
 * one source. Administrator only, like the services screen it shortcuts.
 */
import { randomBytes } from "crypto"
import type { Prisma } from "@prisma/client"
import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"
import { bookingDb as prisma } from "@/lib/booking/db"
import { withRlsAuth } from "@/lib/with-rls"
import { bookingAccess, bookingHostWhere } from "@/lib/booking/access"
import { bookingPageUrl } from "@/lib/booking/book"
import { bookingPageSchema, pagePriceData, slugTaken } from "@/lib/booking/page-input"
import { bookingSlug } from "@/lib/booking/service"
import { defaultWeeklyHours, parseWeeklyHours } from "@/lib/booking/availability"
import { FIRST_STEPS_SETTING, firstStepsState, freeBookingSlug, readFirstStepsMarks, type FirstStepsMarks } from "@/lib/booking/first-steps"
import { readWhatsAppBookingSetting } from "@/lib/booking/whatsapp-setting"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"

/** Where a meeting came from when a client made it — everything but staff. */
const CLIENT_SOURCES = ["public_link", "whatsapp", "phone"]

async function firstSteps(orgId: string) {
  const [organization, pages, clientBooking, hosts, currency] = await Promise.all([
    prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }),
    prisma.bookingPage.findMany({
      where: { organizationId: orgId, isActive: true },
      orderBy: { createdAt: "asc" },
      take: 50,
      select: { id: true, title: true, slug: true, durationMinutes: true, price: true, priceCurrency: true, hostIds: true, resourceIds: true, weekly: true },
    }),
    prisma.booking.findFirst({ where: { organizationId: orgId, source: { in: CLIENT_SOURCES } }, select: { id: true } }),
    prisma.user.findMany({ where: bookingHostWhere(orgId), select: { id: true, name: true }, orderBy: { name: "asc" } }),
    resolveOrgDefaultCurrency(orgId),
  ])
  // A service with nobody and nothing to book on cannot take a client: it is
  // not «done» for the purposes of a first step.
  const bookable = pages.filter((page) => page.hostIds.length > 0 || page.resourceIds.length > 0)
  const state = firstStepsState({
    services: bookable.length,
    weeklies: bookable.map((page) => page.weekly),
    marks: readFirstStepsMarks(organization?.settings),
    clientBooked: Boolean(clientBooking),
    whatsappOn: readWhatsAppBookingSetting(organization?.settings).mode === "book",
  })
  const first = bookable[0] ?? null
  return {
    steps: { services: state.services, hours: state.hours, shared: state.shared, whatsapp: state.whatsapp },
    done: state.done,
    total: state.total,
    show: state.show,
    services: bookable.slice(0, 20).map((page) => ({
      id: page.id,
      title: page.title,
      durationMinutes: page.durationMinutes,
      price: page.price === null ? null : String(page.price),
      priceCurrency: page.priceCurrency,
    })),
    servicesCount: bookable.length,
    weekly: parseWeeklyHours(first?.weekly) ?? defaultWeeklyHours(),
    link: first ? { title: first.title, url: bookingPageUrl(first.slug) } : null,
    hosts,
    currency,
  }
}

export const GET = withRlsAuth("bookings", "read", async (_req, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  if (!access.administrator) return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 })
  return NextResponse.json({ success: true, data: await firstSteps(auth.orgId) }, { headers: { "Cache-Control": "private, no-store" } })
})

const body = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("service"),
    title: z.string().trim().min(1).max(120),
    durationMinutes: z.number().int().min(5).max(480),
    // Optional on purpose: a meeting that is not sold shows no price anywhere
    // (owner, 2026-12-02: «вдруг клиент не хочет чтоб информация про цену»).
    price: z.number().min(0).max(1_000_000_000).nullable(),
    hostIds: z.array(z.string().min(1).max(64)).min(1).max(20),
  }),
  z.object({ step: z.literal("hours"), weekly: z.unknown() }),
  z.object({ step: z.literal("shared") }),
  z.object({ step: z.literal("whatsapp_skip") }),
])

/** One mark, set in place: the rest of `settings` belongs to other screens. */
async function mark(orgId: string, key: keyof FirstStepsMarks) {
  await prisma.$executeRawUnsafe(
    `UPDATE organizations SET settings = jsonb_set(COALESCE(settings::jsonb, '{}'::jsonb), '{${FIRST_STEPS_SETTING}}', COALESCE(settings::jsonb -> '${FIRST_STEPS_SETTING}', '{}'::jsonb) || $2::jsonb) WHERE id = $1`,
    orgId, JSON.stringify({ [key]: new Date().toISOString() }),
  )
}

export const POST = withRlsAuth("bookings", "write", async (req: NextRequest, auth) => {
  const access = await bookingAccess(auth)
  if (access instanceof NextResponse) return access
  if (!access.administrator) return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 })
  const parsed = body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ code: "INVALID" }, { status: 400 })
  const input = parsed.data
  const orgId = auth.orgId

  if (input.step === "service") {
    const hostIds = [...new Set(input.hostIds)]
    const known = await prisma.user.count({ where: bookingHostWhere(orgId, hostIds) })
    if (known !== hostIds.length) return NextResponse.json({ code: "HOSTS_REQUIRED" }, { status: 400 })
    // The hours a new service starts with are the ones the others already
    // have: the card sets them once for the whole organisation.
    const sibling = await prisma.bookingPage.findFirst({ where: { organizationId: orgId, isActive: true }, orderBy: { createdAt: "asc" }, select: { weekly: true } })
    const weekly = parseWeeklyHours(sibling?.weekly) ?? defaultWeeklyHours()
    const random = () => randomBytes(4).toString("hex").slice(0, 6)
    // The same defaults as a new service on the services screen
    // (booking-pages-panel.tsx, `newDraft`), read through the same schema, so a
    // service made here is one that screen can open and save unchanged.
    const page = (slug: string) => bookingPageSchema.parse({
      title: input.title, slug, description: null, durationMinutes: input.durationMinutes,
      bufferMinutes: 0, minNoticeMinutes: 120, maxDaysAhead: 14, locationType: "office", locationText: null,
      hostIds, resourceIds: [], price: input.price, category: null, weekly, isActive: true,
    })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const slug = await freeBookingSlug(bookingSlug(input.title), (candidate) => slugTaken(candidate), random)
      const data = page(attempt === 0 ? slug : `${slug.slice(0, 52)}-${random()}`)
      try {
        await prisma.bookingPage.create({
          data: {
            title: data.title, slug: data.slug, description: null, durationMinutes: data.durationMinutes,
            bufferMinutes: data.bufferMinutes, minNoticeMinutes: data.minNoticeMinutes, maxDaysAhead: data.maxDaysAhead,
            locationType: data.locationType, locationText: null, hostIds: data.hostIds, resourceIds: [],
            ...(await pagePriceData(orgId, data.price)),
            category: null,
            weekly: data.weekly as unknown as Prisma.InputJsonValue,
            isActive: true,
            organizationId: orgId,
            createdBy: auth.userId ?? null,
          },
        })
        break
      } catch (error) {
        // Two services named alike, saved in the same second: the second one
        // takes a link with a few random letters rather than failing.
        if ((error as { code?: string })?.code !== "P2002" || attempt === 1) throw error
      }
    }
    return NextResponse.json({ success: true, data: await firstSteps(orgId) }, { status: 201 })
  }

  if (input.step === "hours") {
    const weekly = parseWeeklyHours(input.weekly)
    if (!weekly || Object.values(weekly).every((day) => day.length === 0)) return NextResponse.json({ code: "INVALID_HOURS" }, { status: 400 })
    // Every active service, because the card asks «when do you work», not
    // «when is this one service on». A service with hours of its own is
    // changed back on its own screen.
    await prisma.bookingPage.updateMany({ where: { organizationId: orgId, isActive: true }, data: { weekly: weekly as unknown as Prisma.InputJsonValue } })
    await mark(orgId, "hoursAt")
    return NextResponse.json({ success: true, data: await firstSteps(orgId) })
  }

  await mark(orgId, input.step === "shared" ? "sharedAt" : "whatsappSkippedAt")
  return NextResponse.json({ success: true, data: await firstSteps(orgId) })
})
