"use client"

import { useParams, useSearchParams } from "next/navigation"
import { TemplatePage } from "@/components/contracts/template-page"

/**
 * A contract template: `/contracts/templates/new` makes one, `/contracts/templates/<id>` edits it, and
 * `/contracts/templates/new?starter=<key>` opens a ready-made template under «Изменить» — saving it makes the
 * organization's own wording of that template. `?created=1` — saved a moment ago: the page says what comes next.
 */
export default function ContractTemplateEditPage() {
  const { id } = useParams<{ id: string }>()
  const params = useSearchParams()
  const starter = params.get("starter")
  const blank = id === "new"
  return <TemplatePage templateId={blank ? null : id} starterKey={blank && starter ? starter : null} justCreated={!blank && params.get("created") === "1"} />
}
