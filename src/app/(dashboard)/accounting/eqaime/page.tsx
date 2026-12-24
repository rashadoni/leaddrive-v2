"use client"

import { EqaimePage } from "@/components/erp/eqaime-queue"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Наличие e-qaimə» (ERP card 019, rules E-03, E-04): one number after another, and the report of the program as the other look; «Организация:» over both (rule A-04). */
export default function AccountingEqaimePage() {
  return <EqaimePage filter={<LegalEntityFilter />} />
}
