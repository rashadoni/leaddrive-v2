"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Camera } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PackPicture } from "@/components/mtm/planogram/shelf-rack"
import { cm, planogramRequest, refusalKey, type PackProduct } from "@/components/mtm/planogram/planogram-client"
import { PLANOGRAM_LIMITS } from "@/lib/mtm/planogram/shelf"

type Picture = { id: string; widthPx: number; heightPx: number }
type Fields = { name: string; width: string; height: string; depth: string; category: string; brand: string; barcode: string; isKey: boolean }
const EMPTY: Fields = { name: "", width: "", height: "", depth: "", category: "", brand: "", barcode: "", isKey: false }

/** «7,5» → 75 millimetres; anything that is not a size a pack can have → null. */
function millimetres(value: string): number | null {
  const mm = Math.round(Number(value.trim().replace(",", ".")) * 10)
  return Number.isFinite(mm) && mm >= PLANOGRAM_LIMITS.minPackMm && mm <= PLANOGRAM_LIMITS.maxPackMm ? mm : null
}

export function ProductDialog({ product, categories, brands, onClose, onSaved, onDeleted }: {
  product: PackProduct | "new" | null
  categories: string[]
  brands: string[]
  onClose: () => void
  onSaved: (product: PackProduct) => void
  onDeleted: (id: string) => void
}) {
  const t = useTranslations("mtmPlanograms")
  const locale = useLocale()
  const uid = useId()
  const [fields, setFields] = useState<Fields>(EMPTY)
  const [picture, setPicture] = useState<{ imageId: string | null; ratio: number | null }>({ imageId: null, ratio: null })
  const [file, setFile] = useState<File | null>(null)
  const [keepBackground, setKeepBackground] = useState(false)
  const [wrong, setWrong] = useState<Partial<Record<"name" | "width" | "height" | "depth" | "photo" | "form", string>>>({})
  const [busy, setBusy] = useState<"" | "photo" | "save" | "delete">("")
  const input = useRef<HTMLInputElement>(null)
  const existing = product && product !== "new" ? product : null

  useEffect(() => {
    if (!product) return
    setFile(null)
    setKeepBackground(false)
    setWrong({})
    setPicture({ imageId: existing?.imageId ?? null, ratio: existing && existing.imageId ? existing.widthMm / existing.heightMm : null })
    setFields(existing ? { name: existing.name, width: cm(existing.widthMm, locale), height: cm(existing.heightMm, locale), depth: existing.depthMm ? cm(existing.depthMm, locale) : "", category: existing.category ?? "", brand: existing.brand ?? "", barcode: existing.barcode ?? "", isKey: existing.isKey } : EMPTY)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filled once per opening, not while somebody types
  }, [product])

  async function upload(next: File, keep: boolean) {
    setBusy("photo")
    setWrong((now) => ({ ...now, photo: undefined }))
    const form = new FormData()
    form.set("file", next)
    if (keep) form.set("background", "keep")
    const answer = await planogramRequest<Picture>("/images", "POST", form)
    setBusy("")
    if (!answer.ok) return setWrong((now) => ({ ...now, photo: t(refusalKey(answer)) }))
    const ratio = answer.data.widthPx / answer.data.heightPx
    setFile(next)
    setPicture({ imageId: answer.data.id, ratio })
    // One side is known: the other follows the photo.
    setFields((now) => {
      const height = millimetres(now.height), width = millimetres(now.width)
      return height ? { ...now, width: cm(height * ratio, locale) } : width ? { ...now, height: cm(width / ratio, locale) } : now
    })
  }
  function side(which: "width" | "height", value: string) {
    setWrong((now) => ({ ...now, width: undefined, height: undefined }))
    setFields((now) => {
      const next = { ...now, [which]: value }
      const mm = millimetres(value)
      const other = which === "width" ? "height" : "width"
      if (file && picture.ratio && mm) next[other] = cm(which === "width" ? mm / picture.ratio : mm * picture.ratio, locale)
      return next
    })
  }
  async function save() {
    const widthMm = millimetres(fields.width), heightMm = millimetres(fields.height)
    // Not known is an answer; a depth nobody can read is not.
    const depthMm = fields.depth.trim() ? millimetres(fields.depth) : null
    const problems = { ...(fields.name.trim() ? {} : { name: t("productNameRequired") }), ...(widthMm ? {} : { width: t("sizeWrong") }), ...(heightMm ? {} : { height: t("sizeWrong") }), ...(fields.depth.trim() && !depthMm ? { depth: t("sizeWrong") } : {}) }
    setWrong(problems)
    if (Object.keys(problems).length) {
      document.getElementById(`${uid}${Object.keys(problems)[0]}`)?.focus()
      return
    }
    setBusy("save")
    const answer = await planogramRequest<PackProduct>(existing ? `/products/${existing.id}` : "/products", existing ? "PUT" : "POST", {
      name: fields.name.trim(), widthMm, heightMm, depthMm, category: fields.category.trim() || null, brand: fields.brand.trim() || null, isKey: fields.isKey, barcode: fields.barcode.trim() || null, imageId: picture.imageId,
    })
    setBusy("")
    if (!answer.ok) return setWrong(answer.code === "MTM_SHELF_PRODUCT_NAME_TAKEN" ? { name: t(refusalKey(answer)) } : { form: t(refusalKey(answer)) })
    onSaved(answer.data)
    onClose()
  }
  async function remove() {
    if (!existing) return
    setBusy("delete")
    const answer = await planogramRequest(`/products/${existing.id}`, "DELETE")
    setBusy("")
    if (!answer.ok) {
      const holding = Array.isArray(answer.body.planograms) ? answer.body.planograms.join(", ") : ""
      return setWrong({ form: holding ? t("productInUse", { names: holding }) : t(refusalKey(answer)) })
    }
    onDeleted(existing.id)
    onClose()
  }
  const error = (key: keyof typeof wrong) => wrong[key] ? <p role="alert" className="mt-1 text-sm text-red-700 dark:text-red-400">{wrong[key]}</p> : null

  return (
    <Dialog open={Boolean(product)} onOpenChange={(open) => { if (!open) onClose() }} widthClassName="max-w-xl" mobileFullscreen>
      <form onSubmit={(event) => { event.preventDefault(); void save() }}>
        <DialogHeader><DialogTitle>{existing ? t("editProduct") : t("newProduct")}</DialogTitle></DialogHeader>
        <DialogContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex h-32 w-28 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50 p-2">
              {picture.imageId ? <PackPicture imageId={picture.imageId} className="h-full w-full" /> : <Camera className="h-6 w-6 text-muted-foreground" aria-hidden="true" />}
            </span>
            <div className="min-w-0 flex-1 space-y-2">
              <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label={t("photo")} onChange={(event) => { const next = event.target.files?.[0]; event.target.value = ""; if (next) void upload(next, keepBackground) }} />
              <Button type="button" variant="outline" disabled={busy === "photo"} onClick={() => input.current?.click()}><Camera aria-hidden="true" />{busy === "photo" ? t("photoPreparing") : picture.imageId ? t("photoReplace") : t("photoAdd")}</Button>
              {file ? (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 h-4 w-4" checked={keepBackground} onChange={(event) => { setKeepBackground(event.target.checked); void upload(file, event.target.checked) }} />
                  <span>{t("keepBackground")}</span>
                </label>
              ) : <p className="text-sm text-muted-foreground">{t("photoHow")}</p>}
              {error("photo")}
            </div>
          </div>
          <div>
            <Label htmlFor={`${uid}name`}>{t("productName")}</Label>
            <Input id={`${uid}name`} className="mt-1.5" value={fields.name} maxLength={160} placeholder={t("productNamePlaceholder")} aria-invalid={Boolean(wrong.name)} onChange={(event) => { setFields({ ...fields, name: event.target.value }); setWrong((now) => ({ ...now, name: undefined })) }} />
            {error("name")}
          </div>
          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            {(["width", "height", "depth"] as const).map((key) => (
              <div key={key}>
                <Label htmlFor={`${uid}${key}`}>{t(key === "width" ? "packWidth" : key === "height" ? "packHeight" : "packDepth")}</Label>
                <Input id={`${uid}${key}`} className="mt-1.5" inputMode="decimal" value={fields[key]} aria-invalid={Boolean(wrong[key])} onChange={(event) => { if (key !== "depth") return side(key, event.target.value); setFields({ ...fields, depth: event.target.value }); setWrong((now) => ({ ...now, depth: undefined })) }} />
                {error(key)}
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{t("depthWhy")}</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label htmlFor={`${uid}category`}>{t("productGroup")}</Label>
              <Input id={`${uid}category`} className="mt-1.5" value={fields.category} maxLength={60} list={`${uid}groups`} onChange={(event) => setFields({ ...fields, category: event.target.value })} />
              <datalist id={`${uid}groups`}>{categories.map((value) => <option key={value} value={value} />)}</datalist>
            </div>
            <div>
              <Label htmlFor={`${uid}brand`}>{t("brand")}</Label>
              <Input id={`${uid}brand`} className="mt-1.5" value={fields.brand} maxLength={60} list={`${uid}brands`} onChange={(event) => setFields({ ...fields, brand: event.target.value })} />
              <datalist id={`${uid}brands`}>{brands.map((value) => <option key={value} value={value} />)}</datalist>
            </div>
            <div>
              <Label htmlFor={`${uid}barcode`}>{t("barcode")}</Label>
              <Input id={`${uid}barcode`} className="mt-1.5" inputMode="numeric" value={fields.barcode} maxLength={64} onChange={(event) => setFields({ ...fields, barcode: event.target.value })} />
            </div>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={fields.isKey} onChange={(event) => setFields({ ...fields, isKey: event.target.checked })} />
            <span><span className="block font-medium">{t("keyProduct")}</span><span className="block text-muted-foreground">{t("keyProductHint")}</span></span>
          </label>
          {error("form")}
          {existing ? <Button type="button" variant="ghost" disabled={busy !== ""} onClick={() => void remove()}>{t("deleteProduct")}</Button> : null}
        </DialogContent>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button type="submit" disabled={busy !== ""}>{t("save")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
