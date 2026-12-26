import { Badge } from "@/components/ui/badge"
import { PRODUCT_LINE_NAME, type ProductLine } from "@/lib/product-line"

/** Whose client the company is, beside its name (src/lib/product-line.ts). */
export function ProductLineBadge({ line }: { line: ProductLine }) {
  return (
    <Badge variant="outline" data-testid="product-line" data-line={line}
      className={`shrink-0 text-xs ${line === "staffdrive" ? "border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200" : "text-muted-foreground"}`}>
      {PRODUCT_LINE_NAME[line]}
    </Badge>
  )
}
