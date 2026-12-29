import { LandedPage } from "@/components/erp/landed-home"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Таможня и доставка» (ERP card 047k): what waits for its declaration, and what the goods cost with everything. */
export default function AccountingLandedPage() {
  return <LandedPage filter={<LegalEntityFilter />} />
}
