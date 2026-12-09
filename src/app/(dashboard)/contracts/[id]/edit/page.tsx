import { ContractEditScreen } from "@/components/contracts/contract-wizard"

/**
 * «Müqaviləni dəyiş» — the pencil in the list and «Redaktə et» on the card open the same four steps the contract was
 * made with, with everything it already has (owner 2026-12-09, src/lib/clm/contract-wizard-edit.ts).
 */
export default async function EditContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <ContractEditScreen contractId={id} />
}
