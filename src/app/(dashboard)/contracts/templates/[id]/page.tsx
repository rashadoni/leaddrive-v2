"use client"

import { useParams } from "next/navigation"
import { TemplatePage } from "@/components/contracts/template-page"

/** A contract template: `/contracts/templates/new` makes one, `/contracts/templates/<id>` edits it. */
export default function ContractTemplateEditPage() {
  const { id } = useParams<{ id: string }>()
  return <TemplatePage templateId={id === "new" ? null : id} />
}
