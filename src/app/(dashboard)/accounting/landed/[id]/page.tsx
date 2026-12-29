import { LandedPaperPage } from "@/components/erp/landed-form"

/** One declaration, or one carrier's bill (ERP card 047k). */
export default async function AccountingLandedPaperPage({ params }: { params: Promise<{ id: string }> }) {
  return <LandedPaperPage id={(await params).id} />
}
