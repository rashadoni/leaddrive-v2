import type { Metadata } from "next"
import { headers } from "next/headers"
import { notFound, redirect } from "next/navigation"
import { PlatformSetup } from "@/components/platform-admin/setup"
import { PlatformSignIn } from "@/components/platform-admin/sign-in"
import { deviceLabel } from "@/lib/platform-admin/device-label"
import { firstSignInOpen } from "@/lib/platform-admin/devices"
import { isPlatformRequest } from "@/lib/platform-admin/route"
import { platformPageSession } from "@/lib/superadmin-guard"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Вход в управление LeadDrive", robots: { index: false, follow: false } }

/** Lives on the administration's own address; nowhere else does this page exist. */
export default async function PlatformSignInPage({ searchParams }: { searchParams: Promise<{ closed?: string }> }) {
  const requestHeaders = await headers()
  if (!isPlatformRequest(requestHeaders)) notFound()
  if (await platformPageSession()) redirect("/admin")
  if (await firstSignInOpen()) {
    return <PlatformSetup byPassword={{ forgotUrl: `${new URL(process.env.NEXTAUTH_URL || "https://app.leaddrivecrm.org").origin}/forgot-password` }} />
  }
  return <PlatformSignIn closedByItself={(await searchParams).closed === "1"} thisDevice={deviceLabel(requestHeaders.get("user-agent"))} />
}
