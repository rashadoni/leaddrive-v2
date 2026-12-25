import { OperationPage } from "@/components/erp/operation-page"

/** «Сторно документа» (ERP card 027, rules D-4.4, D-4.5): `?document=<id>` names the document at once. */
export default function NewReversalPage() {
  return <OperationPage type="reversal" />
}
