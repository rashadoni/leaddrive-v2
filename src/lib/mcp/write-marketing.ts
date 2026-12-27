import { prisma } from "@/lib/prisma"
import { previewEmailAudience } from "@/lib/campaigns/send-campaign"
import { unfilledCampaignFields, CAMPAIGN_FIELDS } from "@/lib/campaigns/content"
import { sanitizeEmailHtml, stripHtmlToText } from "@/lib/sanitize"
import { buildContactWhere } from "@/lib/segment-conditions"
import { organizationLocale } from "@/lib/ticketing/customer-locale"
import { z } from "zod"
import type { McpPerson } from "./person"
import { Refused, changesOf, day, defineTool, line, lines, pickNamed, sendAsPerson, text } from "./write-kit"

/**
 * Segments, letter templates and e-mail campaigns as drafts. Nothing here reaches a customer: a campaign given a time
 * goes out by itself, so a time is never set from here, and what a planned or running campaign (or a running journey)
 * is made of — its segment, its template — is not changed from here either.
 */

const campaigns = { permission: "campaigns", section: "marketing" } as const
const segments = { permission: "segments", section: "marketing" } as const
const madeCampaign = (id: string) => ({ type: "campaign", id, href: `/campaigns/${id}` })
const madeSegment = (id: string) => ({ type: "segment", id, href: "/segments" })
const madeTemplate = (id: string) => ({ type: "email_template", id, href: "/email-templates" })

/** The campaigns that have left the draft and are not over: what they use may still go out. */
const GOING_OUT = ["scheduled", "sending", "paused", "ab_testing"]
const inUse = (what: string, name: string) => new Refused(`This ${what} is used by «${name}», which is planned or already running: a change would reach customers. It is changed in the CRM.`)

// ─── Segments ───────────────────────────────────────────────────────────────

const conditionFields = {
  company: line(200).optional(), source: line(100).optional(), brand: line(100).optional(), category: line(100).optional(), role: line(200).optional(), tag: line(100).optional(), contactName: line(200).optional(),
  hasEmail: z.literal(true).optional(), hasPhone: z.literal(true).optional(), createdAfter: day.optional(), createdBefore: day.optional(),
  engagementTier: z.enum(["hot", "warm", "cold"]).optional(), lastActivityAfter: day.optional(), lastActivityBefore: day.optional(), inactiveDays: z.number().int().min(1).max(3650).optional(),
}
type ConditionName = keyof typeof conditionFields
const CONDITION_NAMES = Object.keys(conditionFields) as ConditionName[]
const flag = (description: string) => ({ type: "boolean", enum: [true], description })
const CONDITION_PROPERTIES = {
  company: text("Company's name contains"), source: text("Contact's source, exactly: website, referral, cold_call, email, sms, social, event, other or the company's own"), brand: text("Brand, exactly"),
  category: text("Category, exactly: vip, regular, partner, prospect, inactive or the company's own"), role: text("Position contains"), tag: text("Has this tag"), contactName: text("Contact's name contains"),
  hasEmail: flag("true — only with an e-mail"), hasPhone: flag("true — only with a phone"), createdAfter: text("In the CRM since, YYYY-MM-DD"), createdBefore: text("In the CRM before, YYYY-MM-DD"),
  engagementTier: { type: "string", enum: ["hot", "warm", "cold"] }, lastActivityAfter: text("Last active after, YYYY-MM-DD"), lastActivityBefore: text("Last active before, YYYY-MM-DD"), inactiveDays: { type: "integer", description: "No activity for this many days" },
}
type Conditions = Record<string, unknown>
/** `name` in the stored conditions is the contact's; here it would be taken for the segment's own. */
const keyOf = (name: ConditionName) => name === "contactName" ? "name" : name
/** As the segment's own form keeps them: numbers as text. */
const conditionsOf = (input: Partial<Record<ConditionName, unknown>>): Conditions =>
  Object.fromEntries(CONDITION_NAMES.filter((name) => input[name] !== undefined).map((name) => [keyOf(name), name === "inactiveDays" ? String(input[name]) : input[name]]))
const shownCondition = (value: unknown) => value === undefined || value === null || value === "" ? null : value === true ? "yes" : typeof value === "object" ? JSON.stringify(value) : String(value)
const countOf = (orgId: string, conditions: Conditions): Promise<number> => prisma.contact.count({ where: buildContactWhere(orgId, conditions) })

