import { ContractWizardScreen } from "@/components/contracts/contract-wizard"

/**
 * «Yeni müqavilə» — the contract wizard; `?deal=<id>` brings the deal's company and money along,
 * `?company=<id>` the company's card (its «Договоры» tab, owner 2026-12-02), `?contact=<id>` a private
 * person's card (the same tab on a contact, «Договор с физлицом по FİN»), `?template=<id>` a template just saved,
 * `?request=<id>` what another module asked a contract for (a tender's winner, an order).
 */
export default async function NewContractPage({
  searchParams,
}: {
  searchParams: Promise<{ deal?: string | string[]; company?: string | string[]; contact?: string | string[]; template?: string | string[]; request?: string | string[] }>
}) {
  const { deal, company, contact, template, request } = await searchParams
  return (
    <ContractWizardScreen
      dealId={typeof deal === "string" && deal ? deal : null}
      companyId={typeof company === "string" && company ? company : null}
      contactId={typeof contact === "string" && contact ? contact : null}
      requestId={typeof request === "string" && request ? request : null}
      templateId={typeof template === "string" && template ? template : null}
    />
  )
}
