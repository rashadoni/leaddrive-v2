/** Finding a material by what a person types: in its name or in the phrase «when to send it». Pure. */
import { foldForSearch } from "@/lib/products/picker-groups"
import type { MaterialKind } from "@/lib/inbox/materials/limits"

export const MATERIAL_KIND_FILTERS = ["all", "image", "document", "video", "link"] as const satisfies readonly ("all" | MaterialKind)[]
export type MaterialKindFilter = (typeof MATERIAL_KIND_FILTERS)[number]

/** «menzil plani» finds «Mənzilin planı»: every typed word, in any order, without the letters' marks. */
export function findMaterials<T extends { name: string; whenToSend: string; kind: string }>(materials: readonly T[], { query, kind = "all" }: { query: string; kind?: MaterialKindFilter }): T[] {
  const words = foldForSearch(query.trim()).split(/\s+/u).filter(Boolean)
  return materials.filter((material) => {
    if (kind !== "all" && material.kind !== kind) return false
    const text = foldForSearch(`${material.name} ${material.whenToSend}`)
    return words.every((word) => text.includes(word))
  })
}
