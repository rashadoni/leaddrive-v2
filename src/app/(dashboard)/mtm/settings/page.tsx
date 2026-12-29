"use client"

import Link from "next/link"
import { Hint } from "@/components/hint"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import { notifyMtmSettingsChanged, type MtmNavOrgSettings } from "@/hooks/use-mtm-org-settings"
import { NAV_ORG_SETTING_KEYS } from "@/lib/nav-items"
import { toast } from "sonner"
import { MtmPageHeader } from "@/components/mtm/page-header"
import {
  Settings, Save, Satellite, Lock, MapPin, Camera, BellRing, Route, Clock3, LifeBuoy, LayoutGrid, Radar, UserCog,
  AlertTriangle, RotateCcw, ChevronDown, Search, X, Minus, Plus, Lightbulb,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select } from "@/components/ui/select"
import { VisitPolicySettings } from "./visit-policy-settings"
import { ScoringFormulaSettings } from "./scoring-formula-settings"
import { ContactCardSettings } from "./contact-card-settings"
import { ContactDictionarySettings } from "./contact-dictionary-settings"
import { OrganizationAttributePackageSettings } from "./organization-attribute-package-settings"
import { RouteTargetTypeSettings } from "./route-target-type-settings"
import { VisitEvaluationQuestionSettings } from "./visit-evaluation-question-settings"
import { CustomerEtaAgentChoice } from "./customer-eta-agent-choice"
import { AgentRequestNotifyRoles } from "./agent-request-notify-roles"
import { AgentOrderRuleSettings } from "./agent-order-rule-settings"
import { ORDER_RULE_KEYS, ORDER_RULE_SETTING, coerceOrderRuleLevel } from "@/lib/mtm/agent-order-rules"
import { SettingsTileIcon } from "./settings-tile-icon"
import {
  WALL_CATEGORY_OF_OLD_TAB, WALL_ROWS, WALL_TILES, foldSettingsText, timezoneLabel, wallTileOfKey,
  type WallCategory, type WallTile,
} from "./settings-wall"
import { COMMON_TIMEZONES } from "@/lib/timezone"
import type { MtmRouteTargetType } from "@/lib/mtm/route-target-types"
import type { MtmVisitEvaluationQuestion } from "@/lib/mtm/visit-evaluation-questions"
import { CoveragePolicyAdmin } from "@/components/mtm/coverage-policy-admin"
import { KpiPolicyAdmin } from "@/components/mtm/kpi-policy-admin"
import {
  MTM_SETTING_ERROR_CODES,
  MTM_SETTING_NUMBER_RANGES,
  changedMtmSettingKeys,
  isMtmNumericSettingKey,
  validateMtmNumericSetting,
  type MtmSettingFieldError,
} from "@/lib/mtm/settings-validation"

type SettingValue = string | number | boolean | string[] | MtmRouteTargetType[] | MtmVisitEvaluationQuestion[] | null | undefined
type SettingsMap = Record<string, SettingValue>
type UnitKey = "unitSeconds" | "unitMinutes" | "unitMeters" | "unitHour" | "unitEveningHour" | "unitPhotos"

type Threshold = { key: string; labelKey: string; hintKey?: string; unitKey: UnitKey }
type SettingItem = {
  key: string
  labelKey: string
  hintKey: string
  type: "boolean" | "number" | "timezone" | "text"
  unitKey?: UnitKey
  adminOnly?: boolean
  // Numbers that only mean something while this switch is on: rendered in
  // the switch's own row and hidden while it is off (their stored values stay).
  thresholds?: Threshold[]
  // Plain explanatory sub-blocks rendered in the switch's row.
  notes?: { titleKey: string; hintKey: string; thresholds?: Threshold[] }[]
  // One of a few words that only means something while this switch is on,
  // rendered in its row like the thresholds; each option has its own hint.
  choice?: { key: string; labelKey: string; options: { value: string; labelKey: string; hintKey: string }[] }
}
type SettingGroup = { titleKey: string; icon: typeof Settings; hintKey?: string; items: SettingItem[] }

/** How far one press of «−» or «+» moves a number. */
const NUMBER_STEP: Record<string, number> = {
  geofenceRadius: 50, maxPhotosPerVisit: 1, autoCheckoutMinutes: 15, deviationThresholdMeters: 100, deviationAlertThrottleMinutes: 5,
  lateAfterHour: 1, offlineThresholdSeconds: 30, workdayAutoCloseHour: 1, gpsInterval: 5, locationWindowMinutes: 1,
  historyMaxAccuracyMeters: 10, historyStopRadiusMeters: 10, historyStopMinimumMinutes: 1,
}

function stringSettingValue(value: SettingValue, fallback: string): string {
  return typeof value === "string" ? value : fallback
}

type PolicySummary = { isActive?: unknown; effectiveFrom?: unknown; effectiveTo?: unknown; actions?: unknown }

function activePolicies(policies: unknown, now = Date.now()): PolicySummary[] {
  if (!Array.isArray(policies)) return []
  return policies.filter((policy): policy is PolicySummary => {
    if (!policy || typeof policy !== "object") return false
    const row = policy as { isActive?: unknown; effectiveFrom?: unknown; effectiveTo?: unknown }
    if (row.isActive !== true) return false
    const from = typeof row.effectiveFrom === "string" ? Date.parse(row.effectiveFrom) : Number.NaN
    const to = typeof row.effectiveTo === "string" ? Date.parse(row.effectiveTo) : Number.NaN
    if (Number.isFinite(from) && from > now) return false
    if (Number.isFinite(to) && to < now) return false
    return true
  })
}

/** Highest REQUIRED photo minimum among active rules (0 when none). */
function highestRequiredPhotoMinimum(policies: PolicySummary[]): number {
  let highest = 0
  for (const policy of policies) {
    if (!Array.isArray(policy.actions)) continue
    for (const action of policy.actions as { actionKey?: unknown; mode?: unknown; minCount?: unknown }[]) {
      if (action?.actionKey === "PHOTO" && action.mode === "REQUIRED" && typeof action.minCount === "number") {
        highest = Math.max(highest, action.minCount)
      }
    }
  }
  return highest
}

/**
 * HONEST settings page: renders exactly the keys in MTM_SETTING_DEFAULTS —
 * every option here is read and enforced somewhere in the app, and each hint
 * says what the value really does (not what it was once meant to do).
 *
 * SAFE SAVE: the page keeps the values last loaded from the server and sends
 * only the keys the user changed, then reloads. Two open tabs used to
 * overwrite each other's changes because every save wrote the whole object.
 * Numbers are validated here and again by the PUT with the same ranges
 * (src/lib/mtm/settings-validation.ts); an empty or out-of-range input keeps
 * the previous value and shows a field error instead of becoming 0.
 */
