import { OperationPage } from "@/components/erp/operation-page"

/** «Операция» (ERP card 027, rule D-4.2): entries on any accounts, written by hand. */
export default function NewOperationPage() {
  return <OperationPage type="manual" />
}
