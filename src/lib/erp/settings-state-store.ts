import { prisma } from "@/lib/prisma"
import { countOpenAccounts } from "@/lib/erp/bank-accounts-store"
import { organizationNow } from "@/lib/erp/organization-clock"
import { readPaymentTerms } from "@/lib/erp/payment-terms-store"
import type { SettingsState } from "@/lib/erp/settings-menu"

/**
 * How each setting of the books stands now: «Настройки» says it on the tile, so nobody opens a form to look. Of a company with several organizations it is told of one — the
 * chosen or the first. Nothing here is a rule: the forms and the posting read their own.
 */
export async function readSettingsState(orgId: string, legalEntityId?: string): Promise<SettingsState> {
  const today = (await organizationNow(orgId)).slice(0, 10), day = new Date(`${today}T00:00:00Z`)
  const entities: { id: string; name: string; voen: string; openingOn: Date | null; state: string }[] = await prisma.erpLegalEntity.findMany({
    where: { organizationId: orgId }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, voen: true, openingOn: true, state: true },
  })
  const one = entities.find((entity) => entity.id === legalEntityId) ?? entities[0], id = one?.id ?? ""
  const of = { organizationId: orgId, legalEntityId: id }
  const [policy, vat, profit, accounts, rules, banks, terms, parameters, posting, people, ban, opened, goods, parties] = await Promise.all([
    prisma.erpAccountingPolicy.findFirst({ where: { ...of, validFrom: { lte: day } }, orderBy: { validFrom: "desc" }, select: { vatWholesale: true } }) as Promise<{ vatWholesale: boolean } | null>,
    prisma.erpTaxSetting.findFirst({ where: { ...of, page: "vat", validFrom: { lte: day } }, orderBy: { validFrom: "desc" }, select: { vatExempt: true } }) as Promise<{ vatExempt: boolean | null } | null>,
    prisma.erpProfitSetting.findFirst({ where: of, select: { from: true, rates: true } }) as Promise<{ from: Date; rates: unknown } | null>,
    prisma.erpAccount.count({ where: { organizationId: orgId } }) as Promise<number>,
    prisma.erpAccountRule.count({ where: { organizationId: orgId, supplied: false, legalEntityId: { in: ["", id] } } }) as Promise<number>,
    countOpenAccounts(orgId, id),
    readPaymentTerms(orgId),
    prisma.erpAccountingParameters.findFirst({ where: { organizationId: orgId }, select: { vatCalculation: true } }) as Promise<{ vatCalculation: string } | null>,
    prisma.erpPostingSettings.findFirst({ where: { organizationId: orgId }, select: { costFrom: true, allowNegativeStock: true } }) as Promise<{ costFrom: Date | null; allowNegativeStock: boolean } | null>,
    prisma.user.count({ where: { organizationId: orgId, isActive: true, erpProfile: { not: null } } }) as Promise<number>,
    prisma.erpChangeBan.findFirst({ where: { organizationId: orgId, legalEntityId: { in: ["", id] }, scope: { in: ["all", "others"] } }, orderBy: { until: "desc" }, select: { until: true } }) as Promise<{ until: Date } | null>,
    prisma.erpDocument.count({ where: { ...of, kind: { in: ["opening", "opening_balance"] }, state: "posted" } }) as Promise<number>,
    prisma.product.count({ where: { organizationId: orgId, erpKind: { not: null } }, take: 1 }) as Promise<number>,
    prisma.erpContract.count({ where: of, take: 1 }) as Promise<number>,
  ])
  const text = (value: Date | null | undefined) => value?.toISOString().slice(0, 10) ?? null
  const rates = profit?.rates && typeof profit.rates === "object" ? (profit.rates as Record<string, unknown>) : {}
  const known = Object.keys(rates).filter((year) => year <= today.slice(0, 4)).sort().at(-1)
  return {
    today,
    organizations: { count: entities.length, name: one?.name ?? "", withoutVoen: entities.filter((entity) => !entity.voen).length },
    policy: { vatSplit: policy?.vatWholesale === true }, taxes: { vatPayer: vat?.vatExempt !== true, profitRate: known ? String(Number(rates[known])) : null },
    chart: { accounts }, accountRules: { own: rules }, money: { banks, ...terms }, parameters: { vatOnTop: (parameters?.vatCalculation ?? "on_top") === "on_top" },
    posting: { costFrom: text(posting?.costFrom), negative: posting?.allowNegativeStock ?? false }, access: { people }, ban: { until: text(ban?.until) },
    opening: { on: text(one?.openingOn), entered: opened > 0, live: one?.state === "live" }, directories: goods > 0 && parties > 0,
  }
}
