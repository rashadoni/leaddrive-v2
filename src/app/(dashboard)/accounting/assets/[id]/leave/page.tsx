import { AssetLeavePage } from "@/components/erp/asset-leave"

/** «Списать или продать» (ERP card 047h, rules B-648, B-649). */
export default async function AccountingAssetLeavePage({ params }: { params: Promise<{ id: string }> }) {
  return <AssetLeavePage id={(await params).id} />
}
