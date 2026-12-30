"use client"

import { companyAddress } from "@/lib/brand"
import { useState, useEffect, useRef } from "react"
import { useRouter, useParams } from "next/navigation"
import { useTranslations } from "next-intl"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { ArrowLeft, Loader2, Save, Check, Upload, X } from "lucide-react"
import Link from "next/link"
import { VoiceCallersPanel } from "@/components/admin/voice-callers-panel"
import { VoiceNumbersPanel } from "@/components/admin/voice-numbers-panel"
import { ADDON_MODULES } from "@/lib/modules"
import { TENANT_MODULE_SECTIONS, isTenantModulePageEnabled, type TenantModuleSelection } from "@/lib/admin-sidebar-catalog"
import { readTenantModules } from "@/lib/tenant-module-access"

/** What a client pays for. «voip» opens no module, it is only billed. */
const PAID_PACKAGES = [...new Set([...Object.keys(ADDON_MODULES), "voip"])]

interface TenantData {
  id: string
  name: string
  slug: string
  plan: string
  maxUsers: number
  maxContacts: number
  branding: any
  features: any
  modules?: Record<string, boolean>
  isActive: boolean
  aiPlatformKey?: boolean
  serverType: string
  provisionedAt: string | null
  createdAt: string
}

export default function TenantEditPage() {
  const params = useParams()
  const tenantId = params.id as string
  return <TenantEditState key={tenantId} tenantId={tenantId} />
}

