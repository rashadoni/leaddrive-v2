import { AssetsPage } from "@/components/erp/assets-home"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Оборудование»: what the company works with and how it wears out (ERP card 047h, rules B-641–B-650). */
export default function AccountingAssetsPage() {
  return <AssetsPage filter={<LegalEntityFilter />} />
}
