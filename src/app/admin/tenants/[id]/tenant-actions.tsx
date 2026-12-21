"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { formatDate } from "@/lib/format-date"
import type { TenantWorkHistory } from "@/lib/tenant-provisioning"
import { Loader2, Power, PowerOff, Trash2, Download, CalendarX, Undo2, Eraser } from "lucide-react"

const HISTORY_LINES = ["workdays", "marks", "requests", "corrections", "locations"] as const

export function TenantActions({
  tenantId,
  isActive,
  tenantName,
  tenantSlug,
  deletionScheduledAt,
}: {
  tenantId: string
  isActive: boolean
  tenantName: string
  tenantSlug: string
  deletionScheduledAt: string | null
}) {
  const router = useRouter()
  const t = useTranslations("admin.tenantActions")
  const locale = useLocale()
  const [showDeactivate, setShowDeactivate] = useState(false)
  const [showScheduleDelete, setShowScheduleDelete] = useState(false)
  const [showForceDelete, setShowForceDelete] = useState(false)
  const [showClearDemo, setShowClearDemo] = useState(false)
  const [slugConfirm, setSlugConfirm] = useState("")
  const [clearConfirm, setClearConfirm] = useState("")
  const [clearResult, setClearResult] = useState("")
  const [loading, setLoading] = useState("")
  const [error, setError] = useState("")
  // null — not counted yet; "failed" — could not be counted, and then nothing is deleted blindly.
  const [workHistory, setWorkHistory] = useState<TenantWorkHistory | "failed" | null>(null)
  const [eraseHistory, setEraseHistory] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)

  /** The server's refusal in the reader's words; its own text is English and for the log. */
  function refusalText(code: unknown) {
    const known = ["SLUG_MISMATCH", "WORKFORCE_RETENTION_BLOCKED", "WORK_HISTORY_HELD"] as const
    return t(`errors.${known.find((item) => item === code) ?? "failed"}`)
  }

  async function countWorkHistory() {
    setWorkHistory(null)
    try {
      const res = await fetch(`/api/v1/admin/tenants/${tenantId}/deletion`)
      const body = await res.json()
      setWorkHistory(res.ok && body?.data?.workHistory ? body.data.workHistory : "failed")
    } catch {
      setWorkHistory("failed")
    }
  }

  function openForceDelete() {
    setShowForceDelete(true)
    setSlugConfirm("")
    setEraseHistory(false)
    setError("")
    void countWorkHistory()
  }

  const hasHistory = workHistory !== null && workHistory !== "failed" && workHistory.any
  const mayDelete = slugConfirm === tenantSlug && workHistory !== null && workHistory !== "failed" && (!hasHistory || eraseHistory)

  const isPendingDeletion = !!deletionScheduledAt

  async function handleDeactivateToggle() {
    setLoading("deactivate")
    try {
      if (isActive) {
        await fetch(`/api/v1/admin/tenants/${tenantId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: false }),
        })
      } else {
        await fetch(`/api/v1/admin/tenants/${tenantId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isActive: true }),
        })
      }
      router.refresh()
    } catch (err) {
      console.error("Toggle failed:", err)
    } finally {
      setLoading("")
      setShowDeactivate(false)
    }
  }

  async function handleScheduleDelete() {
    setLoading("schedule")
    setError("")
    try {
      const res = await fetch(`/api/v1/admin/tenants/${tenantId}`, { method: "DELETE" })
      if (!res.ok) {
        setError(t("errors.schedule"))
        return
      }
      setShowScheduleDelete(false)
      router.refresh()
    } catch {
      setError(t("errors.schedule"))
    } finally {
      setLoading("")
    }
  }

  async function handleCancelDeletion() {
    setLoading("cancel")
    try {
      await fetch(`/api/v1/admin/tenants/${tenantId}/cancel-deletion`, { method: "POST" })
      router.refresh()
    } catch (err) {
      console.error("Cancel failed:", err)
    } finally {
      setLoading("")
    }
  }

  async function handleForceDelete() {
    if (!mayDelete) return
    setLoading("force")
    setError("")
    try {
      const query = new URLSearchParams({ force: "true", confirm: slugConfirm })
      if (hasHistory) query.set("eraseWorkHistory", "true")
      const res = await fetch(`/api/v1/admin/tenants/${tenantId}?${query}`, { method: "DELETE" })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        // Worked time appeared after the window counted it: show it, and ask for the tick.
        if (data?.code === "WORKFORCE_RETENTION_BLOCKED") void countWorkHistory()
        setError(refusalText(data?.code))
        return
      }
      router.push("/admin/tenants")
    } catch {
      setError(t("errors.failed"))
    } finally {
      setLoading("")
    }
  }

  async function handleClearDemo() {
    if (clearConfirm !== tenantSlug) return
    setLoading("clear")
    setError("")
    setClearResult("")
    try {
      const res = await fetch(`/api/v1/admin/tenants/${tenantId}/clear-demo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: clearConfirm }),
      })
      if (!res.ok) {
        setError(t("errors.clear"))
        return
      }
      setClearResult(t("clear.done"))
      router.refresh()
    } catch {
      setError(t("errors.clear"))
    } finally {
      setLoading("")
    }
  }

  async function handleExport() {
    setLoading("export")
    setDownloadFailed(false)
    try {
      const res = await fetch(`/api/v1/admin/tenants/${tenantId}/export`)
      if (!res.ok) throw new Error("Export failed")
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = `leaddrive-export-${tenantSlug}.json`
      a.click()
      URL.revokeObjectURL(url)
    } catch {
      setDownloadFailed(true)
    } finally {
      setLoading("")
    }
  }

  return (
    <>
      {/* Deletion scheduled banner */}
      {isPendingDeletion && (
        <div className="flex flex-wrap items-center gap-2 rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2">
          <CalendarX className="w-4 h-4 text-amber-600" />
          <span className="text-sm text-amber-800 dark:text-amber-200">
            {t("marked", { date: formatDate(deletionScheduledAt, locale, { day: "numeric", month: "long", year: "numeric" }) })}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="ml-2 h-7 text-xs"
            onClick={handleCancelDeletion}
            disabled={loading === "cancel"}
          >
            {loading === "cancel" ? <Loader2 className="w-3 h-3 animate-spin" /> : <Undo2 className="w-3 h-3 mr-1" />}
            {t("keep")}
          </Button>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={handleExport}
          disabled={!!loading}
        >
          {loading === "export" ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Download className="w-4 h-4 mr-1" />}
          {t("download")}
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="text-amber-600 border-amber-300 hover:bg-amber-50"
          onClick={() => { setShowClearDemo(true); setClearConfirm(""); setError(""); setClearResult("") }}
          disabled={!!loading}
        >
          <Eraser className="w-4 h-4 mr-1" />
          {t("clear.button")}
        </Button>

        {!isPendingDeletion && (
          <Button
            variant={isActive ? "destructive" : "default"}
            size="sm"
            onClick={() => setShowDeactivate(true)}
            disabled={!!loading}
          >
            {isActive ? <PowerOff className="w-4 h-4 mr-1" /> : <Power className="w-4 h-4 mr-1" />}
            {isActive ? t("off.button") : t("on.button")}
          </Button>
        )}

        {!isPendingDeletion && (
          <Button
            variant="outline"
            size="sm"
            className="text-amber-600 border-amber-300 hover:bg-amber-50"
            onClick={() => { setShowScheduleDelete(true); setError("") }}
            disabled={!!loading}
          >
            <CalendarX className="w-4 h-4 mr-1" />
            {t("mark.button")}
          </Button>
        )}

        <Button
          variant="destructive"
          size="sm"
          onClick={openForceDelete}
          disabled={!!loading}
        >
          <Trash2 className="w-4 h-4 mr-1" />
          {t("erase.button")}
        </Button>
      </div>

      {downloadFailed && <p role="alert" className="text-sm text-destructive">{t("errors.download")}</p>}

      {/* Deactivate dialog */}
      <Dialog open={showDeactivate} onOpenChange={setShowDeactivate}>
        <DialogHeader>
          <DialogTitle>{isActive ? t("off.title", { name: tenantName }) : t("on.title", { name: tenantName })}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <p className="text-sm text-muted-foreground">
            {isActive ? t("off.text") : t("on.text")}
          </p>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowDeactivate(false)}>{t("cancel")}</Button>
          <Button variant={isActive ? "destructive" : "default"} onClick={handleDeactivateToggle} disabled={!!loading}>
            {loading === "deactivate" && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
            {isActive ? t("off.button") : t("on.button")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Schedule delete dialog */}
      <Dialog open={showScheduleDelete} onOpenChange={setShowScheduleDelete}>
        <DialogHeader>
          <DialogTitle>{t("mark.title", { name: tenantName })}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <p className="text-sm text-muted-foreground">
            {t("mark.text")}
          </p>
          {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowScheduleDelete(false)}>{t("cancel")}</Button>
          <Button variant="destructive" onClick={handleScheduleDelete} disabled={!!loading}>
            {loading === "schedule" && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
            {t("mark.confirm")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Force delete dialog */}
      <Dialog open={showForceDelete} onOpenChange={setShowForceDelete}>
        <DialogHeader>
          <DialogTitle className="text-destructive">{t("erase.title", { name: tenantName })}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("erase.text")}</p>
            <p className="text-sm text-muted-foreground">{t("erase.copy")}</p>
            {workHistory === null && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> {t("erase.counting")}
              </p>
            )}
            {workHistory === "failed" && (
              <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                {t("erase.countFailed")}
                <Button variant="outline" size="sm" onClick={() => void countWorkHistory()}>{t("erase.countAgain")}</Button>
              </div>
            )}
            {workHistory !== null && workHistory !== "failed" && workHistory.any && (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100">
                <p className="font-semibold">{t("erase.historyTitle")}</p>
                <ul className="mt-1 list-disc pl-5">
                  {HISTORY_LINES.filter((line) => workHistory[line] > 0).map((line) => (
                    <li key={line}>{t(`erase.history.${line}`, { count: workHistory[line] })}</li>
                  ))}
                </ul>
                <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 font-medium">
                  <Checkbox checked={eraseHistory} onCheckedChange={(checked) => { setEraseHistory(checked); setError("") }} />
                  {t("erase.historyTick")}
                </label>
              </div>
            )}
            <div className="space-y-1.5">
              <p className="text-sm font-medium">
                {t.rich("typeToConfirm", {
                  slug: tenantSlug,
                  code: (chunks) => <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">{chunks}</code>,
                })}
              </p>
              <Input
                value={slugConfirm}
                onChange={(e) => { setSlugConfirm(e.target.value); setError("") }}
                placeholder={tenantSlug}
                className="font-mono"
              />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">{error}</p>
            )}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowForceDelete(false)}>{t("cancel")}</Button>
          <Button
            variant="destructive"
            onClick={handleForceDelete}
            disabled={!mayDelete || !!loading}
          >
            {loading === "force" && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
            {t("erase.confirm")}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Clear demo data dialog */}
      <Dialog open={showClearDemo} onOpenChange={setShowClearDemo}>
        <DialogHeader>
          <DialogTitle className="text-amber-600">{t("clear.title", { name: tenantName })}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t("clear.text")}</p>
            <p className="text-sm text-muted-foreground">{t("clear.kept")}</p>
            <p className="text-sm text-muted-foreground">{t("erase.copy")}</p>
            <div className="space-y-1.5">
              <p className="text-sm font-medium">
                {t.rich("typeToConfirm", {
                  slug: tenantSlug,
                  code: (chunks) => <code className="bg-muted px-1.5 py-0.5 rounded text-xs font-mono">{chunks}</code>,
                })}
              </p>
              <Input
                value={clearConfirm}
                onChange={(e) => { setClearConfirm(e.target.value); setError("") }}
                placeholder={tenantSlug}
                className="font-mono"
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            {clearResult && <p className="text-sm text-emerald-600">{clearResult}</p>}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowClearDemo(false)}>
            {clearResult ? t("close") : t("cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={handleClearDemo}
            disabled={clearConfirm !== tenantSlug || !!loading}
          >
            {loading === "clear" && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}
            {t("clear.confirm")}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  )
}
