import { AssetPage } from "@/components/erp/asset-card"

/** One thing, by its own id or by the paper that took it off the books (ERP card 047h). */
export default async function AccountingAssetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <AssetPage key={id} id={id} />
}
