import { prisma } from "@/lib/prisma"
import { checkPermission } from "@/lib/permissions"
import { isTenantCapabilityEnabled } from "@/lib/tenant-capabilities"
import { getMtmSettings } from "@/lib/mtm-settings"
import { createMtmRouteAnswer } from "@/lib/mtm/create-route"
import { canCreateMtmRouteFor, resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { isValidTimezone, localDateTimeToUtc } from "@/lib/timezone"
import { z } from "zod"
import type { McpPerson } from "./person"
import { moduleOpen } from "./sections"
import { Refused, answered, day, defineTool, line, lines, pickNamed, text } from "./write-kit"

/** A field employee's route, always as a draft: they are told of it only when a person publishes it in the CRM. */

const mayPlan = (person: McpPerson) =>
  moduleOpen(person, "mtm") && isTenantCapabilityEnabled("route-field", person.org) && checkPermission(person.role, "mtm", "write")

const createRoute = defineTool({
  title: "Plan a route", needs: { permission: "mtm", section: "mtm" },
  offered: mayPlan,
  description: "Plan a field employee's route for a day as a draft: the shops, pharmacies or doctors to visit, in order. The employee is told nothing until the person publishes it in the CRM.",
  input: z.strictObject({
    date: day, employee: line(200).optional(), name: line(200).optional(), notes: line(2000).optional(),
    stops: z.array(z.strictObject({ customerId: line(64), contactId: line(64).optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional() })).min(1).max(60),
  }),
  properties: {
    date: text("Day, YYYY-MM-DD"), employee: text("The field employee's name, as in mtm/agents; left out — the person themselves"), name: text("The route's name"), notes: text("Notes for the employee"),
    stops: {
      type: "array", minItems: 1, maxItems: 60, description: "In the order of the visits",
      items: {
        type: "object", additionalProperties: false, required: ["customerId"],
        properties: { customerId: text("The point's id, from mtm/customers"), contactId: text("The doctor or other person visited there, from mtm/contacts"), time: text("HH:MM, the company's own time") },
      },
    },
  },
  required: ["date", "stops"],
  prepare: async (person, input, now) => {
    if (!mayPlan(person)) throw new Refused("Routes are not open to this person.")
    const { orgId, userId, role } = person
    const actor = await resolveMtmRouteActor(prisma, { organizationId: orgId, userId, webRole: role })
    if (!actor) throw new Refused("This person has no card in the field team, so they plan no routes.")
    type Agent = { id: string; name: string }
    const team: Agent[] = (await prisma.mtmAgent.findMany({ where: { organizationId: orgId, status: "ACTIVE", fieldDeletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }) as Agent[])
      .filter((one) => canCreateMtmRouteFor(actor, one.id))
    const agent = input.employee ? pickNamed(team, input.employee, (one) => [one.name, one.id], "field employee", (one) => one.name) : team.find((one) => one.id === actor.agentId)
    if (!agent) throw new Refused("Ask whose route it is and pass the employee's name.")
    const [settings, customers, contacts] = await Promise.all([
      getMtmSettings(orgId),
      prisma.mtmCustomer.findMany({ where: { organizationId: orgId, deletedAt: null, id: { in: input.stops.map((one) => one.customerId) } }, select: { id: true, name: true } }) as Promise<Array<{ id: string; name: string }>>,
      prisma.mtmContact.findMany({ where: { organizationId: orgId, deletedAt: null, id: { in: input.stops.flatMap((one) => one.contactId ?? []) } }, select: { id: true, displayName: true } }) as Promise<Array<{ id: string; displayName: string }>>,
    ])
    const zone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
    const seen = input.stops.map((stop, index) => {
      const point = customers.find((one) => one.id === stop.customerId)
      const contact = stop.contactId ? contacts.find((one) => one.id === stop.contactId) : undefined
      if (!point || (stop.contactId && !contact)) throw new Refused(`Stop ${index + 1} is not found. Take its id from mtm/customers or mtm/contacts.`)
      return `${stop.time ? `${stop.time} ` : ""}${point.name}${contact ? `, ${contact.displayName}` : ""}`
    })
    const body = {
      agentId: agent.id, date: input.date, status: "DRAFT", ...(input.name ? { name: input.name } : {}), ...(input.notes ? { notes: input.notes } : {}),
      points: input.stops.map((stop) => ({
        customerId: stop.customerId, ...(stop.contactId ? { contactId: stop.contactId } : {}),
        ...(stop.time ? { plannedTime: localDateTimeToUtc(`${input.date}T${stop.time}`, zone).toISOString() } : {}),
      })),
    }
    return {
      shown: lines({
        route: `${input.name ?? "without a name"}, a draft: the employee is not told`, for: agent.name, date: input.date,
        ...Object.fromEntries(seen.map((stop, index) => [`stop ${index + 1}`, stop])), notes: input.notes,
      }),
      warning: input.date < now.toISOString().slice(0, 10) ? "The day is already past." : undefined,
      payload: body,
      make: async () => {
        const { data } = await answered(await createMtmRouteAnswer({ orgId, userId, role, agentId: null, principal: "web" }, async () => body), {
          ROUTE_DUPLICATE: "The same route for this day is already in the CRM.", MTM_ROUTE_NON_WORKING_DAY: "This day is not a working one in the company's calendar.",
          MTM_ROUTE_REFERENCE_INVALID: "A stop, a doctor's workplace or the employee does not suit this day.",
        }) as { data: { id: string } }
        return { type: "mtm_route", id: data.id, href: "/mtm/routes" }
      },
    }
  },
})

export const ROUTE_TOOLS = { create_route: createRoute }