const createSegment = defineTool({
  title: "Create a segment", needs: segments,
  description: "Create a segment: the contacts that meet every condition given. It fills itself as contacts change. The preview says how many there are now.",
  input: z.strictObject({ name: line(255), description: line(1000).optional(), ...conditionFields }),
  properties: { name: text("The segment's name"), description: text("What it is for"), ...CONDITION_PROPERTIES },
  required: ["name"],
  prepare: async (person, input) => {
    const conditions = conditionsOf(input)
    if (!Object.keys(conditions).length) throw new Refused("A segment without conditions is every contact. Ask the person whom it is for.")
    const [contactCount, same] = await Promise.all([
      countOf(person.orgId, conditions), prisma.contactSegment.findFirst({ where: { organizationId: person.orgId, name: { equals: input.name, mode: "insensitive" } }, select: { id: true } }),
    ])
    const saved = { name: input.name, ...(input.description ? { description: input.description } : {}), isDynamic: true, conditions }
    return {
      shown: lines({ segment: input.name, description: input.description, ...Object.fromEntries(CONDITION_NAMES.map((name) => [name, shownCondition(conditions[keyOf(name)])])), "contacts now": String(contactCount) }),
      warning: [same && "A segment with this name is already there.", !contactCount && "Nobody meets these conditions now."].filter(Boolean).join(" ") || undefined,
      payload: saved,
      make: async () => {
        const { data } = await sendAsPerson(person, "POST", "/api/v1/segments", async () => (await import("@/app/api/v1/segments/route")).POST, { body: { ...saved, contactCount } }) as { data: { id: string } }
        return madeSegment(data.id)
      },
    }
  },
})

type Segment = { id: string; name: string; description: string | null; conditions: unknown; isDynamic: boolean }
const segmentsOf = (orgId: string): Promise<Segment[]> =>
  prisma.contactSegment.findMany({ where: { organizationId: orgId }, orderBy: { name: "asc" }, select: { id: true, name: true, description: true, conditions: true, isDynamic: true } })
const pickSegment = async (orgId: string, wanted: string) => pickNamed(await segmentsOf(orgId), wanted, (one) => [one.name, one.id], "segment", (one) => one.name)

const updateSegment = defineTool({
  title: "Change a segment", needs: segments,
  description: "Rename a segment or change its conditions: those given are set, those listed in `remove` are taken off, the rest stay. One a planned or running campaign or journey uses is changed in the CRM.",
  input: z.strictObject({ segment: line(255), newName: line(255).optional(), description: line(1000).optional(), remove: z.array(z.enum(CONDITION_NAMES as [ConditionName, ...ConditionName[]])).min(1).optional(), ...conditionFields })
    .refine((input) => Object.keys(input).length > 1, "Name at least one thing to change")
    .refine((input) => !input.remove?.some((name) => input[name] !== undefined), "A condition is either set or removed"),
  properties: {
    segment: text("Its name or id, from segments"), newName: text("New name"), description: text("Replaces the old one"),
    remove: { type: "array", items: { type: "string", enum: CONDITION_NAMES }, description: "Conditions to take off" }, ...CONDITION_PROPERTIES,
  },
  required: ["segment"],
  prepare: async (person, input) => {
    const { orgId } = person
    const row = await pickSegment(orgId, input.segment)
    const was = (row.conditions && typeof row.conditions === "object" && !Array.isArray(row.conditions) ? row.conditions : {}) as Conditions
    const given = conditionsOf(input)
    const conditions = Object.fromEntries(Object.entries({ ...was, ...given }).filter(([name]) => !input.remove?.some((one) => keyOf(one) === name)))
    const newConditions = Boolean(input.remove) || Object.keys(given).length > 0
    if (newConditions) {
      const [campaign, journey] = await Promise.all([
        prisma.campaign.findFirst({ where: { organizationId: orgId, segmentId: row.id, status: { in: GOING_OUT } }, select: { name: true } }),
        prisma.journey.findFirst({ where: { organizationId: orgId, segmentId: row.id, status: "active" }, select: { name: true } }),
      ])
      const user = campaign ?? journey
      if (user) throw inUse("segment", user.name)
      if (!Object.keys(conditions).length) throw new Refused("A segment without conditions is every contact. Ask the person whom it is for.")
    }
    const contactCount = newConditions ? await countOf(orgId, conditions) : null
    const body = { ...(input.newName ? { name: input.newName } : {}), ...(input.description ? { description: input.description } : {}), ...(newConditions ? { conditions } : {}) }
    const shown = changesOf({
      name: [row.name, input.newName], description: [row.description, input.description],
      ...Object.fromEntries(CONDITION_NAMES.filter((name) => input[name] !== undefined || input.remove?.includes(name))
        .map((name) => [name, [shownCondition(was[keyOf(name)]), shownCondition(conditions[keyOf(name)]) ?? ""] as [string | null, string]])),
    })
    return {
      shown: { segment: row.name, ...shown, ...(contactCount === null ? {} : { "contacts now": String(contactCount) }) },
      warning: contactCount === 0 ? "Nobody meets these conditions now." : undefined,
      version: JSON.stringify(row), payload: { segment: row.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PUT", `/api/v1/segments/${row.id}`, async () => (await import("@/app/api/v1/segments/[id]/route")).PUT, { params: { id: row.id }, body: { ...body, ...(contactCount === null ? {} : { contactCount }) } })
        return madeSegment(row.id)
      },
    }
  },
})

