import { AssetMonthPage } from "@/components/erp/asset-month"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Износ за месяц» (ERP card 047h, rules B-643–B-645). */
export default function AccountingAssetMonthPage() {
  return <AssetMonthPage filter={<LegalEntityFilter />} />
}
