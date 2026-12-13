import { RequestPage } from "@/components/requests/request-page"

export default async function OneRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <RequestPage id={id} />
}
