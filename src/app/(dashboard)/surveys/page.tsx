"use client"

import { useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Select } from "@/components/ui/select"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogHeader, DialogTitle, DialogContent, DialogFooter } from "@/components/ui/dialog"
import { Plus, Copy, Link as LinkIcon, TrendingUp, Users, Star, Mail } from "lucide-react"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { HelpButton } from "@/components/help/help-button"
import { PageHeader } from "@/components/page-header"
import { SurveySendDialog } from "@/components/surveys/send-dialog"
import { checkPermission, type Role } from "@/lib/permissions"
import { scoreRange } from "@/lib/surveys/survey-texts"

interface Survey {
  id: string
  name: string
  description: string | null
  type: string
  status: string
  publicSlug: string
  channels: string[]
  totalResponses: number
  createdAt: string
  stats?: {
    total: number
    promoters: number
    detractors: number
    nps: number | null
    avgScore: number | null
  }
}

const STATUS_LABEL_KEYS: Record<string, string> = {
  draft: "statusDraft",
  active: "statusActive",
  paused: "statusPaused",
  archived: "statusClosed",
}

const TYPE_LABEL_KEYS: Record<string, string> = {
  nps: "typeNps",
  csat: "typeCsat",
  ces: "typeCes",
  custom: "typeCustom",
}

