"use client"

/**
 * «Загрузка данных из файла» (ERP card 012): step 1 — the directory, step 2 — the blank and the filled table,
 * step 3 — what the table will do and the loading. Step 3 does not open without a table. Until it is seen how the
 * program finds an element that is already there, every good row makes a new one.
 */
import { useState, type ChangeEvent } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Check, Download, FileUp, Loader2 } from "lucide-react"
import { SettingsPage } from "@/components/erp/settings-page"
import { ErpError, useErpProblem, warehouseRequest } from "@/components/erp/request"
import { Button } from "@/components/ui/button"
import { BLANKS, LOADABLE, LOADABLE_NOW, type Loadable, type ReadRow } from "@/lib/erp/nomenclature"
import { cn } from "@/lib/utils"

type Catalog = Loadable
/** Where the loaded directory is looked at. */
const LIST_OF: Record<Catalog, string> = {
  nomenclature: "/warehouse/nomenclature", nomenclatureGroups: "/warehouse/nomenclature-groups", units: "/warehouse/units", warehouses: "/warehouse/warehouses", bankAccounts: "/accounting/settings/money",
}
interface Plan { rows: ReadRow[]; good: number; newFolders: string[]; newGroups: string[]; created: number | null; ignored: string[] }

export function FileLoad() {
  const t = useTranslations("erpNomenclature.load")
  const words = useTranslations("erpNomenclature")
  const problemText = useErpProblem()
  const [step, setStep] = useState<1 | 2 | 3>(1)
  /** «Fayldan yüklə» of a directory opens this page with itself in the address. */
  const asked = useSearchParams().get("catalog")
  const [catalog, setCatalog] = useState<Catalog>(LOADABLE_NOW.find((one) => one === asked) ?? "nomenclature")
  const [file, setFile] = useState<File | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const [noTable, setNoTable] = useState(false)

  const choose = (next: Catalog) => {
    setCatalog(next)
    setFile(null)
    setPlan(null)
  }
  const send = async (picked: File, apply: boolean) => {
    const form = new FormData()
    form.set("catalog", catalog)
    form.set("file", picked)
    if (apply) form.set("apply", "1")
    setBusy(true)
    setFailed("")
    try {
      setPlan(await warehouseRequest<Plan>("/file-load", { form }))
      setStep(3)
    } catch (error) {
      const columns = error instanceof ErpError ? (error.more.columns as string[] | undefined) : undefined
      setFailed(columns?.length ? t("missingColumns", { columns: columns.join(", ") }) : problemText(error))
      if (!apply) setPlan(null)
    } finally {
      setBusy(false)
    }
  }
  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.files?.[0] ?? null
    event.target.value = ""
    if (!next) return
    setFile(next)
    setNoTable(false)
    void send(next, false)
  }
  const blank = async () => {
    const res = await fetch(`/api/v1/warehouse/file-load?catalog=${catalog}`)
    if (!res.ok) {
      setFailed(problemText(new ErpError(res.status === 403 ? "SETTINGS_RIGHT" : "FAILED", res.status)))
      return
    }
    const url = URL.createObjectURL(await res.blob())
    const link = document.createElement("a")
    link.href = url
    link.download = `${catalog}.xlsx`
    link.click()
    URL.revokeObjectURL(url)
  }
  const openStep = (next: 1 | 2 | 3) => {
    if (next === 3 && !plan) {
      setNoTable(true)
      return
    }
    setStep(next)
  }
  const columns = BLANKS[catalog]
  const bad = plan?.rows.filter((row) => row.problems.length > 0) ?? []

  return (
    <SettingsPage title={t("title")} description={t("subtitle")} back={{ href: "/warehouse/nomenclature", label: words("title") }}>
      <ol className="grid gap-2 sm:grid-cols-3" aria-label={t("steps")}>
        {([1, 2, 3] as const).map((one) => (
          <li key={one}>
            <Button className="h-auto w-full justify-start whitespace-normal py-2 text-left" variant={step === one ? "selected" : "outline"} onClick={() => openStep(one)} data-testid={`load-step-${one}`}>
              <span className="mr-2 inline-flex size-6 shrink-0 items-center justify-center rounded-full border text-xs">{one}</span>
              {t(`step${one}`)}
            </Button>
          </li>
        ))}
      </ol>
      {noTable && <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm" role="status" data-testid="load-no-table">{t("fillTable")}</p>}
      {failed && <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{failed}</p>}

      {step === 1 && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("chooseText")}</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label={t("step1")}>
            {LOADABLE.map((one: Loadable) => {
              const ready = LOADABLE_NOW.includes(one)
              return (
                <Button key={one} role="radio" aria-checked={catalog === one} disabled={!ready} variant={catalog === one ? "selected" : "outline"} className="h-auto flex-col items-start whitespace-normal py-3 text-left" onClick={() => ready && choose(one as Catalog)} data-testid={`load-catalog-${one}`}>
                  <span className="font-semibold">{t(`catalogs.${one}`)}</span>
                  {!ready && <span className="text-xs font-normal text-muted-foreground">{t("later")}</span>}
                </Button>
              )
            })}
          </div>
          <p className="text-xs text-muted-foreground">{t("onlyDirectories")}</p>
          <Button onClick={() => setStep(2)} data-testid="load-next">{t("next")}</Button>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-3 rounded-xl border bg-card p-4">
            <h2 className="font-semibold">{t("blankTitle", { name: t(`catalogs.${catalog}`) })}</h2>
            <p className="text-sm text-muted-foreground">{t("blankText")}</p>
            <Button variant="outline" onClick={() => void blank()} data-testid="load-blank"><Download className="size-4" aria-hidden /> {t("saveBlank")}</Button>
            <details className="rounded-lg border px-3 py-2 text-sm">
              <summary className="cursor-pointer font-medium">{t("columnsTitle", { count: columns.length })}</summary>
              <ul className="mt-2 space-y-1" data-testid="blank-columns">
                {columns.map((column) => (
                  <li key={column.key} className={cn("flex items-start gap-2", !column.read && "text-muted-foreground")}>
                    <Check className={cn("mt-0.5 size-4 shrink-0", column.read ? "text-primary" : "opacity-0")} aria-hidden />
                    <span>
                      <span className={cn(column.required && "font-semibold")}>{column.key}</span>
                      {column.max ? <span className="text-xs text-muted-foreground"> — {t("textUpTo", { max: column.max })}</span> : null}
                      {!column.read && <span className="text-xs"> — {t("notRead")}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </div>
          <div className="space-y-3 rounded-xl border bg-card p-4">
            <h2 className="font-semibold">{t("tableTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("tableText")}</p>
            <label className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center text-sm hover:bg-muted/30", busy && "pointer-events-none opacity-60")}>
              {busy ? <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /> : <FileUp className="size-6 text-muted-foreground" aria-hidden />}
              <span className="font-medium">{file ? file.name : t("pickFile")}</span>
              <span className="text-xs text-muted-foreground">{t("formats")}</span>
              <input type="file" accept=".xlsx,.csv" className="sr-only" onChange={picked} data-testid="load-file" />
            </label>
          </div>
        </div>
      )}

      {step === 3 && plan && (
        <div className="space-y-4">
          {plan.created !== null ? (
            <div className="rounded-xl border border-emerald-600/30 bg-emerald-600/5 p-4" role="status" data-testid="load-done">
              <p className="font-semibold">{t("done", { count: plan.created })}</p>
              {bad.length > 0 && <p className="mt-1 text-sm">{t("doneLeft", { count: bad.length })}</p>}
              <Button className="mt-3" asChild><Link href={LIST_OF[catalog]}>{t("openList")}</Link></Button>
            </div>
          ) : (
            <div className="rounded-xl border bg-card p-4" data-testid="load-plan">
              <p className="font-semibold">{t("willMake", { count: plan.good })}</p>
              <p className="mt-1 text-sm text-muted-foreground">{t("onlyNew")}</p>
              {plan.newFolders.length > 0 && <p className="mt-2 text-sm">{t("newFolders", { names: plan.newFolders.join(", ") })}</p>}
              {plan.newGroups.length > 0 && <p className="mt-1 text-sm">{t("newGroups", { names: plan.newGroups.join(", ") })}</p>}
              {plan.ignored.length > 0 && <p className="mt-1 text-sm text-muted-foreground">{t("ignored", { names: plan.ignored.join(", ") })}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button disabled={busy || plan.good === 0 || !file} onClick={() => file && void send(file, true)} data-testid="load-apply">
                  {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("apply", { count: plan.good })}
                </Button>
                <Button variant="outline" onClick={() => setStep(2)}>{t("otherFile")}</Button>
              </div>
            </div>
          )}
          {bad.length > 0 && (
            <div className="relative overflow-x-auto rounded-xl border bg-card">
              <p className="border-b px-4 py-2.5 font-semibold">{t("badRows", { count: bad.length })}</p>
              <table className="w-full min-w-[28rem] text-sm" data-testid="load-bad-rows">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2">{t("row")}</th>
                    <th className="px-4 py-2">{t("column")}</th>
                    <th className="px-4 py-2">{t("what")}</th>
                  </tr>
                </thead>
                <tbody>
                  {bad.flatMap((row) => row.problems.map((problem, index) => (
                    <tr key={`${row.row}-${index}`} className="border-b last:border-b-0" data-row={row.row}>
                      <td className="px-4 py-2 tabular-nums">{row.row}</td>
                      <td className="px-4 py-2">{problem.column}</td>
                      <td className="px-4 py-2">{t(`problems.${problem.problem}`)}</td>
                    </tr>
                  )))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </SettingsPage>
  )
}
