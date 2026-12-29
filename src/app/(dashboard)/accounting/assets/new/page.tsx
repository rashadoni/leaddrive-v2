import { AssetNewPage } from "@/components/erp/asset-new"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Поставить на учёт» (ERP card 047h, rules B-641–B-647). */
export default function AccountingAssetNewPage() {
  return <AssetNewPage filter={<LegalEntityFilter />} />
}
