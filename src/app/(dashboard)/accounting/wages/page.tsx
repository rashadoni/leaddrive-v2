import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"
import { WagesPage } from "@/components/erp/wages"

/** «Зарплата»: the months of pay «Кадры» have written into the books (ERP card 047d, rules D-11.1–D-11.9). */
export default function AccountingWagesPage() {
  return <WagesPage filter={<LegalEntityFilter />} />
}
