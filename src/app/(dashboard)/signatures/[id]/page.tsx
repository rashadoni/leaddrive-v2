import { SignDocumentPage } from "@/components/signatures/document-page"

/** One document: preparing it, following who has signed, the finished file. */
export default async function SignaturePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <SignDocumentPage id={id} />
}
