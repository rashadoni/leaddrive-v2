import { z } from "zod"
import { DEMO_MODULE_IDS, isDemoModuleId } from "@/lib/demo-center/catalog"
import { DEMO_JOURNEY_MODULES, isDemoJourneyModuleId } from "@/lib/demo-center/journey/modules"
import { DEMO_JOURNEY_STATES, JOURNEY_REPORT_NAMES, getDemoJourneyScenario } from "@/lib/demo-center/journey"
import { normalizeEmail } from "@/lib/demo-center/security"

const optionalText = (max: number) => z.string().trim().max(max).optional().or(z.literal(""))

/**
 * What the marketing site's own form lets through must pass here too: a
 * refusal it did not predict reaches the prospect only as «Göndərmək
 * alınmadı». The site requires the name to be non-empty (a one-letter
 * initial is a real answer) and appends ~150 characters of language, page and
 * consent time to the message, so the message cap leaves room for both.
 */
export const demoRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  // Whose name the request goes in comes from the tax registry by the VÖEN
  // (src/lib/access-gate, owner 2026-12-27); a typed one is read only when the
  // registry does not answer.
  voen: z.string().max(40).default(""),
  company: optionalText(160),
  jobTitle: optionalText(120),
  email: z.string().trim().email().max(254).transform(normalizeEmail),
  phone: z.string().trim().min(5).max(40),
  message: optionalText(4_000),
  // The guided demo's modules the prospect ticked (journey/modules.ts), or a
  // catalog module from an older form; anything else is dropped.
  requestedModules: z.array(z.string()).max(DEMO_MODULE_IDS.length + DEMO_JOURNEY_MODULES.length).default([])
    .transform((values) => [...new Set(values.filter((value) => isDemoJourneyModuleId(value) || isDemoModuleId(value)))]),
  locale: z.enum(["az", "ru", "en"]).default("az"),
  consent: z.literal(true),
  // «I will not copy the program, record the screen or pass the access on»: kept with its moment.
  noCopy: z.literal(true),
  // Honeypot input is intentionally accepted here so bots receive the same
  // generic success response instead of learning which anti-spam check fired.
  website: z.string().max(500).optional(),
  // The bot check's solution; checked by the route, which answers a script
  // the way it answers the honeypot (src/lib/demo-center/form-challenge.ts).
  challenge: z.unknown().optional(),
  // Owner, 2026-09-23: «убери привязку к почте корпоративному». A gmail
  // address is how most buyers here write, and the demo is granted by hand
  // anyway — the address was never the thing that decided it.
})

/**
 * A grant is issued for EITHER a guided scenario OR a module playlist, never
 * both and never neither. Accepting both would leave the player choosing
 * which one the prospect was actually granted, and accepting neither would
 * issue a link that opens nothing.
 */
export const demoGrantIssueSchema = z.object({
  scenarioId: z.string().trim().min(1).max(120).optional(),
  moduleIds: z.array(z.string()).max(DEMO_MODULE_IDS.length).default([])
    .transform((values, context) => {
      const unique = [...new Set(values)]
      const invalid = unique.find((value) => !isDemoModuleId(value))
      if (invalid) {
        context.addIssue({ code: "custom", message: `Unknown demo module: ${invalid}` })
        return z.NEVER
      }
      return unique
    }),
  linkValidDays: z.number().int().min(1).max(30).default(7),
  sessionDurationMinutes: z.number().int().min(15).max(240).default(120),
  inactivityMinutes: z.number().int().min(5).max(60).default(30),
  locale: z.enum(["az", "ru", "en"]).default("az"),
  /** A real AI call to the prospect's proven phone. Only in a guided scenario. */
  liveCallEnabled: z.boolean().default(false),
  /** The prospect may connect his own Facebook Page for the day. Only in a guided scenario. */
  liveSocialEnabled: z.boolean().default(false),
}).superRefine((value, context) => {
  const hasScenario = !!value.scenarioId
  if (value.liveCallEnabled && !hasScenario) {
    context.addIssue({ code: "custom", path: ["liveCallEnabled"], message: "A live call needs a guided scenario" })
  }
  if (value.liveSocialEnabled && !hasScenario) {
    context.addIssue({ code: "custom", path: ["liveSocialEnabled"], message: "A Facebook Page connection needs a guided scenario" })
  }
  const hasModules = value.moduleIds.length > 0
  if (hasScenario && hasModules) {
    context.addIssue({ code: "custom", path: ["scenarioId"], message: "Choose a scenario or modules, not both" })
  }
  if (!hasScenario && !hasModules) {
    context.addIssue({ code: "custom", path: ["moduleIds"], message: "Choose a scenario or at least one module" })
  }
  if (hasScenario && !isApprovedDemoScenario(value.scenarioId!)) {
    context.addIssue({ code: "custom", path: ["scenarioId"], message: `Unknown demo scenario: ${value.scenarioId}` })
  }
})

/** The AI calls only the phone the prospect gave on the request form (owner
 *  decision 2026-09-22): the browser cannot name any other number, so a demo
 *  cannot be used to point the agent at somebody else's phone. */
export const demoPhoneCodeSchema = z.object({ useRequestPhone: z.literal(true) }).strict()

export const demoPhoneTelegramSchema = z.object({ consent: z.boolean() }).strict()

/** One message the prospect types in the demo's live WhatsApp thread. */
/** «WhatsApp-a mesaj göndərin»: the welcome to the request's own phone, with the consent line ticked. */
export const demoWhatsAppWelcomeSchema = z.object({
  action: z.literal("welcome"),
  consent: z.literal(true),
}).strict()

/** What the demo page may ask of its WhatsApp thread: our welcome, or a ticket from the next message. */
export const demoWhatsAppActionSchema = z.discriminatedUnion("action", [
  demoWhatsAppWelcomeSchema,
  z.object({ action: z.literal("ticket") }).strict(),
])

/**
 * What the demo page may ask of the prospect's own Facebook Page: start the
 * connect with the consent line ticked, pick one of the granted Pages by its
 * place in the list (never by an id), or «Ayır».
 */
export const demoSocialActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), consent: z.literal(true) }).strict(),
  z.object({ action: z.literal("choose"), page: z.number().int().min(0).max(24) }).strict(),
  z.object({ action: z.literal("disconnect") }).strict(),
])

export const demoPhoneVerifySchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/),
  consent: z.boolean(),
}).strict()

export const demoEventSchema = z.object({
  eventType: z.enum(["MODULE_OPENED", "STEP_VIEWED", "COMPLETED"]),
  moduleId: z.string().optional(),
  stepId: z.string().max(120).optional(),
  metadata: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
}).superRefine((event, context) => {
  if (event.eventType !== "COMPLETED" && (!event.moduleId || !isDemoModuleId(event.moduleId))) {
    context.addIssue({ code: "custom", path: ["moduleId"], message: "A valid module is required" })
  }
})

/** A guided story's progress report (journey/telemetry.ts). Strict: an extra
 *  field is refused rather than silently dropped. */
export const demoJourneyReportSchema = z.object({
  eventType: z.literal("JOURNEY"),
  name: z.enum(JOURNEY_REPORT_NAMES),
  sectionId: z.string().min(1).max(64),
  stepId: z.string().min(1).max(120).optional(),
  to: z.enum(DEMO_JOURNEY_STATES).optional(),
}).strict()

export const demoRejectSchema = z.object({
  reason: z.string().trim().min(3).max(500),
})

/** A scenario the server itself approves — never a free-form id from a form. */
function isApprovedDemoScenario(scenarioId: string): boolean {
  return getDemoJourneyScenario(scenarioId) !== null
}
