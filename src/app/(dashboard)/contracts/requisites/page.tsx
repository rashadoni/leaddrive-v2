"use client"

/**
 * «Bizim rekvizitlər» — our side of every contract, in the contracts menu (owner 2026-12-03, «Давай»): a client with the
 * Contracts module alone fills our name, VÖEN, address, bank, signer, signature and stamp here. The same keys as
 * «Hesab-faktura ayarları» — src/components/contracts/our-requisites-form.tsx.
 */
import { OurRequisitesForm } from "@/components/contracts/our-requisites-form"

export default function OurRequisitesPage() {
  return <OurRequisitesForm mode="page" />
}
