"use client"

import { EqaimeReportPage } from "@/components/erp/eqaime-report"
import { LegalEntityFilter } from "@/components/erp/legal-entity-filter"

/** «Наличие e-qaimə» of «Бухгалтерия» (ERP card 019, rules E-03, E-04), with «Организация:» in its head (rule A-04). */
export default function EqaimePage() {
  return <EqaimeReportPage filter={<LegalEntityFilter />} />
}
