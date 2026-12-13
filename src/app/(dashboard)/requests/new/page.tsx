import { RequestForm } from "@/components/requests/request-form"

export default async function NewRequestPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const { type } = await searchParams
  return <RequestForm initialType={type} />
}
