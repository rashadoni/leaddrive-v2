/**
 * What the company itself does, for Da Vinci's analyses: its name and what it sells, as CRM knows them. Until 2026-12-24
 * three prompts told the model that every organisation was «an IT outsourcing company» — a pharmacy wholesaler's leads
 * were judged by how good they were for outsourcing. Nothing is guessed here: what CRM does not know is said to be
 * unknown, and the model is told not to assume a trade.
 */
import { prisma } from "@/lib/prisma"

const NAMED = 15

export async function describeCompanyBusiness(orgId: string): Promise<string> {
  const [organization, products, services] = (await Promise.all([
    prisma.organization.findFirst({ where: { id: orgId }, select: { name: true } }),
    prisma.product.findMany({ where: { organizationId: orgId, isActive: true }, orderBy: { createdAt: "asc" }, take: NAMED, select: { name: true } }),
    prisma.bookingPage.findMany({ where: { organizationId: orgId, isActive: true }, orderBy: { createdAt: "asc" }, take: NAMED, select: { title: true } }),
  ])) as [{ name: string } | null, Array<{ name: string }>, Array<{ title: string }>]
  const sells = [...new Set([...products.map((row) => row.name), ...services.map((row) => row.title)].map((name) => name.trim().slice(0, 80)).filter(Boolean))].slice(0, NAMED)
  return [
    `The company whose CRM this is: ${organization?.name ?? "name not recorded"}.`,
    sells.length > 0
      ? `What it sells: ${sells.join("; ")}.`
      : "What it sells is not recorded in its CRM: judge by the data below and do not assume any industry.",
  ].join(" ")
}
