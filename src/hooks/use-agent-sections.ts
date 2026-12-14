"use client"

import { useSession } from "next-auth/react"
import { useMtmFeature } from "@/hooks/use-mtm-org-settings"
import { orgFromSession } from "@/lib/nav-items"

/**
 * Which of the sections chosen agent by agent this organization has at all:
 * «Planoqram» is on in MTM settings, orders came with «Sifarişlər». A switch
 * for a section the company does not have is not shown.
 */
export function useAgentSections(): { planograms: boolean; orders: boolean } {
  const { data } = useSession()
  const planograms = useMtmFeature(data?.user, "planogramsEnabled")
  return { planograms: planograms.ready && planograms.enabled, orders: orgFromSession(data?.user).modules?.pharmacy_phone_orders === true }
}