function TenantEditState({ tenantId }: { tenantId: string }) {
  const router = useRouter()
  const t = useTranslations("admin")
  // Nav-item labels live in the "nav" namespace (same keys the sidebar uses),
  // so the derived catalog resolves item.tKey through this.
  const tNav = useTranslations("nav")

  const [tenant, setTenant] = useState<TenantData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [saved, setSaved] = useState(false)
  const [logoUploading, setLogoUploading] = useState(false)
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const saveInFlight = useRef(false)
  const mounted = useRef(true)

  // Modules and AI are switched on the tenant's own page; here they only say which pages exist to land on.
  const [modules, setModules] = useState<TenantModuleSelection>({ features: [], capabilities: { "route-field": false, personnel: false } })

  const [form, setForm] = useState({
    name: "",
    slug: "",
    plan: "starter",
    maxUsers: 3,
    maxContacts: 500,
    aiPlatformKey: true,
    primaryColor: "#6C63FF",
    logo: "",
    addons: [] as string[],
    orgLanguage: "",
    landingPath: "",
  })

  useEffect(() => {
    mounted.current = true
    const ac = new AbortController()
    fetch(`/api/v1/admin/tenants/${tenantId}`, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error("Tenant failed to load")
        return r.json()
      })
      .then((res) => {
        if (ac.signal.aborted) return
        if (res.data) {
          const t = res.data
          setTenant(t)
          const branding = typeof t.branding === "string" ? JSON.parse(t.branding || "{}") : (t.branding || {})
          const settings = typeof t.settings === "string" ? JSON.parse(t.settings || "{}") : (t.settings || {})
          setModules(readTenantModules(t))
          setForm({
            name: t.name,
            slug: t.slug,
            plan: t.plan,
            maxUsers: t.maxUsers,
            maxContacts: t.maxContacts,
            aiPlatformKey: t.aiPlatformKey !== false,
            primaryColor: branding.primaryColor || "#6C63FF",
            logo: branding.logo || "",
            addons: Array.isArray(t.addons) ? t.addons : [],
            orgLanguage: settings.language || settings.locale || "",
            landingPath: typeof settings.landingPath === "string" ? settings.landingPath : "",
          })
        }
      })
      .catch(() => { if (!ac.signal.aborted) setError(t("tenants.error")) })
      .finally(() => { if (!ac.signal.aborted) setLoading(false) })
    return () => { mounted.current = false; ac.abort() }
  }, [tenantId, t])

  function toggleAddon(id: string) {
    setForm((prev) => ({
      ...prev,
      addons: prev.addons.includes(id)
        ? prev.addons.filter((a) => a !== id)
        : [...prev.addons, id],
    }))
  }

  async function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setLogoPreview(URL.createObjectURL(file))
    setLogoUploading(true)
    try {
      const fd = new FormData()
      fd.append("file", file)
      const res = await fetch("/api/v1/admin/upload-logo", { method: "POST", body: fd })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || "Logo upload failed")
        setLogoPreview(null)
        return
      }
      setForm((prev) => ({ ...prev, logo: data.url }))
    } catch {
      setError("Logo upload failed")
      setLogoPreview(null)
    } finally {
      setLogoUploading(false)
    }
  }

  function removeLogo() {
    setForm((prev) => ({ ...prev, logo: "" }))
    setLogoPreview(null)
  }

  async function handleSave() {
    if (saveInFlight.current) return
    saveInFlight.current = true
    setSaving(true)
    setError("")
    setSaved(false)
    try {
      const settingsPatch: Record<string, any> = {}
      if (form.orgLanguage) settingsPatch.language = form.orgLanguage
      else settingsPatch.language = null
      // The monthly AI limit is the organization's own (owner, 2026-11-11), set by
      // its admin in «ИИ и расходы»; this card does not touch it (settings merge).
      // Стартовая страница тенанта: пусто = автоподбор (первый доступный пункт
      // меню). Значение читает JWT и редирект с «/» (см. lib/tenant-landing).
      settingsPatch.landingPath = form.landingPath || null

      const res = await fetch(`/api/v1/admin/tenants/${tenantId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          slug: form.slug,
          plan: form.plan,
          maxUsers: form.maxUsers,
          maxContacts: form.maxContacts,
          aiPlatformKey: form.aiPlatformKey,
          branding: { primaryColor: form.primaryColor, logo: form.logo || undefined },
          addons: form.addons,
          settings: settingsPatch,
        }),
      })
      const data = await res.json()
      if (!mounted.current) return
      if (!res.ok) {
        setError(data.error || "Update failed")
        return
      }
      setSaved(true)
      setTimeout(() => { if (mounted.current) setSaved(false) }, 3000)
    } catch (err: any) {
      if (mounted.current) setError(err.message || "Network error")
    } finally {
      saveInFlight.current = false
      if (mounted.current) setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!tenant) {
    return <div className="py-20 text-center text-muted-foreground">{t("tenants.notFound")}</div>
  }

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href={`/admin/tenants/${tenantId}`}>
            <Button variant="ghost" size="sm">
              <ArrowLeft className="w-4 h-4 mr-1" />
              {t("back")}
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold">{t("tenants.edit")}</h1>
            <p className="text-muted-foreground text-sm">{tenant.name} &mdash; <span className="font-mono">{tenant.slug}</span></p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {saved && (
            <span className="flex items-center gap-1 text-sm text-green-600">
              <Check className="w-4 h-4" /> {t("tenants.saved")}
            </span>
          )}
          <Button onClick={handleSave} disabled={saving}>
            {saving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Save className="w-4 h-4 mr-1" />}
            {t("tenants.save")}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-md bg-destructive/10 border border-destructive/20 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column — General info */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="p-5">
            <h3 className="text-base font-semibold mb-4">{t("tenants.general")}</h3>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>{t("tenants.companyName")}</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <Label>{t("url")}</Label>
                <div className="flex items-center">
                  <span className="inline-flex items-center px-3 h-10 rounded-l-lg border border-r-0 border-zinc-200 dark:border-zinc-700/70 bg-muted/50 text-sm text-muted-foreground font-mono">https://</span>
                  <Input
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })}
                    className="rounded-none border-x-0 font-mono"
                  />
                  <span className="inline-flex items-center px-3 h-10 rounded-r-lg border border-l-0 border-zinc-200 dark:border-zinc-700/70 bg-muted/50 text-sm text-muted-foreground font-mono">{companyAddress("", "leaddrive").replace("https://", "")}</span>
                </div>
                {form.slug !== tenant.slug && (
                  <p className="text-xs text-amber-600">{t("tenants.urlWarning")}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>{t("tenants.landingPage")}</Label>
                <Select
                  value={form.landingPath}
                  onChange={(e) => setForm({ ...form, landingPath: e.target.value })}
                >
                  <option value="">{t("tenants.landingPageAuto")}</option>
                  {/* Только страницы включённых модулей: вести вход на
                      выключенный модуль бессмысленно — гейт лэйаута его закроет. */}
                  {TENANT_MODULE_SECTIONS.flatMap((section) =>
                    section.items
                      .filter((item) => isTenantModulePageEnabled(modules, item))
                      .map((item) => (
                        <option key={item.href} value={item.href}>
                          {tNav(`groups.${section.group}`)} · {tNav(item.tKey)}
                        </option>
                      )),
                  )}
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t("tenants.landingPageHint")}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="tenantCustomerLanguage">{t("tenants.customerLanguage")}</Label>
                <Select
                  id="tenantCustomerLanguage"
                  value={form.orgLanguage}
                  onChange={(e) => setForm({ ...form, orgLanguage: e.target.value })}
                >
                  <option value="">{t("tenants.customerLanguageUnset")}</option>
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                  <option value="az">Azərbaycan</option>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {t("tenants.customerLanguageHint")}
                </p>
              </div>
            </div>
          </Card>

          {/* Modules and AI have one place: the tenant's own page, where a switch saves at once. */}
          <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-base font-semibold">{t("modulesCard.editorTitle")}</h3>
              <p className="mt-0.5 text-sm text-muted-foreground">{t("modulesCard.editorHint")}</p>
            </div>
            <Link href={`/admin/tenants/${tenantId}#modules`} className="shrink-0">
              <Button type="button" variant="outline">{t("modulesCard.openModules")}</Button>
            </Link>
          </Card>
        </div>

        {/* Right column — Plan & Branding */}
        <div className="space-y-6">
          <Card className="p-5">
            <h3 className="text-base font-semibold mb-4">{t("tenants.planAndLimits")}</h3>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>{t("plan")}</Label>
                <Select value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })}>
                  <option value="starter">Starter</option>
                  <option value="professional">Professional</option>
                  <option value="enterprise">Enterprise</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>{t("maxUsers")}</Label>
                <Input
                  type="number"
                  value={form.maxUsers}
                  onChange={(e) => setForm({ ...form, maxUsers: parseInt(e.target.value) || 0 })}
                />
                <p className="text-xs text-muted-foreground">{t("tenants.maxUsersHint")}</p>
              </div>
              <div className="space-y-1.5">
                <Label>{t("maxContacts")}</Label>
                <Input
                  type="number"
                  value={form.maxContacts}
                  onChange={(e) => setForm({ ...form, maxContacts: parseInt(e.target.value) || 0 })}
                />
                <p className="text-xs text-muted-foreground">{t("tenants.maxUsersHint")}</p>
              </div>

              {/* Marks, not switches: the menu belongs to the module list on the tenant's page. */}
              <fieldset className="border-t pt-4">
                <legend className="sr-only">{t("tenants.addonsTitle")}</legend>
                <p className="text-sm font-medium" aria-hidden="true">{t("tenants.addonsTitle")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">{t("tenants.addonsHint")}</p>
                <div className="mt-2">
                  {PAID_PACKAGES.map((id) => (
                    <label key={id} className="flex min-h-9 cursor-pointer items-center gap-3 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        checked={form.addons.includes(id)}
                        onChange={() => toggleAddon(id)}
                      />
                      {t(`tenants.addons.${id}`)}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </Card>

          <Card className="p-5">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4"
                checked={form.aiPlatformKey}
                onChange={(e) => setForm({ ...form, aiPlatformKey: e.target.checked })}
              />
              <span className="space-y-1">
                <span className="block text-base font-semibold">{t("tenants.aiPlatformKey")}</span>
                <span className="block text-xs text-muted-foreground">{t("tenants.aiPlatformKeyHint")}</span>
              </span>
            </label>
          </Card>

          <VoiceNumbersPanel tenantId={tenantId} />
          <VoiceCallersPanel tenantId={tenantId} />

          <Card className="p-5">
            <h3 className="text-base font-semibold mb-4">{t("tenants.branding")}</h3>
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label>{t("tenants.primaryColor")}</Label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={form.primaryColor}
                    onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                    className="w-10 h-10 rounded border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                  />
                  <Input
                    value={form.primaryColor}
                    onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                    className="font-mono text-sm"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>{t("tenants.logo") || "Logo"}</Label>
                {(logoPreview || form.logo) ? (
                  <div className="relative w-fit">
                    <img
                      src={logoPreview || form.logo}
                      alt="Logo preview"
                      className="h-16 max-w-[200px] object-contain rounded border border-zinc-200/50 dark:border-zinc-700/50 bg-muted/30 p-1"
                    />
                    <button
                      type="button"
                      onClick={removeLogo}
                      className="absolute -top-2 -right-2 rounded-full bg-destructive text-destructive-foreground p-0.5 hover:bg-destructive/80"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                    {logoUploading && (
                      <div className="absolute inset-0 flex items-center justify-center bg-background/50 rounded">
                        <Loader2 className="w-5 h-5 animate-spin text-primary" />
                      </div>
                    )}
                  </div>
                ) : (
                  <label className="flex items-center gap-2 cursor-pointer rounded-lg border border-dashed border-zinc-200 dark:border-zinc-700/70 px-4 py-3 hover:bg-muted/30 transition-colors">
                    <Upload className="w-4 h-4 text-muted-foreground" />
                    <span className="text-sm text-muted-foreground">PNG, JPG, WebP — max 2MB</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
            </div>
          </Card>

          <Card className="p-5">
            <h3 className="text-base font-semibold mb-3">{t("tenants.info")}</h3>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">{t("status")}</dt>
                <dd>
                  <Badge variant={tenant.isActive ? "default" : "destructive"}>
                    {tenant.isActive ? t("active") : t("inactive")}
                  </Badge>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">{t("tenants.server")}</dt>
                <dd className="capitalize">{tenant.serverType}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">{t("created")}</dt>
                <dd>{new Date(tenant.createdAt).toLocaleDateString()}</dd>
              </div>
              {tenant.provisionedAt && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">{t("provisioned")}</dt>
                  <dd>{new Date(tenant.provisionedAt).toLocaleDateString()}</dd>
                </div>
              )}
            </dl>
          </Card>
        </div>
      </div>
    </div>
  )
}
