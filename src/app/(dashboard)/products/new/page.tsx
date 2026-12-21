"use client"

import { useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { HelpButton } from "@/components/help/help-button"
import { ProductForm } from "@/components/products/product-form"
import { checkPermission, type Role } from "@/lib/permissions"

/** A new product is a page, not a window: the form and the line as a quote will show it stand side by side. */
export default function NewProductPage() {
  const router = useRouter()
  const t = useTranslations("products")
  const to = useTranslations("productOffer")
  const tc = useTranslations("common")
  const { data: session } = useSession()
  const canChange = checkPermission(((session?.user as { role?: string } | undefined)?.role || "viewer") as Role, "pricing", "write")
  return (
    <div className="space-y-6 pb-16">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={tc("back")} onClick={() => router.push("/products")}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">{t("newProduct")} <HelpButton slug="products" variant="label" /></h1>
          <p className="text-sm text-muted-foreground">{to("formSubtitle")}</p>
        </div>
      </div>
      {canChange
        ? <ProductForm onSaved={(product) => router.push(`/products/${product.id}`)} onCancel={() => router.push("/products")} />
        : <p className="rounded-xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">{to("adminOnly")}</p>}
    </div>
  )
}
