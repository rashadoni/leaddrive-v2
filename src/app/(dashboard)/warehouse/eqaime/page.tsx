"use client"

import { EqaimeList } from "@/components/erp/eqaime-list"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Qaimə ilə mal qəbulu» (ERP card 024a, rules E-12, E-12v): the incoming e-qaimə that wait for their goods; «Организация:» over them (rule A-04). */
export default function IncomingEqaimePage() {
  return <EqaimeList filter={<LegalEntityFilter />} />
}
