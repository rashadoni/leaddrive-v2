import { MonthlyFormPage } from "@/components/invoices/monthly/monthly-form"

export default async function EditMonthlyInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <MonthlyFormPage key={id} ruleId={id} />
}
