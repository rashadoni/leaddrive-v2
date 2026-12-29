import { AccountablePersonPage } from "@/components/erp/accountable-person"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** One employee: what he was given, spent and brought back (ERP card 047i). */
export default async function AccountingAccountablePersonPage({ params }: { params: Promise<{ id: string }> }) {
  return <AccountablePersonPage id={(await params).id} filter={<LegalEntityFilter />} />
}
