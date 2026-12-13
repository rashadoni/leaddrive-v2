import { BatchPage } from "@/components/signatures/batch-page"

/** One file sent to many people, each with their own copy: who has signed. */
export default async function SignatureBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <BatchPage id={id} />
}
