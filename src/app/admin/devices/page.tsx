import { redirect } from "next/navigation"
import { PlatformDevices } from "@/components/platform-admin/devices"
import { readDevicesPage } from "@/lib/platform-admin/overview"
import { platformPageSession } from "@/lib/superadmin-guard"

export const dynamic = "force-dynamic"

export default async function PlatformDevicesPage() {
  const session = await platformPageSession()
  if (!session) redirect("/dashboard")
  return <PlatformDevices page={await readDevicesPage(session.userId)} here={session.passkeyId} />
}
