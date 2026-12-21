import { TypeSettings } from "@/components/requests/type-settings"

/** What a kind of request asks and who decides it (administrators). */
export default async function RequestTypePage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  return <TypeSettings key={key} typeKey={key} />
}