export default function SurveysPage() {
  const t = useTranslations("surveys")
  const locale = useLocale()
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const headers: Record<string, string> = orgId ? { "x-organization-id": String(orgId) } : {}

  const [surveys, setSurveys] = useState<Survey[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")

  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [type, setType] = useState<"nps" | "csat" | "ces" | "custom">("nps")
  const [triggerTicketResolve, setTriggerTicketResolve] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formFailed, setFormFailed] = useState(false)

  const [sendTo, setSendTo] = useState<Survey | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState("")
  const role = session?.user?.role as Role | undefined
  // The page does not draw a button the server would refuse.
  const canWrite = Boolean(role && checkPermission(role, "campaigns", "write"))
  const canDelete = Boolean(role && checkPermission(role, "campaigns", "delete"))

  const load = async () => {
    try {
      const res = await fetch("/api/v1/surveys", { headers })
      const json = await res.json()
      if (json.success) setSurveys(json.data.surveys)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId])

  const create = async () => {
    if (!name.trim()) return
    setSaving(true)
    try {
      const res = await fetch("/api/v1/surveys", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          name,
          description,
          type,
          channels: ["email"],
          triggers: triggerTicketResolve ? { afterTicketResolve: true } : {},
        }),
      })
      const json = await res.json().catch(() => null)
      setFormFailed(!json?.success)
      if (json?.success) {
        setShowForm(false)
        setName("")
        setDescription("")
        setType("nps")
        setTriggerTicketResolve(false)
        load()
      }
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!deleteId) return
    const res = await fetch(`/api/v1/surveys/${deleteId}`, { method: "DELETE", headers })
    if (!res.ok) throw new Error(t("saveFailed"))
    load()
  }

  const toggleStatus = async (s: Survey) => {
    const next = s.status === "active" ? "paused" : "active"
    const res = await fetch(`/api/v1/surveys/${s.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ status: next }),
    }).catch(() => null)
    setFailed(res?.ok ? "" : t("saveFailed"))
    load()
  }

  const publicUrl = (slug: string) =>
    typeof window !== "undefined" ? `${window.location.origin}/s/${slug}` : `/s/${slug}`

  const copyLink = (slug: string) => {
    navigator.clipboard.writeText(publicUrl(slug))
    setCopied(slug)
    setTimeout(() => setCopied((now) => (now === slug ? null : now)), 2000)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <>
            <Star className="h-6 w-6 text-amber-500" /> {t("pageTitle")}
            <HelpButton slug="surveys" variant="label" />
          </>
        }
        description={<p className="text-sm text-muted-foreground">{t("pageSubtitle")}</p>}
        actions={canWrite ? (
          <Button onClick={() => setShowForm(true)} className="gap-1.5">
            <Plus className="h-4 w-4" /> {t("newSurvey")}
          </Button>
        ) : undefined}
      />
      {failed && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{failed}</p>}

      {loading ? (
        <div className="animate-pulse space-y-3">
          {[1, 2, 3].map(i => <div key={i} className="h-24 bg-muted rounded-lg" />)}
        </div>
      ) : surveys.length === 0 ? (
        <div className="rounded-lg border-2 border-dashed bg-muted/20 py-16 text-center">
          <Star className="h-8 w-8 mx-auto mb-3 text-muted-foreground" />
          <p className="text-muted-foreground font-medium">{t("noSurveysTitle")}</p>
          <p className="text-sm text-muted-foreground mt-1">{t("noSurveysHint")}</p>
          {canWrite && (
            <Button className="mt-4 gap-1.5" onClick={() => setShowForm(true)}>
              <Plus className="h-4 w-4" /> {t("newSurvey")}
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {surveys.map(s => {
            const nps = s.stats?.nps
            const npsColor =
              nps == null ? "text-muted-foreground" : nps >= 50 ? "text-green-600" : nps >= 0 ? "text-amber-600" : "text-red-600"
            return (
              <div key={s.id} className="rounded-lg border border-border bg-card p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <a href={`/surveys/${s.id}`} className="min-w-0 flex-1 hover:opacity-80">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold truncate">{s.name}</h3>
                      <Badge variant={s.status === "active" ? "default" : "secondary"} className="uppercase text-[10px]">
                        {STATUS_LABEL_KEYS[s.status] ? t(STATUS_LABEL_KEYS[s.status]) : s.status}
                      </Badge>
                      <Badge variant="outline" className="uppercase text-[10px]">{TYPE_LABEL_KEYS[s.type] ? t(TYPE_LABEL_KEYS[s.type]) : s.type}</Badge>
                    </div>
                    {s.description && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{s.description}</p>}
                  </a>
                </div>

                <div className="grid grid-cols-3 gap-3 py-2 border-y">
                  <Stat icon={Users} label={t("responses")} value={s.stats?.total ?? 0} />
                  {s.type === "nps" ? (
                    <>
                      <Stat icon={TrendingUp} label={t("promoters")} value={s.stats?.promoters ?? 0} valueClass="text-green-600" />
                      <div>
                        <p className="text-[10px] uppercase text-muted-foreground tracking-wide">{t("nps")}</p>
                        <p className={`text-lg font-bold ${npsColor}`}>{nps == null ? "—" : nps}</p>
                      </div>
                    </>
                  ) : (
                    <div className="col-span-2">
                      <p className="text-[10px] uppercase text-muted-foreground tracking-wide">{t("avgScore")}</p>
                      <p className="text-lg font-bold">
                        {s.stats?.avgScore == null ? "—" : t("scoreOf", { score: s.stats.avgScore.toLocaleString(locale === "az" ? "ru" : locale), max: scoreRange(s.type).max })}
                      </p>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => copyLink(s.publicSlug)} className="gap-1.5">
                    <Copy className="h-3.5 w-3.5" /> {copied === s.publicSlug ? t("copiedLink") : t("copyLink")}
                  </Button>
                  <Button variant="outline" size="sm" asChild>
                    <a href={publicUrl(s.publicSlug)} target="_blank" rel="noreferrer" className="gap-1.5 inline-flex items-center">
                      <LinkIcon className="h-3.5 w-3.5" /> {t("open")}
                    </a>
                  </Button>
                  {canWrite && (
                    <Button variant="outline" size="sm" onClick={() => toggleStatus(s)}>
                      {s.status === "active" ? t("pause") : t("activate")}
                    </Button>
                  )}
                  {canWrite && s.status === "active" && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() => setSendTo(s)}
                    >
                      <Mail className="h-3.5 w-3.5" /> {t("sendInvites")}
                    </Button>
                  )}
                  {canDelete && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-red-500 ml-auto"
                      onClick={() => { setDeleteId(s.id); setDeleteName(s.name) }}
                    >
                      {t("delete")}
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Dialog open={showForm} onOpenChange={setShowForm}>
        <DialogHeader>
          <DialogTitle>{t("createTitle")}</DialogTitle>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-4">
            <div className="space-y-1">
              <Label>{t("formName")} *</Label>
              <Input value={name} onChange={e => setName(e.target.value)} placeholder={t("formNamePlaceholder")} />
            </div>
            <div className="space-y-1">
              <Label>{t("formType")}</Label>
              <Select value={type} onChange={e => setType(e.target.value as any)}>
                <option value="nps">{t("typeNps")} (0–10)</option>
                <option value="csat">{t("typeCsat")} (1–5)</option>
                <option value="ces">{t("typeCes")} (1–7)</option>
                <option value="custom">{t("typeCustom")}</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>{t("formDescription")}</Label>
              <Textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} placeholder={t("formDescriptionPlaceholder")} />
            </div>
            <div className="space-y-2 pt-2 border-t">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={triggerTicketResolve} onChange={e => setTriggerTicketResolve(e.target.checked)} />
                {t("formTriggerAfterTicket")}
              </label>
              <p className="text-xs text-muted-foreground">{t("formTriggerMore")}</p>
            </div>
            {formFailed && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{t("saveFailed")}</p>}
          </div>
        </DialogContent>
        <DialogFooter>
          <Button variant="outline" onClick={() => setShowForm(false)}>{t("cancel")}</Button>
          <Button onClick={create} disabled={saving || !name.trim()}>{saving ? t("saving") : t("create")}</Button>
        </DialogFooter>
      </Dialog>

      <DeleteConfirmDialog
        open={!!deleteId}
        onOpenChange={open => { if (!open) setDeleteId(null) }}
        onConfirm={remove}
        title={t("deleteTitle")}
        itemName={deleteName}
      />

      {sendTo && (
        <SurveySendDialog
          surveyId={sendTo.id}
          surveyName={sendTo.name}
          open
          onOpenChange={(open) => { if (!open) setSendTo(null) }}
          canConnectMail={Boolean(role && checkPermission(role, "settings", "write"))}
          onSent={load}
        />
      )}
    </div>
  )
}

function Stat({ icon: Icon, label, value, valueClass }: { icon: any; label: string; value: number; valueClass?: string }) {
  return (
    <div>
      <p className="text-[10px] uppercase text-muted-foreground tracking-wide flex items-center gap-1"><Icon className="h-3 w-3" /> {label}</p>
      <p className={`text-lg font-bold ${valueClass || ""}`}>{value}</p>
    </div>
  )
}
