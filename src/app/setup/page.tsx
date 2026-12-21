import type { Metadata } from "next"
import { headers } from "next/headers"
import { notFound } from "next/navigation"
import { PlatformSetup } from "@/components/platform-admin/setup"
import { isPlatformRequest } from "@/lib/platform-admin/route"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Вход отпечатком — управление LeadDrive", robots: { index: false, follow: false } }

export default async function PlatformSetupPage() {
  if (!isPlatformRequest(await headers())) notFound()
  return <PlatformSetup />
}
