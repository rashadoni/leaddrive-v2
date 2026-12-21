/**
 * What «Помощник настройки» shows for an organization: its steps and what it already has (src/lib/setup-helper.ts).
 * Reads only — every fact comes from where the settings keep it, so a step done on its own settings page is done here.
 */
import { prisma } from "@/lib/prisma"
import { companyMailState } from "@/lib/company-mail/sender"
import { companySigner } from "@/lib/company-signer"
import { orgFieldsHaveModule } from "@/lib/org-module-check"
import type { ModuleId } from "@/lib/modules"
import {
  setupHomeFor, setupStepDone, setupStepsFor, TAX_REGIMES,
  type SetupFacts, type SetupHelperData, type TaxRegime,
} from "@/lib/setup-helper"

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/** Null — nothing to set up: the organization has none of the modules the helper knows. */
export async function loadSetupHelper(orgId: string): Promise<SetupHelperData | null> {
  const organization = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { plan: true, addons: true, features: true, modules: true, settings: true },
  })
  if (!organization) return null
  const has = (module: ModuleId) => orgFieldsHaveModule(organization, module)
  const ids = setupStepsFor(has)
  const home = setupHomeFor(has)
  if (ids.length === 0 || !home) return null

  const invoice = ((organization.settings ?? {}) as { invoice?: Record<string, unknown> }).invoice ?? {}
  const [otherAccounts, whatsapp, mail] = await Promise.all([
    ids.includes("bank") ? prisma.bankAccount.count({ where: { organizationId: orgId, isActive: true } }) : 0,
    ids.includes("channels") ? prisma.channelConfig.count({ where: { organizationId: orgId, channelType: "whatsapp", isActive: true } }) : 0,
    ids.includes("channels") ? companyMailState(orgId) : null,
  ])
  const regime = TAX_REGIMES.includes(invoice.taxRegime as TaxRegime) ? (invoice.taxRegime as TaxRegime) : null
  const facts: SetupFacts = {
    company: { name: text(invoice.companyName), voen: text(invoice.companyVoen), address: text(invoice.companyAddress), director: companySigner(invoice).name ?? "" },
    tax: { regime, rate: typeof invoice.defaultTaxRate === "number" ? invoice.defaultTaxRate : null },
    bank: { bankName: text(invoice.bankName), account: text(invoice.bankAccount), others: otherAccounts },
    channels: {
      whatsapp,
      mail: !mail ? "none" : mail.status === "verified" ? "live" : mail.status === "failed" ? "failed" : "pending",
      mailDomain: mail?.domain ?? null,
    },
  }
  return { home, steps: ids.map((id) => ({ id, done: setupStepDone(id, facts) })), facts }
}
