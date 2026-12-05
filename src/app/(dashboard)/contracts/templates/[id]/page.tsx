"use client"

import { useParams, useSearchParams } from "next/navigation"
import { TemplatePage } from "@/components/contracts/template-page"

/**
 * A contract template: `/contracts/templates/new` makes one, `/contracts/templates/<id>` edits it, and
 * `/contracts/templates/new?starter=<key>` opens a ready-made template under «Изменить» — saving it makes the
 * organization's own wording of that template.
 */
export default function ContractTemplateEditPage() {
  const { id } = useParams<{ id: string }>()
  const starter = useSearchParams().get("starter")
  const blank = id === "new"
  return <TemplatePage templateId={blank ? null : id} starterKey={blank && starter ? starter : null} />
}