// ─── Letter templates ───────────────────────────────────────────────────────

const letterText = (html: string) => {
  const plain = stripHtmlToText(html.replace(/<(?:br|\/p|\/div|\/h[1-6]|\/li|\/tr)\b[^>]*>/gi, "$&\n")).replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim()
  return plain.length > 3000 ? `${plain.slice(0, 2999)}…` : plain
}
/** A customer presses these: the person sees every address before the letter is kept. */
const letterLinks = (html: string) => [...new Set([...html.matchAll(/\b(?:href|src)\s*=\s*["']?([^"'\s>]+)/gi)].map((one) => one[1]))].join(" ; ")
const FIELDS = `Fields filled for each customer: ${CAMPAIGN_FIELDS.map((name) => `{{${name}}}`).join(", ")}.`
const requireFields = (...texts: Array<string | undefined>) => {
  const unknown = unfilledCampaignFields(texts)
  if (unknown.length) throw new Refused(`No campaign can fill ${unknown.map((name) => `{{${name}}}`).join(", ")}. ${FIELDS}`)
}
const BODY = { type: "string", description: `The letter in simple HTML: paragraphs, headings, lists, links. ${FIELDS}` }
const cleanBody = (html: string) => {
  const clean = sanitizeEmailHtml(html)
  if (!letterText(clean)) throw new Refused("The letter is empty.")
  return clean
}

const createTemplate = defineTool({
  title: "Create a letter template", needs: campaigns,
  description: "Write an e-mail template for campaigns. It is only kept: nothing is sent.",
  input: z.strictObject({ name: line(255), subject: line(500), body: line(100_000), language: z.enum(["az", "ru", "en"]).optional() }),
  properties: { name: text("The template's name, for the team"), subject: text("The letter's subject"), body: BODY, language: { type: "string", enum: ["az", "ru", "en"] } },
  required: ["name", "subject", "body"],
  prepare: async (person, input) => {
    requireFields(input.subject, input.body)
    const htmlBody = cleanBody(input.body)
    const organization = input.language ? null : await prisma.organization.findFirst({ where: { id: person.orgId }, select: { settings: true } })
    const body = { name: input.name, subject: input.subject, htmlBody, editorType: "html", language: input.language ?? organizationLocale(organization?.settings) }
    return {
      shown: lines({ template: input.name, subject: input.subject, letter: letterText(htmlBody), "links and pictures": letterLinks(htmlBody), language: body.language }), payload: body,
      make: async () => {
        const { data } = await sendAsPerson(person, "POST", "/api/v1/email-templates", async () => (await import("@/app/api/v1/email-templates/route")).POST, { body }) as { data: { id: string } }
        return madeTemplate(data.id)
      },
    }
  },
})

type Template = { id: string; name: string; subject: string | null; htmlBody: string | null; editorType: string; updatedAt: Date }
const templatesOf = (orgId: string, only: { isActive?: boolean } = {}): Promise<Template[]> =>
  prisma.emailTemplate.findMany({ where: { organizationId: orgId, ...only }, orderBy: { name: "asc" }, select: { id: true, name: true, subject: true, htmlBody: true, editorType: true, updatedAt: true } })

const updateTemplate = defineTool({
  title: "Change a letter template", needs: campaigns,
  description: "Change an e-mail template: its name, subject or text. One a planned or running campaign uses, and the text of one drawn in the visual editor, are changed in the CRM.",
  input: z.strictObject({ template: line(255), newName: line(255).optional(), subject: line(500).optional(), body: line(100_000).optional() }).refine((input) => Object.keys(input).length > 1, "Name at least one thing to change"),
  properties: { template: text("Its name or id, from email-templates"), newName: text("New name"), subject: text("New subject"), body: { ...BODY, description: `Replaces the whole letter. ${BODY.description}` } },
  required: ["template"],
  prepare: async (person, input) => {
    const { orgId } = person
    const row = pickNamed(await templatesOf(orgId), input.template, (one) => [one.name, one.id], "template", (one) => one.name)
    if (input.body && row.editorType === "visual") throw new Refused("This letter is drawn in the visual editor: its text is changed there, in the CRM.")
    requireFields(input.subject, input.body)
    const user: { name: string } | null = await prisma.campaign.findFirst({
      where: { organizationId: orgId, status: { in: GOING_OUT }, OR: [{ templateId: row.id }, { variants: { some: { templateId: row.id } } }] }, select: { name: true },
    })
    if (user) throw inUse("template", user.name)
    const htmlBody = input.body ? cleanBody(input.body) : undefined
    const body = { ...(input.newName ? { name: input.newName } : {}), ...(input.subject ? { subject: input.subject } : {}), ...(htmlBody ? { htmlBody } : {}) }
    const old = row.htmlBody ?? ""
    const shown = changesOf({
      name: [row.name, input.newName], subject: [row.subject, input.subject],
      // The same words with another look or address behind them are still a change.
      letter: htmlBody && htmlBody !== old ? [letterText(old) === letterText(htmlBody) ? null : letterText(old), letterText(htmlBody)] : [null, undefined],
      "links and pictures": htmlBody ? [letterLinks(old), letterLinks(htmlBody)] : [null, undefined],
    })
    return {
      shown: { template: row.name, ...shown }, version: row.updatedAt.toISOString(), payload: { template: row.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PUT", `/api/v1/email-templates/${row.id}`, async () => (await import("@/app/api/v1/email-templates/[id]/route")).PUT, { params: { id: row.id }, body })
        return madeTemplate(row.id)
      },
    }
  },
})

// ─── Campaigns ──────────────────────────────────────────────────────────────

const AUDIENCES = { all: "all contacts and leads", contacts: "all contacts", leads: "all leads" } as const
const audienceFields = { segment: line(255).optional(), audience: z.enum(["all", "contacts", "leads"]).optional() }
const AUDIENCE_PROPERTIES = { segment: text("For whom: a segment's name or id"), audience: { type: "string", enum: Object.keys(AUDIENCES), description: "Instead of a segment. Only when the person said so themselves" } }
const DRAFT_ONLY = "It stays a draft: nobody gets it until a person sends it or gives it a time in the CRM."

async function audienceOf(person: McpPerson, input: { segment?: string; audience?: keyof typeof AUDIENCES }) {
  const segment = input.segment ? await pickSegment(person.orgId, input.segment) : null
  const body = segment ? { recipientMode: "segment", segmentId: segment.id } : { recipientMode: input.audience!, segmentId: "" }
  const read = await previewEmailAudience(person.orgId, { ...body, recipientIds: [], recipientSource: null })
  if ("refusal" in read) throw new Refused("This audience cannot be read. Choose another segment.")
  return { body, shown: segment ? `segment: ${segment.name}` : AUDIENCES[input.audience!], reach: `${read.preview.eligible} of ${read.preview.total}` }
}
async function templateOf(person: McpPerson, wanted: string) {
  const row = pickNamed(await templatesOf(person.orgId, { isActive: true }), wanted, (one) => [one.name, one.id], "template", (one) => one.name)
  requireFields(row.subject ?? undefined, row.htmlBody ?? undefined)
  return row
}

const createCampaign = defineTool({
  title: "Draft an e-mail campaign", needs: campaigns,
  description: "Draft an e-mail campaign from a letter template, for a segment. Write the template and the segment first if there are none. Sending, a time to send and other channels are in the CRM.",
  input: z.strictObject({ name: line(255), template: line(255), subject: line(500).optional(), description: line(1000).optional(), ...audienceFields })
    .refine((input) => Boolean(input.segment) !== Boolean(input.audience), "Say for whom: either a segment or an audience"),
  properties: { name: text("The campaign's name, for the team"), template: text("The letter template's name or id"), subject: text("Left out — the template's own"), description: text("Note for the team"), ...AUDIENCE_PROPERTIES },
  required: ["name", "template"],
  prepare: async (person, input) => {
    requireFields(input.subject)
    const [template, audience] = await Promise.all([templateOf(person, input.template), audienceOf(person, input)])
    const subject = input.subject ?? template.subject
    if (!subject) throw new Refused("The template has no subject. Ask the person for one and pass it.")
    const body = { name: input.name, type: "email", status: "draft", subject, templateId: template.id, ...audience.body, ...(input.description ? { description: input.description } : {}) }
    return {
      shown: lines({ campaign: input.name, subject, letter: `template: ${template.name}`, for: audience.shown, "would get it now": audience.reach, description: input.description }), warning: DRAFT_ONLY, payload: body,
      make: async () => {
        const { data } = await sendAsPerson(person, "POST", "/api/v1/campaigns", async () => (await import("@/app/api/v1/campaigns/route")).POST, { body }) as { data: { id: string } }
        return madeCampaign(data.id)
      },
    }
  },
})

const updateCampaign = defineTool({
  title: "Change a campaign's draft", needs: campaigns,
  description: "Change an e-mail campaign that is still a draft: its name, subject, letter template or audience. One already planned or sent is not changed from here.",
  input: z.strictObject({ id: line(64), name: line(255).optional(), template: line(255).optional(), subject: line(500).optional(), description: line(1000).optional(), ...audienceFields })
    .refine((input) => Object.keys(input).length > 1, "Name at least one thing to change").refine((input) => !(input.segment && input.audience), "Either a segment or an audience"),
  properties: { id: text("The campaign's id, from campaigns"), name: text("New name"), template: text("Another letter template: its name or id"), subject: text("New subject"), description: text("Replaces the old one"), ...AUDIENCE_PROPERTIES },
  required: ["id"],
  prepare: async (person, input) => {
    const { orgId } = person
    const row = await prisma.campaign.findFirst({ where: { organizationId: orgId, id: input.id } })
    if (!row) throw new Refused("RECORD_NOT_FOUND")
    if (row.status !== "draft") throw new Refused("This campaign is not a draft any more: it is planned, going out or sent. It is changed in the CRM.")
    if (row.type !== "email") throw new Refused("Only e-mail campaigns are changed from here; this one is changed in the CRM.")
    if (row.isAbTest && (input.template || input.subject)) throw new Refused("This campaign compares several letters: they are changed in the CRM.")
    const flow = (row.flowData && typeof row.flowData === "object" && !Array.isArray(row.flowData) ? row.flowData : {}) as Record<string, unknown>
    if (input.template && flow.emailLetter) throw new Refused("This campaign's letter was written in the CRM itself: it is changed there.")
    requireFields(input.subject)
    const [template, audience, oldTemplate, oldSegment] = await Promise.all([
      input.template ? templateOf(person, input.template) : null, input.segment || input.audience ? audienceOf(person, input) : null,
      row.templateId ? prisma.emailTemplate.findFirst({ where: { organizationId: orgId, id: row.templateId }, select: { name: true } }) : null,
      row.segmentId ? prisma.contactSegment.findFirst({ where: { organizationId: orgId, id: row.segmentId }, select: { name: true } }) : null,
    ])
    const wasFor = row.recipientMode === "segment" ? `segment: ${oldSegment?.name ?? "—"}` : AUDIENCES[row.recipientMode as keyof typeof AUDIENCES] ?? row.recipientMode
    const body = {
      ...(input.name ? { name: input.name } : {}), ...(input.subject ? { subject: input.subject } : {}), ...(input.description ? { description: input.description } : {}), ...(template ? { templateId: template.id } : {}), ...audience?.body,
    }
    const shown = changesOf({ name: [row.name, input.name], subject: [row.subject, input.subject], letter: [oldTemplate?.name, template?.name], for: [wasFor, audience?.shown], description: [row.description, input.description] })
    return {
      shown: { campaign: row.name, ...shown, ...(audience ? { "would get it now": audience.reach } : {}) }, warning: DRAFT_ONLY, version: row.updatedAt.toISOString(), payload: { campaign: row.id, ...body },
      make: async () => {
        await sendAsPerson(person, "PUT", `/api/v1/campaigns/${row.id}`, async () => (await import("@/app/api/v1/campaigns/[id]/route")).PUT, { params: { id: row.id }, body })
        return madeCampaign(row.id)
      },
    }
  },
})

export const MARKETING_TOOLS = {
  create_segment: createSegment, update_segment: updateSegment, create_email_template: createTemplate, update_email_template: updateTemplate, create_campaign: createCampaign, update_campaign: updateCampaign,
}
