"use client"

/**
 * The old chain of letters of one invoice (a journey made from a template): moved out of the invoice's page as it was.
 * New invoices are reminded by «CRM özü xatırladır»; this block is reached from «Daha çox» only where a chain exists.
 */
import { useCallback, useEffect, useState } from "react"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { Clock, GitBranch, Heart, Loader2, Mail, Pencil, Play, Plus, Send, Smartphone, Square, Trash2, Workflow } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"

/** The placeholders a reminder text may use — code, not words, so not in the translations (ICU reads «{{…}}» as a broken argument). */
const CHAIN_TEMPLATE_VARS = "{{recipient_name}}, {{invoice_number}}, {{amount}}, {{balance_due}}, {{due_date}}"

export function InvoiceChain({ invoiceId, documentLanguage }: { invoiceId: string; documentLanguage: string | null | undefined }) {
  const t = useTranslations("invoices")
  const tc = useTranslations("common")
  const { data: session } = useSession()
  const orgId = (session?.user as { organizationId?: string } | undefined)?.organizationId
  // Communication chain
  const [chainData, setChainData] = useState<{
    journey: { id: string; name: string; steps: any[] } | null
    enrollment: { id: string; status: string; currentStepId: string | null; nextActionAt: string | null; enrolledAt: string } | null
  } | null>(null)
  const [chainLoading, setChainLoading] = useState(false)
  const [chainStarting, setChainStarting] = useState(false)
  const [chainStopping, setChainStopping] = useState(false)
  const [chainError, setChainError] = useState("")
  const [chainSteps, setChainSteps] = useState<any[]>([])
  const [savingSteps, setSavingSteps] = useState(false)
  const [unsavedChainChanges, setUnsavedChainChanges] = useState(false)
  const [addStepOpen, setAddStepOpen] = useState(false)
  const [newStepType, setNewStepType] = useState("send_email")
  const [newStepConfig, setNewStepConfig] = useState<any>({})

  const headers: Record<string, string> = { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {}) }

  const fetchChain = useCallback(async () => {
    if (!orgId) return
    setChainLoading(true)
    setChainError("")
    try {
      const res = await fetch(`/api/v1/invoices/${invoiceId}/chain`, { headers })
      if (res.status === 401 || res.redirected || res.url.includes("/login")) {
        window.location.href = "/login"
        return
      }
      if (res.ok) {
        const ct = res.headers.get("content-type") || ""
        if (!ct.includes("application/json")) {
          setChainError(t("sessionOver"))
          return
        }
        const json = await res.json()
        setChainData(json.data)
        if (json.data?.journey?.steps) {
          setChainSteps(json.data.journey.steps)
        }
      }
    } catch {
      // ignore
    } finally {
      setChainLoading(false)
    }
  }, [orgId, invoiceId])

  useEffect(() => { void fetchChain() }, [fetchChain])

  const chainStepTypes = [
    { value: "send_email", label: t("chainStepEmail"), icon: Mail, color: "bg-blue-500", borderColor: "border-blue-200 bg-blue-50/50 dark:bg-blue-900/10" },
    { value: "sms", label: t("chainStepSms"), icon: Smartphone, color: "bg-muted-foreground", borderColor: "border-border bg-muted/50" },
    { value: "wait", label: t("chainStepWait"), icon: Clock, color: "bg-yellow-500", borderColor: "border-yellow-200 bg-yellow-50/50 dark:bg-yellow-900/10" },
    { value: "send_telegram", label: t("chainStepTelegram"), icon: Send, color: "bg-sky-500", borderColor: "border-sky-200 bg-sky-50/50 dark:bg-sky-900/10" },
    { value: "send_whatsapp", label: t("chainStepWhatsapp"), icon: Heart, color: "bg-green-500", borderColor: "border-green-200 bg-green-50/50 dark:bg-green-900/10" },
    { value: "condition", label: t("chainStepCondition"), icon: GitBranch, color: "bg-pink-500", borderColor: "border-pink-200 bg-pink-50/50 dark:bg-pink-900/10" },
  ]

  function getChainStepInfo(type: string) {
    return chainStepTypes.find(st => st.value === type) || chainStepTypes[0]
  }

  // Invoice condition recipes — one click, no confusion
  const invoiceConditionRecipes = [
    { id: "unpaid_restart", label: t("chainRecipes.unpaidRestart.name"), description: t("chainRecipes.unpaidRestart.what"), icon: "🔄", field: "invoice_status", operator: "equals", value: "sent", onTrue: "restart", onFalse: "stop" },
    { id: "paid_stop", label: t("chainRecipes.paidStop.name"), description: t("chainRecipes.paidStop.what"), icon: "✅", field: "invoice_status", operator: "equals", value: "paid", onTrue: "stop", onFalse: "continue" },
    { id: "overdue_restart", label: t("chainRecipes.overdueRestart.name"), description: t("chainRecipes.overdueRestart.what"), icon: "⏰", field: "invoice_status", operator: "equals", value: "overdue", onTrue: "restart", onFalse: "stop" },
    { id: "unpaid_continue", label: t("chainRecipes.unpaidContinue.name"), description: t("chainRecipes.unpaidContinue.what"), icon: "➡️", field: "invoice_status", operator: "equals", value: "sent", onTrue: "continue", onFalse: "stop" },
    { id: "has_email", label: t("chainRecipes.hasEmail.name"), description: t("chainRecipes.hasEmail.what"), icon: "📧", field: "email", operator: "not_empty", value: "", onTrue: "continue", onFalse: "stop" },
    { id: "has_phone", label: t("chainRecipes.hasPhone.name"), description: t("chainRecipes.hasPhone.what"), icon: "📱", field: "phone", operator: "not_empty", value: "", onTrue: "continue", onFalse: "stop" },
  ]

  function getChainStepSummary(step: any): string {
    const c = step.config || {}
    switch (step.stepType) {
      case "send_email": return c.subject ? `${t("chainSubjectLabel")}: ${c.subject}` : `${t("chainSubjectLabel")}: -`
      case "wait": return `${t("chainStepWait")}: ${c.days || 1} ${c.unit || "days"}`
      case "send_telegram":
      case "send_whatsapp":
      case "sms": return c.message ? c.message.slice(0, 50) : t("chainMessageLabel")
      case "condition": {
        const recipe = invoiceConditionRecipes.find(r => r.id === c._recipe)
        if (recipe) return recipe.label
        return c.field ? `${c.field} ${c.operator} ${c.value || ""}` : t("chainStepCondition")
      }
      default: return ""
    }
  }

  async function handleSetupChain() {
    setChainError("")
    setChainLoading(true)
    try {
      const res = await fetch(`/api/v1/invoices/${invoiceId}/chain`, {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "setup" }),
      })
      if (res.status === 401 || res.redirected || res.url.includes("/login")) {
        window.location.href = "/login"
        return
      }
      const ct = res.headers.get("content-type") || ""
      if (!ct.includes("application/json")) {
        throw new Error(t("sessionOver"))
      }
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || tc("errorUpdateFailed"))
      setChainData(json.data)
      setChainSteps(json.data?.journey?.steps || [])
    } catch (err: any) {
      setChainError(err.message)
    } finally {
      setChainLoading(false)
    }
  }

  async function handleSaveChainSteps() {
    if (!chainData?.journey) return
    setSavingSteps(true)
    try {
      const res = await fetch(`/api/v1/journeys/${chainData.journey.id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          name: chainData.journey.name,
          steps: chainSteps.map((s, i) => ({ stepType: s.stepType, stepOrder: i + 1, config: s.config })),
        }),
      })
      // Refused (no «Marketing», no right to its chains): what was typed stays on the screen, and it says so.
      if (!res.ok) throw new Error(t(res.status === 403 ? "chainSaveClosed" : "chainSaveFailed"))
      await fetchChain()
      setUnsavedChainChanges(false)
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t("chainSaveFailed"))
    } finally {
      setSavingSteps(false)
    }
  }

  async function handleStartChain() {
    setChainStarting(true)
    setChainError("")
    try {
      const res = await fetch(`/api/v1/invoices/${invoiceId}/chain`, {
        method: "POST",
        headers,
        body: JSON.stringify({ action: "start" }),
      })
      if (res.status === 401 || res.redirected || res.url.includes("/login")) {
        window.location.href = "/login"
        return
      }
      const ct = res.headers.get("content-type") || ""
      if (!ct.includes("application/json")) {
        throw new Error(t("sessionOver"))
      }
      const json = await res.json()
      if (!res.ok) throw new Error(json.code === "CONTRACT_NOT_SIGNED" ? t("contractNotSigned", { number: json.contractNumber ?? "" }) : json.error || tc("errorUpdateFailed"))
      await fetchChain()
    } catch (err: any) {
      setChainError(err.message)
    } finally {
      setChainStarting(false)
    }
  }

  async function handleStopChain() {
    setChainStopping(true)
    try {
      await fetch(`/api/v1/invoices/${invoiceId}/chain`, { method: "DELETE", headers })
      await fetchChain()
    } finally {
      setChainStopping(false)
    }
  }

  // Payment-chain step defaults per invoice language. Previously hardcoded
  // in Azerbaijani which leaked into every tenant's UI regardless of locale.
  // Picks ru / az / en by invoice.documentLanguage (if the invoice carries a
  // preferred language) with "ru" as the default.
  const chainStepDefaultsByLang: Record<string, Record<string, any>> = {
    ru: {
      wait: { days: 1, unit: "minutes" },
      send_email: {
        subject: "Напоминание об оплате: Счёт {{invoice_number}}",
        body: "Уважаемый(ая) {{recipient_name}},\n\nНапоминаем об оплате счёта {{invoice_number}} на сумму {{amount}}.\n\nСрок оплаты: {{due_date}}\nОстаток: {{balance_due}}\n\nПожалуйста, произведите оплату в ближайшее время.\n\nС уважением",
      },
      sms: {
        message: "Напоминание: Счёт {{invoice_number}} на {{amount}} не оплачен. Остаток: {{balance_due}}. Пожалуйста, свяжитесь с нами.",
      },
      send_whatsapp: {
        message: "Здравствуйте, {{recipient_name}}! Счёт {{invoice_number}} ({{amount}}) всё ещё ожидает оплаты. Остаток: {{balance_due}}. Срок: {{due_date}}.",
      },
      send_telegram: {
        message: "Напоминание: Счёт {{invoice_number}} на {{amount}} не оплачен. Остаток: {{balance_due}}. Пожалуйста, свяжитесь с нами.",
      },
    },
    az: {
      wait: { days: 1, unit: "minutes" },
      send_email: {
        subject: "Ödəniş xatırlatması: Hesab-faktura {{invoice_number}}",
        body: "Hörmətli {{recipient_name}},\n\nHesab-faktura {{invoice_number}} məbləği {{amount}} ödənişini xatırladırıq.\n\nÖdəniş tarixi: {{due_date}}\nQalıq məbləğ: {{balance_due}}\n\nXahiş edirik ən qısa zamanda ödəniş edin.\n\nHörmətlə",
      },
      sms: {
        message: "Xatırlatma: Hesab-faktura {{invoice_number}} məbləği {{amount}} ödənilməyib. Qalıq: {{balance_due}}. Bizimlə əlaqə saxlayın.",
      },
      send_whatsapp: {
        message: "Salam, {{recipient_name}}! Hesab-faktura {{invoice_number}} ({{amount}}) hələ ödənilməyib. Qalıq: {{balance_due}}. Son tarix: {{due_date}}.",
      },
      send_telegram: {
        message: "Xatırlatma: Hesab-faktura {{invoice_number}} məbləği {{amount}} ödənilməyib. Qalıq: {{balance_due}}. Bizimlə əlaqə saxlayın.",
      },
    },
    en: {
      wait: { days: 1, unit: "minutes" },
      send_email: {
        subject: "Payment reminder: Invoice {{invoice_number}}",
        body: "Dear {{recipient_name}},\n\nThis is a reminder that invoice {{invoice_number}} for {{amount}} is due.\n\nDue date: {{due_date}}\nBalance due: {{balance_due}}\n\nPlease arrange payment at your earliest convenience.\n\nBest regards",
      },
      sms: {
        message: "Reminder: Invoice {{invoice_number}} for {{amount}} is unpaid. Balance: {{balance_due}}. Please contact us.",
      },
      send_whatsapp: {
        message: "Hello {{recipient_name}}! Invoice {{invoice_number}} ({{amount}}) is still awaiting payment. Balance: {{balance_due}}. Due: {{due_date}}.",
      },
      send_telegram: {
        message: "Reminder: Invoice {{invoice_number}} for {{amount}} is unpaid. Balance: {{balance_due}}. Please contact us.",
      },
    },
  }
  const invoiceLang = documentLanguage || "ru"
  const chainStepDefaults: Record<string, any> =
    chainStepDefaultsByLang[invoiceLang] || chainStepDefaultsByLang.ru

  function addChainStep() {
    const defaultConfig = chainStepDefaults[newStepType] || {}
    const mergedConfig = { ...defaultConfig, ...newStepConfig }
    setChainSteps(prev => [...prev, { stepType: newStepType, stepOrder: prev.length + 1, config: mergedConfig, statsEntered: 0, statsCompleted: 0 }])
    setUnsavedChainChanges(true)
    setAddStepOpen(false)
    setNewStepType("send_email")
    setNewStepConfig({})
  }

  function removeChainStep(index: number) {
    setChainSteps(prev => prev.filter((_, i) => i !== index))
    setUnsavedChainChanges(true)
  }

  return (
    <>
        <div className="space-y-4" data-testid="invoice-chain">
          {chainLoading && !chainData ? (
            <div className="flex justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : !chainData?.journey ? (
            /* Empty state — chain not set up */
            <Card>
              <CardContent className="flex flex-col items-center justify-center py-16 gap-4">
                <Workflow className="h-12 w-12 text-muted-foreground" />
                <div className="text-center">
                  <p className="font-medium">{t("chainNotConfigured")}</p>
                  <p className="text-sm text-muted-foreground mt-1 max-w-xs">
                    {t("chainNotConfiguredHint")}
                  </p>
                </div>
                <Button onClick={handleSetupChain} disabled={chainLoading}>
                  {chainLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Workflow className="h-4 w-4 mr-2" />}
                  {t("chainSetup")}
                </Button>
                {chainError && <p className="text-sm text-destructive">{chainError}</p>}
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Header row */}
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium">{chainData.journey.name}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {chainData.enrollment
                      ? t("chainActive")
                      : t("chainReady")}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {chainData.enrollment ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={handleStopChain}
                      disabled={chainStopping}
                    >
                      {chainStopping ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <Square className="h-4 w-4 mr-1" />}
                      {t("chainStop")}
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleSaveChainSteps}
                        disabled={savingSteps}
                      >
                        {savingSteps ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                        {savingSteps ? t("chainSaving") : t("chainSaveSteps")}
                      </Button>
                      <Button
                        size="sm"
                        onClick={handleStartChain}
                        disabled={chainStarting || chainSteps.length === 0 || unsavedChainChanges}
                        className="gap-1"
                        title={unsavedChainChanges ? t("chainSaveFirst") : ""}
                      >
                        {chainStarting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                        {unsavedChainChanges ? t("chainSaveFirst") : t("chainStart")}
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {/* Active chain status banner */}
              {chainData.enrollment && (
                <div className="flex items-center gap-3 p-3 rounded-lg bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-800">
                  <div className="h-2.5 w-2.5 rounded-full bg-green-500 animate-pulse flex-shrink-0" />
                  <div className="text-sm text-green-800 dark:text-green-200">
                    <span className="font-medium">{t("chainActive")}</span>
                    {chainData.enrollment.nextActionAt && (
                      <span className="text-green-700 dark:text-green-300 ml-2">
                        {t("chainNextAction")} {new Date(chainData.enrollment.nextActionAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Step builder / timeline */}
              <Card>
                <CardContent className="pt-4">
                  {/* Trigger node */}
                  <div className="flex items-center gap-3 mb-1">
                    <div className="flex items-center justify-center w-9 h-9 rounded-full bg-[hsl(var(--ai-from))] text-white flex-shrink-0">
                      <Send className="h-4 w-4" />
                    </div>
                    <div className="flex-1 bg-[hsl(var(--ai-from))]/5 border border-[hsl(var(--ai-from))]/20 rounded-lg px-4 py-3">
                      <span className="font-semibold text-sm text-[hsl(var(--ai-from))]">
                        {t("chainTrigger")}
                      </span>
                    </div>
                  </div>

                  {/* Steps */}
                  {chainSteps.map((step, index) => {
                    const info = getChainStepInfo(step.stepType)
                    const Icon = info.icon
                    const summary = getChainStepSummary(step)
                    const isRunning = !!chainData.enrollment
                    const isCurrent = chainData.enrollment?.currentStepId === step.id
                    const isCompleted = (step.statsCompleted || 0) > 0

                    return (
                      <div key={index}>
                        <div className="ml-[17px] h-5 w-0.5 bg-primary/20" />
                        <div className="flex items-start gap-3">
                          <div className={`flex items-center justify-center w-9 h-9 rounded-full text-white flex-shrink-0 mt-1 ${
                            isRunning
                              ? isCompleted
                                ? "bg-green-500"
                                : isCurrent
                                ? `${info.color} ring-2 ring-offset-1 ring-blue-400`
                                : "bg-muted-foreground/30"
                              : info.color
                          }`}>
                            <Icon className="h-4 w-4" />
                          </div>
                          <div className={`flex-1 border border-border rounded-lg px-4 py-3 ${isRunning && !isCompleted && !isCurrent ? "opacity-50" : ""} ${info.borderColor}`}>
                            <div className="flex items-center justify-between mb-1">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-sm">{index + 1}. {info.label}</span>
                                {isRunning && isCompleted && (
                                  <span className="text-xs px-1.5 py-0.5 rounded-full bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300">{t("chainStepDone")}</span>
                                )}
                                {isRunning && isCurrent && !isCompleted && (
                                  <span className="text-xs px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300">{t("chainStepWaiting")}</span>
                                )}
                              </div>
                              {!isRunning && (
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => {
                                      setNewStepType(step.stepType)
                                      setNewStepConfig({ ...step.config })
                                      removeChainStep(index)
                                      setAddStepOpen(true)
                                    }}
                                    className="p-1 rounded hover:bg-muted text-muted-foreground"
                                    title={tc("edit")}
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    onClick={() => removeChainStep(index)}
                                    className="p-1 rounded hover:bg-red-50 dark:hover:bg-red-900/20 text-muted-foreground hover:text-red-500"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                            {summary && <p className="text-xs text-muted-foreground">{summary}</p>}
                          </div>
                        </div>
                      </div>
                    )
                  })}

                  {/* Add step (only when not running) */}
                  {!chainData.enrollment && (
                    <div>
                      <div className="ml-[17px] h-5 w-0.5 bg-primary/10" />
                      <div className="flex items-center gap-3">
                        <div className="flex items-center justify-center w-9 h-9 rounded-full bg-primary/10 text-primary flex-shrink-0">
                          <Plus className="h-4 w-4" />
                        </div>
                        <button
                          onClick={() => { setNewStepType("send_email"); setNewStepConfig(chainStepDefaults["send_email"] || {}); setAddStepOpen(true) }}
                          className="flex-1 border-2 border-dashed rounded-lg px-4 py-3 text-sm text-muted-foreground hover:border-primary hover:text-primary transition-colors text-center"
                        >
                          {t("chainAddStep")}
                        </button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {chainError && <p className="text-sm text-destructive">{chainError}</p>}
            </>
          )}
        </div>

        {/* ===== Add Chain Step Dialog ===== */}
        <Dialog open={addStepOpen} onOpenChange={setAddStepOpen}>
          <DialogHeader>
            <DialogTitle>{t("chainAddStepTitle", { num: chainSteps.length + 1 })}</DialogTitle>
          </DialogHeader>
          <DialogContent>
            {/* Step type grid */}
            <div className="grid grid-cols-3 gap-2 mb-4">
              {chainStepTypes.map(st => {
                const Icon = st.icon
                const selected = newStepType === st.value
                return (
                  <button
                    key={st.value}
                    onClick={() => { setNewStepType(st.value); setNewStepConfig(chainStepDefaults[st.value] || {}) }}
                    className={`flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 text-xs font-medium transition-all ${
                      selected
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-transparent bg-muted/50 text-muted-foreground hover:border-zinc-300 dark:hover:border-zinc-600 hover:text-foreground"
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                    {st.label}
                  </button>
                )
              })}
            </div>

            {/* Step config */}
            <div className="space-y-3">
              {newStepType === "send_email" && (
                <>
                  <div>
                    <Label className="text-xs text-muted-foreground">{t("chainSubjectLabel")}</Label>
                    <Input
                      value={newStepConfig.subject || ""}
                      onChange={e => setNewStepConfig((c: any) => ({ ...c, subject: e.target.value }))}
                      placeholder={t("chainSubjectPlaceholder")}
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground">
                      {t("chainBodyLabel")} · {t("chainVarsHint", { vars: CHAIN_TEMPLATE_VARS })}
                    </Label>
                    <Textarea
                      value={newStepConfig.body || ""}
                      onChange={e => setNewStepConfig((c: any) => ({ ...c, body: e.target.value }))}
                      placeholder={t("chainBodyPlaceholder")}
                      rows={4}
                    />
                  </div>
                </>
              )}
              {(newStepType === "sms" || newStepType === "send_whatsapp" || newStepType === "send_telegram") && (
                <div>
                  <Label className="text-xs text-muted-foreground">
                    {t("chainMessageLabel")} · {t("chainVarsHint", { vars: CHAIN_TEMPLATE_VARS })}
                  </Label>
                  <Textarea
                    value={newStepConfig.message || ""}
                    onChange={e => setNewStepConfig((c: any) => ({ ...c, message: e.target.value }))}
                    placeholder={t("chainMessagePlaceholder")}
                    rows={3}
                  />
                </div>
              )}
              {newStepType === "wait" && (
                <div>
                  <Label className="text-xs text-muted-foreground">{t("chainWaitDaysLabel")}</Label>
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      min={1}
                      value={newStepConfig.days || 1}
                      onChange={e => setNewStepConfig((c: any) => ({ ...c, days: parseInt(e.target.value) || 1 }))}
                      className="w-24"
                    />
                    <Select
                      value={newStepConfig.unit || "days"}
                      onChange={e => setNewStepConfig((c: any) => ({ ...c, unit: e.target.value }))}
                      className="flex-1"
                    >
                      <option value="minutes">{t("chainWaitUnitMinutes")}</option>
                      <option value="hours">{t("chainWaitUnitHours")}</option>
                      <option value="days">{t("chainWaitUnitDays")}</option>
                      <option value="weeks">{t("chainWaitUnitWeeks")}</option>
                    </Select>
                  </div>
                </div>
              )}
              {newStepType === "condition" && (
                <div className="space-y-3">
                  <Label className="text-xs text-muted-foreground mb-1 block">{t("chainRecipes.ask")}</Label>
                  <div className="grid grid-cols-2 gap-2">
                    {invoiceConditionRecipes.map(recipe => {
                      const isSelected = newStepConfig._recipe === recipe.id
                      return (
                        <button
                          key={recipe.id}
                          type="button"
                          onClick={() => setNewStepConfig({
                            _recipe: recipe.id,
                            field: recipe.field,
                            operator: recipe.operator,
                            value: recipe.value,
                            onTrue: recipe.onTrue,
                            onFalse: recipe.onFalse,
                          })}
                          className={`flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 text-xs transition-all text-center ${
                            isSelected
                              ? "border-primary bg-primary/5 text-primary shadow-sm"
                              : "border-transparent bg-muted/40 text-muted-foreground hover:border-zinc-300 dark:hover:border-zinc-600 hover:bg-muted/60"
                          }`}
                        >
                          <span className="text-xl">{recipe.icon}</span>
                          <span className="font-semibold leading-tight">{recipe.label}</span>
                          <span className="text-[10px] opacity-60">{recipe.description}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </DialogContent>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddStepOpen(false)}>{t("chainCancel")}</Button>
            <Button onClick={addChainStep}>{t("chainAdd")}</Button>
          </DialogFooter>
        </Dialog>
    </>
  )
}