export default function MtmSettingsPage() {
  const t = useTranslations("nav")
  const ts = useTranslations("mtmSettingsPage")
  const tSetup = useTranslations("mtmSetup")
  const locale = useLocale()
  const { data: session } = useSession()
  // Mirrors the PUT guard: only an administrator changes admin-only switches.
  const viewerRole = (session?.user as { role?: string } | undefined)?.role ?? ""
  const canChangeAdminOnly = viewerRole === "admin" || viewerRole === "superadmin"
  const [loaded, setLoaded] = useState<SettingsMap>({})
  const [settings, setSettings] = useState<SettingsMap>({})
  // Raw text of number inputs being edited, so "" never turns into 0.
  const [numberDrafts, setNumberDrafts] = useState<Record<string, string>>({})
  const [fieldErrors, setFieldErrors] = useState<Record<string, MtmSettingFieldError | { key: string; code: "required" }>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [policyPhotoMinimum, setPolicyPhotoMinimum] = useState(0)
  // Bumped after a save that changes how visit rules apply, so the rule
  // editor below remounts and reloads (its internals stay untouched).
  const [visitPolicyEditorKey, setVisitPolicyEditorKey] = useState(0)
  // The tile whose settings are open under its pair of blocks; one at a time.
  const [openTile, setOpenTile] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  // A link can name what to show: «?open=<tile>» opens that tile, and the old
  // «?tab=alerts» of the live map and the client list brings the block that
  // now holds those settings into view. Read once the page is on screen, from
  // the address itself: while a page reached by a link inside the application
  // is first drawn, the address is still the old page's.
  const [askedCategory, setAskedCategory] = useState<WallCategory | null>(null)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const tile = WALL_TILES.find((candidate) => candidate.id === params.get("open"))
    if (tile) setOpenTile(tile.id)
    const category = WALL_CATEGORY_OF_OLD_TAB[params.get("tab") ?? ""]
    if (category) setAskedCategory(category)
  }, [])
  const [implementerToolsOpened, setImplementerToolsOpened] = useState(false)
  // Loading and the leave warning must not re-run when the translator's
  // identity changes; they read the latest one through this ref.
  const tsRef = useRef(ts)
  tsRef.current = ts

  const loadSettings = useCallback(async (): Promise<boolean> => {
    try {
      const r = await fetch("/api/v1/mtm/settings", { cache: "no-store" })
      const body = await r.json().catch(() => null)
      if (!r.ok || !body?.success) {
        toast.error(tsRef.current("loadFailed"))
        return false
      }
      setLoaded(body.data)
      setSettings(body.data)
      setNumberDrafts({})
      setFieldErrors({})
      return true
    } catch {
      toast.error(tsRef.current("loadFailed"))
      return false
    }
  }, [])

  useEffect(() => {
    loadSettings().finally(() => setLoading(false))
  }, [loadSettings])

  // Active rules decide one warning: a rule's photo minimum above the
  // per-visit limit is capped at that limit. (The old «photo required» switch
  // and its «rules exist» warning are gone: the visit switches show that
  // setting and carry it into the rule their first press creates.)
  const loadVisitPolicies = useCallback(() => {
    fetch("/api/v1/mtm/visit-policies", { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => null)
        if (!r.ok || !body?.success) return
        const active = activePolicies(body.data?.policies)
        setPolicyPhotoMinimum(highestRequiredPhotoMinimum(active))
      })
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    loadVisitPolicies()
  }, [loadVisitPolicies])

  const changedKeys = useMemo(() => changedMtmSettingKeys(loaded, settings), [loaded, settings])
  const hasFieldErrors = Object.keys(fieldErrors).length > 0
  const dirty = changedKeys.length > 0 || hasFieldErrors

  // Warn before leaving with unsaved changes: reload/close, and in-app links.
  const dirtyRef = useRef(dirty)
  dirtyRef.current = dirty
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return
      event.preventDefault()
      event.returnValue = ""
    }
    const onLinkClick = (event: MouseEvent) => {
      if (!dirtyRef.current || event.defaultPrevented || event.button !== 0) return
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      if (!window.confirm(tsRef.current("unsavedLeaveConfirm"))) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    document.addEventListener("click", onLinkClick, true)
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload)
      document.removeEventListener("click", onLinkClick, true)
    }
  }, [])

  // Browser Back/Forward while dirty: a same-URL guard entry is pushed on top
  // of this page, so Back first lands on this very page (the router sees no
  // URL change) and we can ask. Confirm → step back once more for real;
  // cancel → re-arm the guard. Pushing an entry also drops the forward stack,
  // so Forward cannot leave unasked. When the page becomes clean again the
  // guard entry is popped. Programmatic router.push (command palette) is not
  // intercepted — beforeunload does not fire for it and Next has no hook.
  useEffect(() => {
    if (!dirty) return
    let leaving = false
    let guardOnTop = true
    const armGuard = () => {
      window.history.pushState({ ...(window.history.state ?? {}), mtmSettingsGuard: true }, "", window.location.href)
      guardOnTop = true
    }
    armGuard()
    const onPopState = () => {
      if (leaving) return
      guardOnTop = false
      if (window.confirm(tsRef.current("unsavedLeaveConfirm"))) {
        leaving = true
        window.history.back()
      } else {
        armGuard()
      }
    }
    window.addEventListener("popstate", onPopState)
    return () => {
      window.removeEventListener("popstate", onPopState)
      // Saved or cancelled while still on the page: remove our extra entry.
      // On unmount after a confirmed navigation dirtyRef is still true.
      if (guardOnTop && !leaving && !dirtyRef.current && window.history.state?.mtmSettingsGuard) {
        window.history.back()
      }
    }
  }, [dirty])

  // The attendance switch itself lives in Personnel → Settings (2026-10-15).
  const updateSetting = (key: string, value: SettingValue) => {
    setSettings((prev) => ({ ...prev, [key]: value }))
  }

  // A block that saves itself (the client card) reports what is now stored:
  // both copies take it, so this page's «unsaved» bar does not light up.
  const applySavedSettings = (changes: Record<string, unknown>) => {
    const saved = changes as SettingsMap
    setLoaded((prev) => ({ ...prev, ...saved }))
    setSettings((prev) => ({ ...prev, ...saved }))
  }

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const updateNumber = (key: string, text: string) => {
    setNumberDrafts((prev) => ({ ...prev, [key]: text }))
    const trimmed = text.trim()
    if (!trimmed) {
      // Keep the previous value; the field shows what is missing.
      setFieldErrors((prev) => ({ ...prev, [key]: { key, code: "required" } }))
      return
    }
    const parsed = Number(trimmed)
    const error = isMtmNumericSettingKey(key) ? validateMtmNumericSetting(key, parsed) : null
    if (error) {
      setFieldErrors((prev) => ({ ...prev, [key]: error }))
      return
    }
    clearFieldError(key)
    updateSetting(key, parsed)
  }

  const fieldErrorText = (key: string): string | null => {
    const error = fieldErrors[key]
    if (!error) return null
    if (error.code === "required") return ts("errRequired")
    const range = isMtmNumericSettingKey(key) ? MTM_SETTING_NUMBER_RANGES[key] : null
    if (error.code === MTM_SETTING_ERROR_CODES.outOfRange && range) return ts("errOutOfRange", { min: range.min, max: range.max })
    if (error.code === MTM_SETTING_ERROR_CODES.notInteger) return ts("errNotInteger")
    return ts("errInvalidType")
  }

  const handleCancel = () => {
    setSettings(loaded)
    setNumberDrafts({})
    setFieldErrors({})
  }

  const handleSave = async () => {
    if (hasFieldErrors) {
      openTileWithMistake(Object.keys(fieldErrors))
      toast.error(ts("saveInvalid"))
      return
    }
    if (changedKeys.length === 0) return
    // Only what this tab changed: a stale tab no longer overwrites another
    // tab's (or another administrator's) newer values for untouched keys.
    const changes = Object.fromEntries(changedKeys.map((key) => [key, settings[key]]))
    setSaving(true)
    try {
      const res = await fetch("/api/v1/mtm/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok) {
        const errors = Array.isArray(body?.errors) ? body.errors as MtmSettingFieldError[] : []
        if (errors.length > 0) {
          setFieldErrors((prev) => ({ ...prev, ...Object.fromEntries(errors.map((error) => [error.key, error])) }))
          openTileWithMistake(errors.map((error) => error.key))
          toast.error(ts("saveInvalid"))
        } else {
          toast.error(ts("saveFailed"))
        }
        return
      }
      toast.success(ts("savedToast"))
      const moduleSwitches: MtmNavOrgSettings = {}
      for (const key of NAV_ORG_SETTING_KEYS) {
        const value = changes[key]
        if (typeof value === "boolean") moduleSwitches[key] = value
      }
      if (Object.keys(moduleSwitches).length > 0) notifyMtmSettingsChanged(moduleSwitches)
      if ("visitPoliciesEnabled" in changes || "photoRequired" in changes) {
        loadVisitPolicies()
        setVisitPolicyEditorKey((value) => value + 1)
      }
      const ignoredKeys = Array.isArray(body?.data?.ignoredKeys) ? body.data.ignoredKeys as string[] : []
      if (ignoredKeys.length > 0) toast.warning(ts("ignoredAdminKeys", { count: ignoredKeys.length }))
      // Saved even if the reload below fails, so the bar stops saying "unsaved".
      setLoaded((prev) => ({ ...prev, ...changes }))
      // Show what the server now holds, including keys another tab changed.
      await loadSettings()
    } catch {
      toast.error(ts("saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  // Groups carry i18n KEYS — labels/hints resolved via ts() at render time.
  // Every key maps 1:1 to MTM_SETTING_DEFAULTS (the API whitelists to it).
  const settingGroups: SettingGroup[] = [
    {
      titleKey: "groupScheduling",
      icon: Clock3,
      items: [
        { key: "timezone", labelKey: "lblTimezone", hintKey: "hintTimezone", type: "timezone" },
        {
          key: "workdayAutoCloseEnabled", labelKey: "lblWorkdayAutoClose", hintKey: "hintWorkdayAutoClose", type: "boolean", adminOnly: true,
          thresholds: [{ key: "workdayAutoCloseHour", labelKey: "lblWorkdayAutoCloseHour", hintKey: "hintWorkdayAutoCloseHour", unitKey: "unitEveningHour" }],
        },
      ],
    },
    {
      titleKey: "groupSupport",
      icon: LifeBuoy,
      items: [
        { key: "supportEmail", labelKey: "lblSupportEmail", hintKey: "hintSupportEmail", type: "text" },
        { key: "supportPhone", labelKey: "lblSupportPhone", hintKey: "hintSupportPhone", type: "text" },
      ],
    },
    {
      // Whole-feature switches: hide a surface from menus and the agent app,
      // never delete data. Administrator-only, mirrored by the PUT guard.
      titleKey: "groupModules",
      icon: LayoutGrid,
      items: [
        { key: "fieldContactsEnabled", labelKey: "lblFieldContacts", hintKey: "hintFieldContacts", type: "boolean", adminOnly: true },
        { key: "pharmacyPromotionsEnabled", labelKey: "lblPharmacyPromotions", hintKey: "hintPharmacyPromotions", type: "boolean", adminOnly: true },
        { key: "planogramsEnabled", labelKey: "lblPlanograms", hintKey: "hintPlanograms", type: "boolean", adminOnly: true },
        { key: "merchandisingEnabled", labelKey: "lblMerchandising", hintKey: "hintMerchandising", type: "boolean", adminOnly: true },
      ],
    },
    {
      titleKey: "groupVisits",
      icon: Camera,
      items: [
        { key: "maxPhotosPerVisit", labelKey: "lblMaxPhotosPerVisit", hintKey: "hintMaxPhotos", type: "number", unitKey: "unitPhotos" },
        { key: "photoWatermarkEnabled", labelKey: "lblPhotoWatermark", hintKey: "hintPhotoWatermark", type: "boolean" },
      ],
    },
    {
      titleKey: "groupGeofence",
      icon: MapPin,
      items: [
        { key: "geofenceRadius", labelKey: "lblGeofenceRadius", hintKey: "hintGeofenceRadius", type: "number", unitKey: "unitMeters" },
        // Beside the radius it lifts, and changed by whoever may change the
        // radius: on «Access & permissions» alone it was out of reach of the
        // people who run the field module (owner's own account, 2026-10-08).
        { key: "agentCheckInOutsideZone", labelKey: "lblCheckInOutsideZone", hintKey: "hintCheckInOutsideZone", type: "boolean" },
      ],
    },
    {
      // One row per alert: the switch and the numbers it uses live together.
      titleKey: "groupAlerts",
      icon: BellRing,
      items: [
        {
          key: "alertLongBreak", labelKey: "lblAlertLongBreak", hintKey: "hintAlertLongBreak", type: "boolean",
          thresholds: [{ key: "autoCheckoutMinutes", labelKey: "lblAutoCheckoutMinutes", hintKey: "hintAutoCheckout", unitKey: "unitMinutes" }],
        },
        {
          // One stored key (alertOutOfZone) controls both alerts below.
          key: "alertOutOfZone", labelKey: "lblAlertOutOfZone", hintKey: "hintAlertOutOfZone", type: "boolean",
          notes: [
            { titleKey: "subOutOfZone", hintKey: "hintSubOutOfZone" },
            {
              titleKey: "subRouteDeviation",
              hintKey: "hintSubRouteDeviation",
              thresholds: [
                { key: "deviationThresholdMeters", labelKey: "lblDeviationThreshold", hintKey: "hintDeviationThreshold", unitKey: "unitMeters" },
                { key: "deviationAlertThrottleMinutes", labelKey: "lblDeviationThrottle", hintKey: "hintDeviationThrottle", unitKey: "unitMinutes" },
              ],
            },
          ],
        },
      ],
    },
    {
      titleKey: "groupLiveMap",
      icon: Radar,
      items: [
        { key: "lateAfterHour", labelKey: "lblLateAfterHour", hintKey: "hintLateAfterHour", type: "number", unitKey: "unitHour" },
        { key: "offlineThresholdSeconds", labelKey: "lblOfflineThreshold", hintKey: "hintOfflineThreshold", type: "number", unitKey: "unitSeconds" },
        // «Ссылка на местоположение» in an employee's card on the live map.
        // Changed by whoever may change the rest of this card, not by an
        // administrator alone: the account that runs the field module for a
        // client is a CRM manager (see agentCheckInOutsideZone above).
        { key: "locationShareLinksEnabled", labelKey: "lblLocationShareLinks", hintKey: "hintLocationShareLinks", type: "boolean" },
        // «Агент едет к вам» (src/lib/mtm/customer-eta-link.ts): the bot sends
        // the customer the agent has set off to. Off by default; the channel
        // is the company's choice (owner, 2026-11-02).
        {
          key: "customerEtaLinksEnabled", labelKey: "lblCustomerEtaLinks", hintKey: "hintCustomerEtaLinks", type: "boolean",
          choice: {
            key: "customerEtaLinkChannel",
            labelKey: "lblCustomerEtaLinkChannel",
            options: [
              { value: "sms", labelKey: "optChannelSms", hintKey: "hintCustomerEtaLinkChannelSms" },
              { value: "whatsapp", labelKey: "optChannelWhatsapp", hintKey: "hintCustomerEtaLinkChannelWhatsapp" },
            ],
          },
        },
      ],
    },
    {
      titleKey: "groupRoutePlanning",
      icon: Route,
      items: [
        { key: "routeAssignmentsEnabled", labelKey: "lblRouteAssignments", hintKey: "hintRouteAssignments", type: "boolean" },
        { key: "routeTravelEnabled", labelKey: "lblRouteTravel", hintKey: "hintRouteTravel", type: "boolean" },
        { key: "routeTravelNavigationEnabled", labelKey: "lblRouteTravelNavigation", hintKey: "hintRouteTravelNavigation", type: "boolean" },
        { key: "enforceWorkCalendarForRoutes", labelKey: "lblEnforceWorkCalendar", hintKey: "hintEnforceWorkCalendar", type: "boolean" },
      ],
    },
    {
      titleKey: "groupAgentCapabilities",
      icon: UserCog,
      items: [
        { key: "taskSelfCreate", labelKey: "lblTaskSelfCreate", hintKey: "hintTaskSelfCreate", type: "boolean" },
        { key: "taskSelfRecurring", labelKey: "lblTaskSelfRecurring", hintKey: "hintTaskSelfRecurring", type: "boolean" },
        { key: "teamScheduleVisibilityEnabled", labelKey: "lblTeamScheduleVisibility", hintKey: "hintTeamScheduleVisibility", type: "boolean" },
      ],
    },
    // Attendance reminders, «Закрыть день» approval and the checks of marks
    // live in Personnel → Settings (owner, 2026-10-18: «настройки, которые
    // относятся к учёту времени, перемести в настройки соответствующего
    // модуля»), like the attendance switch itself (2026-10-15).
    {
      // Set once when the module is rolled out and then left alone: the kill
      // switch of the visit rules and two switches about data, none of which
      // is something an agent does. They used to sit among the daily settings.
      titleKey: "groupRare",
      icon: Settings,
      items: [
        { key: "visitPoliciesEnabled", labelKey: "lblVisitPolicies", hintKey: "hintVisitPolicies", type: "boolean" },
        { key: "brandPotentialPerAgentEnabled", labelKey: "lblBrandPotentialPerAgent", hintKey: "hintBrandPotentialPerAgent", type: "boolean" },
        { key: "excelImportsEnabled", labelKey: "lblExcelImports", hintKey: "hintExcelImports", type: "boolean" },
      ],
    },
  ]

  // Technical GPS-history thresholds: collapsed, administrator-only (the PUT
  // drops them from anyone else, like the module switches).
  const advancedGroup: SettingGroup = {
    titleKey: "groupAdvanced",
    icon: Satellite,
    hintKey: "hintAdvanced",
    items: [
      { key: "gpsInterval", labelKey: "lblGpsInterval", hintKey: "hintGpsInterval", type: "number", unitKey: "unitSeconds", adminOnly: true },
      { key: "locationWindowMinutes", labelKey: "lblLocationWindow", hintKey: "hintLocationWindow", type: "number", unitKey: "unitMinutes", adminOnly: true },
      { key: "historyMaxAccuracyMeters", labelKey: "lblHistoryAccuracy", hintKey: "hintHistoryAccuracy", type: "number", unitKey: "unitMeters", adminOnly: true },
      { key: "historyStopRadiusMeters", labelKey: "lblHistoryStopRadius", hintKey: "hintHistoryStopRadius", type: "number", unitKey: "unitMeters", adminOnly: true },
      { key: "historyStopMinimumMinutes", labelKey: "lblHistoryStopMinimum", hintKey: "hintHistoryStopMinimum", type: "number", unitKey: "unitMinutes", adminOnly: true },
    ],
  }

  // A refused save opens the tile with the first mistake instead of
  // pointing at a field nobody can see.
  const openTileWithMistake = (keys: string[]) => {
    const tile = keys.map((key) => wallTileOfKey(key)).find((candidate): candidate is WallTile => Boolean(candidate))
    if (tile) setOpenTile(tile.id)
  }

  const stepNumber = (key: string, direction: 1 | -1) => {
    const stored = settings[key]
    if (typeof stored !== "number") return
    const range = isMtmNumericSettingKey(key) ? MTM_SETTING_NUMBER_RANGES[key] : undefined
    const step = NUMBER_STEP[key] ?? 1
    let next = stored + direction * step
    if (range) next = Math.min(range.max, Math.max(range.min, next))
    setNumberDrafts((prev) => {
      if (!(key in prev)) return prev
      const rest = { ...prev }
      delete rest[key]
      return rest
    })
    clearFieldError(key)
    updateSetting(key, next)
  }

  const renderNumber = (key: string, labelKey: string, unitKey: UnitKey, disabled = false) => {
    const error = fieldErrorText(key)
    const range = isMtmNumericSettingKey(key) ? MTM_SETTING_NUMBER_RANGES[key] : undefined
    const stored = settings[key]
    const value = key in numberDrafts ? numberDrafts[key] : (typeof stored === "number" ? String(stored) : "")
    return (
      <div className="flex shrink-0 flex-col items-end gap-1">
        <div className="flex items-center gap-1.5">
        {/* «−» and «+» move the number by a step a person thinks in (50 m,
            15 minutes), within the range the server accepts. */}
        <button
          type="button"
          data-crm-color-role="toggle"
          aria-label={`${ts(labelKey)}: ${ts("wall.stepDown")}`}
          disabled={disabled || (range !== undefined && typeof stored === "number" && stored <= range.min)}
          onClick={() => stepNumber(key, -1)}
          className="grid h-8 w-8 place-items-center rounded-lg border border-input bg-background text-foreground transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-40"
        ><Minus className="h-4 w-4" aria-hidden="true" /></button>
        <input
          type="number"
          inputMode="numeric"
          step={1}
          min={range?.min}
          max={range?.max}
          value={value}
          disabled={disabled}
          aria-label={ts("ariaNumber", { label: ts(labelKey), unit: ts(unitKey) })}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `mtm-setting-error-${key}` : undefined}
          onChange={(e) => updateNumber(key, e.target.value)}
          className={`h-8 w-20 rounded-lg border bg-background px-2 text-center text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${error ? "border-destructive" : "border-input"}`}
        />
        <button
          type="button"
          data-crm-color-role="toggle"
          aria-label={`${ts(labelKey)}: ${ts("wall.stepUp")}`}
          disabled={disabled || (range !== undefined && typeof stored === "number" && stored >= range.max)}
          onClick={() => stepNumber(key, 1)}
          className="grid h-8 w-8 place-items-center rounded-lg border border-input bg-background text-foreground transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-40"
        ><Plus className="h-4 w-4" aria-hidden="true" /></button>
        {/* The unit used to live only in the screen-reader label and in a
            «(м)» glued to some titles; a number without it is a guess. */}
        <span aria-hidden="true" className="min-w-8 text-xs text-muted-foreground">{ts(`${unitKey}Short`)}</span>
        </div>
        {error ? <span id={`mtm-setting-error-${key}`} role="alert" className="max-w-[12rem] text-right text-xs text-destructive">{error}</span> : null}
      </div>
    )
  }

  const renderSwitch = (item: SettingItem, disabled: boolean) => (
    <button data-crm-color-role="toggle"
      type="button"
      role="switch"
      aria-checked={!!settings[item.key]}
      aria-label={ts(item.labelKey)}
      disabled={disabled}
      onClick={() => updateSetting(item.key, !settings[item.key])}
      className={`relative inline-flex w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 h-6 ${settings[item.key] ? "bg-primary" : "bg-muted"}`}
    >
      <span className={`relative inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings[item.key] ? "translate-x-6" : "translate-x-1"}`} />
    </button>
  )

  const renderThresholds = (thresholds: Threshold[], disabled: boolean) => (
    <div className="space-y-2">
      {thresholds.map((threshold) => (
        <div key={threshold.key} className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:gap-4">
          <div className="min-w-0 pt-1 text-sm">
            {ts(threshold.labelKey)}
            {threshold.hintKey ? <div className="mt-0.5 text-xs text-muted-foreground">{ts(threshold.hintKey)}</div> : null}
          </div>
          {renderNumber(threshold.key, threshold.labelKey, threshold.unitKey, disabled)}
        </div>
      ))}
    </div>
  )

  // Thresholds show while their switch is on — or while one of them still
  // carries an error, so a blocked save never points at a hidden field.
  const showThresholds = (thresholds: Threshold[] | undefined, switchOn: boolean): thresholds is Threshold[] =>
    !!thresholds && (switchOn || thresholds.some((threshold) => threshold.key in fieldErrors))

  // `lockNote`: a switch that cannot be pressed says why. The advanced block
  // says it once for all of its rows instead.
  const renderItem = (item: SettingItem, lockNote = true) => {
    const disabled = item.adminOnly === true && !canChangeAdminOnly
    const switchOn = settings[item.key] === true
    return (
      <div key={item.key} data-setting-row={item.key} className="space-y-3">
        <div className={`flex items-start justify-between gap-4 ${item.type === "text" || item.type === "number" ? "flex-col sm:flex-row" : ""}`}>
          <div className="min-w-0">
            <div className="text-sm font-semibold">{ts(item.labelKey)}</div>
            <details className="group/how mt-0.5">
              <summary className="cursor-pointer list-none text-xs font-semibold text-primary">{ts("wall.how")}</summary>
              <div className="mt-1 text-xs text-muted-foreground">{ts(item.hintKey)}</div>
            </details>
            {disabled && lockNote ? (
              <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground" data-testid={`mtm-setting-locked-${item.key}`}>
                <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />{ts("adminOnlyNote")}
              </div>
            ) : null}
          </div>
          {item.type === "boolean" ? (
            renderSwitch(item, disabled)
          ) : item.type === "timezone" ? (
            <Select
              value={stringSettingValue(settings[item.key], "Asia/Baku")}
              onChange={(event) => updateSetting(item.key, event.target.value)}
              aria-label={ts(item.labelKey)}
              className="w-52 shrink-0"
            >
              {COMMON_TIMEZONES.map((timezone) => <option key={timezone} value={timezone}>{timezoneLabel(timezone, locale)}</option>)}
            </Select>
          ) : item.type === "text" ? (
            <Input
              value={stringSettingValue(settings[item.key], "")}
              onChange={(event) => updateSetting(item.key, event.target.value)}
              aria-label={ts(item.labelKey)}
              className="w-full shrink-0 sm:w-64"
              maxLength={item.key === "supportPhone" ? 100 : 200}
              type={item.key === "supportEmail" ? "email" : "tel"}
              autoComplete={item.key === "supportEmail" ? "email" : "tel"}
            />
          ) : (
            renderNumber(item.key, item.labelKey, item.unitKey ?? "unitMinutes", disabled)
          )}
        </div>
        {item.key === "maxPhotosPerVisit" && typeof settings.maxPhotosPerVisit === "number" && policyPhotoMinimum > settings.maxPhotosPerVisit ? (
          <div data-testid="max-photos-policy-warning" role="status" className="flex items-start gap-2 rounded-md border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-3 py-2 text-xs">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{ts("maxPhotosBelowPolicyMinimum")}</span>
          </div>
        ) : null}
        {showThresholds(item.thresholds, switchOn) ? (
          <div className="border-l-2 border-muted pl-3">{renderThresholds(item.thresholds, disabled)}</div>
        ) : null}
        {item.choice && switchOn ? (() => {
          const choice = item.choice
          const chosen = choice.options.find((option) => option.value === settings[choice.key]) ?? choice.options[0]
          // A choice of two is two cards with what each one needs, not a
          // dropdown (owner, 2026-12-20: «внутри всё так же запутанно»).
          return (
            <div className="space-y-2" data-setting-row={choice.key}>
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{ts(choice.labelKey)}</div>
              <div role="radiogroup" aria-label={ts(choice.labelKey)} className="grid gap-2 sm:grid-cols-2">
                {choice.options.map((option) => {
                  const on = option.value === chosen.value
                  return (
                    <button data-crm-color-role="toggle"
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      data-value={option.value}
                      disabled={disabled}
                      onClick={() => updateSetting(choice.key, option.value)}
                      className={`rounded-2xl border-2 bg-card p-3 text-left transition-all disabled:cursor-not-allowed disabled:opacity-60 ${on ? "border-primary ring-4 ring-primary/15" : "border-border hover:border-muted-foreground/40"}`}
                    >
                      <span className="block text-sm font-bold">{ts(option.labelKey)}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">{ts(option.hintKey)}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })() : null}
        {item.key === "customerEtaLinksEnabled" && switchOn ? (
          <CustomerEtaAgentChoice
            scope={settings.customerEtaAgentScope}
            agentIds={settings.customerEtaAgentIds}
            disabled={disabled}
            onScopeChange={(scope) => updateSetting("customerEtaAgentScope", scope)}
            onAgentIdsChange={(ids) => updateSetting("customerEtaAgentIds", ids)}
          />
        ) : null}
        {item.notes ? (
          <div className="space-y-3 border-l-2 border-muted pl-3">
            {item.notes.map((note) => (
              <div key={note.titleKey} className="space-y-2">
                <div>
                  <div className="text-xs font-semibold">{ts(note.titleKey)}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{ts(note.hintKey)}</div>
                </div>
                {showThresholds(note.thresholds, switchOn) ? renderThresholds(note.thresholds, disabled) : null}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    )
  }


  // ── The wall ────────────────────────────────────────────────────────────
  // Every setting row the page draws, by key, so a tile can draw its own.
  const itemByKey = new Map<string, SettingItem>()
  for (const group of [...settingGroups, advancedGroup]) for (const item of group.items) itemByKey.set(item.key, item)

  const num = (key: string) => (typeof settings[key] === "number" ? settings[key] as number : 0)
  const isOn = (key: string) => settings[key] === true
  const roleWords = (roles: unknown) => {
    const list = Array.isArray(roles) ? roles.filter((role): role is string => typeof role === "string") : []
    return list.map((role) => ts(`agentRequestRole_${role}`))
  }
  const supportContact = () => [stringSettingValue(settings.supportPhone, "").trim(), stringSettingValue(settings.supportEmail, "").trim()].filter(Boolean).join(", ")
  const zone = timezoneLabel(stringSettingValue(settings.timezone, "Asia/Baku"), locale)
  const hour = (value: number) => `${String(value).padStart(2, "0")}:00`
  const etaChannel = settings.customerEtaLinkChannel === "whatsapp" ? "WhatsApp" : "SMS"
  const listLength = (value: unknown) => (Array.isArray(value) ? value.length : 0)
  // «Sifariş qaydaları»: how many of the three rules are set to «Var» or «Məcburi».
  const orderRulesOn = ORDER_RULE_KEYS.filter((rule) => coerceOrderRuleLevel(settings[ORDER_RULE_SETTING[rule]]) !== "off").length

  /** The switch a tile carries on its face, if it has one. */
  const tileSwitchKey = (tile: WallTile): string | null => {
    if (tile.custom) return null
    const first = itemByKey.get(tile.keys[0])
    return first?.type === "boolean" ? first.key : null
  }

  /** What a tile says under its name: how it is set now. */
  const tileState = (tile: WallTile): { text: string; tone: "on" | "off" | "value" | "plain" } => {
    const switchKey = tileSwitchKey(tile)
    if (switchKey && !isOn(switchKey)) return { text: ts("wall.off"), tone: "off" }
    switch (tile.id) {
      case "geofence": return { text: ts("wall.s.geofence", { meters: num("geofenceRadius") }), tone: "value" }
      case "photos": return { text: ts("wall.s.photos", { count: num("maxPhotosPerVisit") }), tone: "value" }
      case "evaluation": return { text: ts("wall.s.evaluation", { count: listLength(settings.visitEvaluationQuestions) }), tone: "value" }
      case "longVisit": return { text: ts("wall.s.longVisit", { minutes: num("autoCheckoutMinutes") }), tone: "on" }
      case "wrongPlace": return { text: ts("wall.s.wrongPlace", { meters: num("deviationThresholdMeters") }), tone: "on" }
      case "requestRoles": return { text: roleWords(settings.agentRequestNotifyRoles).join(", "), tone: "value" }
      case "late": return { text: ts("wall.s.late", { time: hour(num("lateAfterHour")) }), tone: "value" }
      case "offline": return { text: ts("wall.s.offline", { seconds: num("offlineThresholdSeconds") }), tone: "value" }
      case "customerEta": return { text: etaChannel, tone: "on" }
      case "routeButtons": return { text: ts("wall.s.routeButtons", { count: listLength(settings.routeTargetTypes) }), tone: "value" }
      case "timezone": return { text: zone, tone: "value" }
      case "dayClose": return { text: ts("wall.s.dayClose", { hour: num("workdayAutoCloseHour") }), tone: "on" }
      case "support": return supportContact() ? { text: supportContact(), tone: "value" } : { text: ts("wall.s.supportEmpty"), tone: "off" }
      case "orderRules": return orderRulesOn ? { text: ts("wall.s.orderRules", { count: orderRulesOn }), tone: "on" } : { text: ts("wall.off"), tone: "off" }
      case "visitSteps": case "clientCard": case "gpsHistory": case "implementer": return { text: ts(`wall.s.${tile.id}`), tone: "plain" }
    }
    return switchKey ? { text: ts("wall.on"), tone: "on" } : { text: "", tone: "plain" }
  }

  /** «İndi: …» — what the tile's settings make happen, in a sentence. */
  const tileNow = (tile: WallTile) => {
    const switchKey = tileSwitchKey(tile)
    const bold = { b: (chunks: ReactNode) => <b className="font-semibold text-foreground">{chunks}</b> }
    const withNumbers = ["longVisit", "wrongPlace", "customerEta", "dayClose"]
    if (switchKey && withNumbers.includes(tile.id) && !isOn(switchKey)) return { off: true, text: ts("wall.nowOff") }
    const on = { on: String(switchKey ? isOn(switchKey) : false) }
    switch (tile.id) {
      case "geofence": return { text: ts.rich("wall.n.geofence", { ...bold, meters: num("geofenceRadius") }) }
      case "photos": return { text: ts.rich("wall.n.photos", { ...bold, count: num("maxPhotosPerVisit") }) }
      case "evaluation": return { text: ts.rich("wall.n.evaluation", { ...bold, count: listLength(settings.visitEvaluationQuestions) }) }
      case "longVisit": return { text: ts.rich("wall.n.longVisit", { ...bold, minutes: num("autoCheckoutMinutes") }) }
      case "wrongPlace": return { text: ts.rich("wall.n.wrongPlace", { ...bold, radius: num("geofenceRadius"), meters: num("deviationThresholdMeters"), minutes: num("deviationAlertThrottleMinutes") }) }
      case "requestRoles": return { text: ts.rich("wall.n.requestRoles", { ...bold, who: roleWords(settings.agentRequestNotifyRoles).join("; ") }) }
      case "late": return { text: ts.rich("wall.n.late", { ...bold, time: hour(num("lateAfterHour")) }) }
      case "offline": return { text: ts.rich("wall.n.offline", { ...bold, seconds: num("offlineThresholdSeconds") }) }
      case "customerEta": return { text: ts.rich("wall.n.customerEta", { ...bold, channel: etaChannel }) }
      case "routeButtons": return { text: ts.rich("wall.n.routeButtons", { ...bold, count: listLength(settings.routeTargetTypes) }) }
      case "timezone": return { text: ts.rich("wall.n.timezone", { ...bold, zone }) }
      case "dayClose": return { text: ts.rich("wall.n.dayClose", { ...bold, hour: num("workdayAutoCloseHour") }) }
      case "support": return { text: ts.rich("wall.n.support", { ...bold, filled: String(Boolean(supportContact())), contact: supportContact() }) }
      case "gpsHistory": return { text: ts.rich("wall.n.gpsHistory", { ...bold, minutes: num("historyStopMinimumMinutes") }) }
      case "outsideZone": case "watermark": case "shareLink": case "routeAssignments": case "routeTravel": case "routeNavigation":
      case "workCalendar": case "selfTasks": case "selfRecurring": case "teamSchedule": case "fieldContacts": case "promotions":
      case "planograms": case "merchandising": case "visitPolicies": case "brandPotential": case "excelImports":
        return { text: ts.rich(`wall.n.${tile.id}`, { ...bold, ...on }) }
    }
    return null
  }

  const visibleTiles = WALL_TILES.filter((tile) => !tile.adminOnlyTile || canChangeAdminOnly)
  const folded = foldSettingsText(query.trim())
  const matches = (tile: WallTile) => !folded || foldSettingsText(`${ts(`wall.t.${tile.id}`)} ${ts(`wall.w.${tile.id}`)} ${ts(`wall.cats.${tile.category}`)}`).includes(folded)
  const tileMark = (tile: WallTile): "mistake" | "unsaved" | null => {
    if (tile.keys.some((key) => key in fieldErrors)) return "mistake"
    if (tile.keys.some((key) => changedKeys.includes(key))) return "unsaved"
    return null
  }

  // The panel's little arrow points at the tile it belongs to.
  const panelRefs = useRef<Record<string, HTMLElement | null>>({})
  const tileRefs = useRef<Record<string, HTMLElement | null>>({})
  useLayoutEffect(() => {
    if (!openTile) return
    const panel = panelRefs.current[openTile]
    const tile = tileRefs.current[openTile]
    if (!panel || !tile) return
    const left = tile.getBoundingClientRect().left + tile.getBoundingClientRect().width / 2 - panel.getBoundingClientRect().left
    panel.style.setProperty("--caret", `${Math.max(24, left)}px`)
    panel.scrollIntoView?.({ behavior: "smooth", block: "nearest" })
    // A tile named by «?open=» is chosen while the page still loads and its
    // panel is not drawn yet: measure again once it is.
  }, [openTile, loading])
  useEffect(() => {
    if (openTile === "implementer") setImplementerToolsOpened(true)
  }, [openTile])
  const categoryRefs = useRef<Record<string, HTMLElement | null>>({})
  useEffect(() => {
    if (askedCategory && !loading) categoryRefs.current[askedCategory]?.scrollIntoView?.({ behavior: "smooth", block: "start" })
  }, [askedCategory, loading])

  const renderTile = (tile: WallTile) => {
    const state = tileState(tile)
    const switchKey = tileSwitchKey(tile)
    const item = switchKey ? itemByKey.get(switchKey) : undefined
    const locked = item?.adminOnly === true && !canChangeAdminOnly
    const open = openTile === tile.id
    const mark = tileMark(tile)
    const dim = Boolean(folded) && !matches(tile)
    return (
      <div
        key={tile.id}
        ref={(node) => { tileRefs.current[tile.id] = node }}
        data-wall-tile={tile.id}
        data-open={open ? "true" : "false"}
        className={`relative flex min-h-[78px] items-center gap-2 rounded-2xl border-2 pr-3 transition-all duration-200 ${open ? "border-primary bg-card ring-4 ring-primary/15" : "border-transparent bg-muted/60 hover:-translate-y-0.5 hover:border-border hover:bg-card hover:shadow-md"} ${dim ? "opacity-35" : ""}`}
      >
        <button
          type="button"
          data-crm-color-role="toggle"
          aria-expanded={open}
          aria-controls={`mtm-settings-panel-${tile.id}`}
          onClick={() => setOpenTile(open ? null : tile.id)}
          className="group/tile flex min-w-0 flex-1 items-center gap-2.5 rounded-2xl py-2.5 pl-2 text-left"
        >
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] bg-white shadow-[0_1px_2px_rgb(10_37_64/0.1),0_8px_16px_-8px_rgb(10_37_64/0.35)] transition-transform duration-300 group-hover/tile:-rotate-2 group-hover/tile:scale-105">
            <SettingsTileIcon name={tile.icon} size={34} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold leading-snug text-foreground [overflow-wrap:anywhere]">{ts(`wall.t.${tile.id}`)}</span>
            {state.text ? (
              <span data-testid={`mtm-tile-state-${tile.id}`} className={`mt-1 flex max-w-full items-start gap-1.5 text-xs font-semibold leading-snug ${state.tone === "on" ? "text-emerald-700 dark:text-emerald-400" : state.tone === "value" ? "text-orange-700 dark:text-orange-400" : "text-muted-foreground"}`}>
                <span aria-hidden="true" className={`mt-[5px] h-2 w-2 shrink-0 rounded-full ${state.tone === "on" ? "bg-emerald-500" : state.tone === "value" ? "bg-orange-500" : "bg-muted-foreground/40"}`} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{state.text}</span>
              </span>
            ) : null}
          </span>
          {tile.adminOnlyTile ? <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={ts("wall.adminOnlyTile")} /> : null}
          {switchKey ? null : <ChevronDown aria-hidden="true" className={`h-[18px] w-[18px] shrink-0 transition-transform duration-300 ${open ? "rotate-180 text-primary" : "text-muted-foreground"}`} />}
        </button>
        {switchKey ? (
          <Hint wrap={locked} text={locked ? ts("adminOnlyNote") : ts(`wall.t.${tile.id}`)}>
            <button data-crm-color-role="toggle"
              type="button"
              role="switch"
              data-tile-switch={switchKey}
              aria-checked={isOn(switchKey)}
              aria-label={ts(`wall.t.${tile.id}`)}
              disabled={locked}
              onClick={() => updateSetting(switchKey, !isOn(switchKey))}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${isOn(switchKey) ? "bg-primary" : "bg-muted-foreground/30"}`}
            >
              <span className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow transition-transform ${isOn(switchKey) ? "translate-x-[22px]" : "translate-x-[3px]"}`} />
            </button>
          </Hint>
        ) : null}
        {mark ? (
          <Hint text={ts(mark === "mistake" ? "wall.markMistake" : "wall.markChanged")}><span
            data-testid={`mtm-tile-mark-${tile.id}`}
            data-mark={mark}
            className={`absolute right-2 top-2 h-2.5 w-2.5 rounded-full ring-2 ring-card ${mark === "mistake" ? "bg-rose-500" : "bg-orange-500"}`}
          ><span className="sr-only">{ts(mark === "mistake" ? "wall.markMistake" : "wall.markChanged")}</span></span></Hint>
        ) : null}
      </div>
    )
  }

  const renderPanelBody = (tile: WallTile) => {
    switch (tile.custom) {
      case "visitSteps":
        return <VisitPolicySettings key={visitPolicyEditorKey} legacyPhotoRequired={loaded.photoRequired === true} />
      case "evaluation":
        return (
          <VisitEvaluationQuestionSettings
            value={settings.visitEvaluationQuestions}
            saved={loaded.visitEvaluationQuestions}
            onChange={(value) => updateSetting("visitEvaluationQuestions", value)}
          />
        )
      case "requestRoles":
        return (
          <AgentRequestNotifyRoles
            value={settings.agentRequestNotifyRoles}
            disabled={!canChangeAdminOnly}
            onChange={(roles) => updateSetting("agentRequestNotifyRoles", roles)}
          />
        )
      case "orderRules":
        return <AgentOrderRuleSettings settings={settings} disabled={false} onChange={(key, level) => updateSetting(key, level)} />
      case "routeButtons":
        return <RouteTargetTypeSettings value={settings.routeTargetTypes} onChange={(value) => updateSetting("routeTargetTypes", value)} />
      case "clientCard":
        // It describes field contacts and means nothing while those are off;
        // the stored values stay and return when contacts are switched back on.
        return settings.fieldContactsEnabled !== false ? (
          <ContactCardSettings
            requiredFields={loaded.contactRequiredFields}
            hiddenFields={loaded.contactHiddenFields}
            specialties={loaded.contactSpecialties}
            classes={loaded.contactClasses}
            onSaved={applySavedSettings}
          />
        ) : <p className="text-sm text-muted-foreground" data-testid="mtm-settings-clients-off">{ts("clientsOff")}</p>
      case "advanced":
        return (
          <div data-settings-group="groupAdvanced" className="space-y-4">
            <p className="text-xs text-muted-foreground">{ts("hintAdvanced")}</p>
            <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2">{advancedGroup.items.map((item) => renderItem(item, false))}</div>
          </div>
        )
      case "implementer":
        // Loaders of signed settings files — dictionaries, field sets,
        // coverage rules, KPI and scoring formulas. A person rolling the
        // system out uses them once; to anybody else they were five screens of
        // «JSON», «hash» and «snapshot». Not even loaded until opened.
        return (
          <div data-settings-group="groupImplementerTools" data-testid="mtm-settings-implementer-tools" className="space-y-3">
            <p className="max-w-3xl text-sm text-muted-foreground">{ts("hintImplementerTools")}</p>
            {implementerToolsOpened ? (
              <>
                <ContactDictionarySettings />
                <OrganizationAttributePackageSettings />
                <CoveragePolicyAdmin />
                <KpiPolicyAdmin />
                <ScoringFormulaSettings />
              </>
            ) : null}
          </div>
        )
    }
    const now = tileNow(tile)
    const items = tile.keys.map((key) => itemByKey.get(key)).filter((item): item is SettingItem => Boolean(item))
    return (
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-2xl bg-muted/50 p-4">{items.map((item) => renderItem(item))}</div>
        {now ? (
          <div
            data-testid={`mtm-tile-now-${tile.id}`}
            role="status"
            aria-live="polite"
            className={`flex items-start gap-3 rounded-2xl border p-4 text-sm leading-relaxed ${now.off ? "border-border bg-muted/50 text-muted-foreground" : "border-border border-l-4 border-l-orange-500 bg-card text-foreground"}`}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-muted"><Lightbulb className={`h-5 w-5 ${now.off ? "text-muted-foreground" : "text-orange-500"}`} aria-hidden="true" /></span>
            <span><b className="font-semibold">{ts("wall.now")}:</b> {now.text}</span>
          </div>
        ) : null}
      </div>
    )
  }

  const renderPanel = (tile: WallTile) => (
    <section
      key={tile.id}
      id={`mtm-settings-panel-${tile.id}`}
      ref={(node) => { panelRefs.current[tile.id] = node }}
      data-wall-panel={tile.id}
      hidden={openTile !== tile.id}
      aria-label={ts(`wall.t.${tile.id}`)}
      className="relative rounded-[20px] border border-border bg-card p-4 shadow-sm sm:p-5 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 lg:col-span-2 lg:px-7"
    >
      <span aria-hidden="true" className="absolute -top-2 h-4 w-4 -translate-x-1/2 rotate-45 rounded-tl border-l border-t border-border bg-card" style={{ left: "var(--caret, 12%)" }} />
      <div className="mb-4 flex items-start gap-3 border-b border-border pb-4 sm:items-center sm:gap-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-white shadow-[0_1px_2px_rgb(10_37_64/0.1),0_8px_16px_-8px_rgb(10_37_64/0.35)] sm:h-14 sm:w-14"><SettingsTileIcon name={tile.icon} size={34} /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-extrabold leading-tight text-foreground sm:text-xl">{ts(`wall.t.${tile.id}`)}</h3>
          <p className="text-sm text-muted-foreground">{ts(`wall.w.${tile.id}`)}</p>
        </div>
        <Button type="button" variant="outline" size="sm" className="shrink-0 px-2 sm:px-3" aria-label={ts("wall.close")} onClick={() => setOpenTile(null)} data-testid={`mtm-panel-close-${tile.id}`}>
          <X className="h-4 w-4 sm:mr-1" aria-hidden="true" /><span className="hidden sm:inline">{ts("wall.close")}</span>
        </Button>
      </div>
      {renderPanelBody(tile)}
    </section>
  )

  if (loading) return (
    <div className="space-y-6">
      <MtmPageHeader title={t("mtmSettings")} description={ts("subtitle")} help="mtm-settings" />
      <div className="animate-pulse grid gap-5 md:grid-cols-2">{[1, 2, 3, 4].map(i => <div key={i} className="h-64 bg-muted rounded-[20px]" />)}</div>
    </div>
  )

  const anyMatch = visibleTiles.some(matches)

  return (
    <div className="space-y-5">
      <MtmPageHeader title={t("mtmSettings")} description={ts("wall.hero")} help="mtm-settings"
        actions={canChangeAdminOnly ? <Button asChild variant="outline"><Link href="/mtm/setup" data-testid="mtm-settings-setup">{tSetup("title")}</Link></Button> : null} />

      {/* Search, as on «Bütün modullar»: «foto» keeps the photo tiles bright. */}
      <div className="relative max-w-2xl">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={ts("wall.search")}
          aria-label={ts("wall.searchLabel")}
          data-testid="mtm-settings-search"
          className="h-12 w-full rounded-2xl border-2 border-border bg-card pl-12 pr-24 text-[15px] outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/15"
        />
        {query ? (
          <Button type="button" variant="ghost" size="sm" className="absolute right-2 top-1/2 -translate-y-1/2" onClick={() => setQuery("")}>{ts("wall.clearSearch")}</Button>
        ) : null}
      </div>
      {folded && !anyMatch ? <p className="rounded-2xl bg-card p-6 text-center text-muted-foreground" data-testid="mtm-settings-search-none">{ts("wall.none")}</p> : null}

      {/* Blocks by subject, two to a row (owner, 2026-12-20: «как когда
          нажимаешь все модули»). Every panel stays mounted and is only hidden,
          so an unsaved change in one is still there after a look at another;
          the open one stands in a full row under its pair of blocks. */}
      {WALL_ROWS.map((row) => {
        const blocks = row.filter((category) => {
          const tiles = visibleTiles.filter((tile) => tile.category === category)
          return tiles.length > 0 && (!folded || tiles.some(matches))
        })
        const rowTiles = visibleTiles.filter((tile) => row.includes(tile.category))
        return (
          <div key={row.join("-")} className="grid gap-5 lg:grid-cols-2" data-wall-row={row.join(" ")}>
            {blocks.map((category) => {
              const tiles = visibleTiles.filter((tile) => tile.category === category)
              return (
                <section
                  key={category}
                  ref={(node) => { categoryRefs.current[category] = node }}
                  data-wall-category={category}
                  aria-label={ts(`wall.cats.${category}`)}
                  className={`min-w-0 rounded-[20px] border border-border bg-card p-5 shadow-sm ${blocks.length === 1 ? "lg:col-span-2" : ""} ${askedCategory === category ? "ring-4 ring-primary/20" : ""}`}
                >
                  <div className="mb-3.5 flex items-baseline justify-between gap-3">
                    <h2 className="text-lg font-extrabold text-foreground">{ts(`wall.cats.${category}`)}</h2>
                    <span className="whitespace-nowrap text-xs font-semibold text-muted-foreground">{ts("wall.count", { count: tiles.length })}</span>
                  </div>
                  <div className={`grid gap-2.5 sm:grid-cols-2 ${blocks.length === 1 ? "xl:grid-cols-3" : ""} [&>*:last-child:nth-child(odd)]:sm:col-span-2 ${blocks.length === 1 ? "[&>*:last-child:nth-child(odd)]:xl:col-span-1" : ""}`}>
                    {tiles.map(renderTile)}
                  </div>
                </section>
              )
            })}
            {rowTiles.map(renderPanel)}
          </div>
        )
      })}

      {/* Sticky save bar for the fields of the form. It is there only while
          there is something to save: appearing on the first change is what
          tells a person that this change waits for «Save». */}
      <div
        data-testid="mtm-settings-save-bar"
        hidden={!dirty && !saving}
        className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-card/95 px-4 py-2 shadow-lg backdrop-blur"
      >
        <span role="status" aria-live="polite" className={`text-sm ${dirty ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}>
          {dirty ? ts("dirtyIndicator") : ts("noChanges")}
        </span>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={handleCancel} disabled={!dirty || saving}>
            <RotateCcw className="h-4 w-4 mr-1" /> {ts("cancel")}
          </Button>
          <Button type="button" onClick={handleSave} disabled={!dirty || saving} size="sm">
            <Save className="h-4 w-4 mr-1" /> {saving ? ts("saving") : ts("save")}
          </Button>
        </div>
      </div>
    </div>
  )
}
