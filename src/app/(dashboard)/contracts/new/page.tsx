import { ContractWizardScreen } from "@/components/contracts/contract-wizard"

/**
 * «Yeni müqavilə» — the contract wizard; `?deal=<id>` brings the deal's company and money along,
 * `?company=<id>` the company's card (its «Договоры» tab, owner 2026-12-02).
 */
export default async function NewContractPage({ searchParams }: { searchParams: Promise<{ deal?: string | string[]; company?: string | string[] }> }) {
  const { deal, company } = await searchParams
  return (
    <ContractWizardScreen
      dealId={typeof deal === "string" && deal ? deal : null}
      companyId={typeof company === "string" && company ? company : null}
    />
  )
}
