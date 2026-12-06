"use client"

import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Loader2, UserPlus } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { LeadConversionBlocker } from "@/lib/inbox/lead-conversion-blockers"

/**
 * Who gets the lead made from an inbox conversation, and why the dialog's button is still off
 * (owner, 2026-12-06, on Fanumsec: nobody held the «Sales» role, the dialog said «add a seller
 * first», the button was grey and said nothing under the cursor).
 *
 *  - Sellers exist: the list as before, the least loaded one recommended.
 *  - No seller: the people who work here already and may work leads are offered instead, and
 *    nobody's role changes; an administrator can also give the «Sales» role to one of the others
 *    right here, after reading what that changes for the person.
 */

export type LeadAssigneeOption = {
  id: string
  name: string
  activeLeadCount: number
  recommended: boolean
  role?: string
}
export type LeadPromotionOption = { id: string; name: string; role: string }

function useRoleLabel() {
  const ts = useTranslations("settings")
  return (role: string) => (ts.has(`role_${role}` as never) ? ts(`role_${role}` as never) : role)
}

function AssigneeRows({ people, value, onChange, showRole }: {
  people: LeadAssigneeOption[]
  value: string
  onChange: (id: string) => void
  showRole: boolean
}) {
  const t = useTranslations("inboxV2")
  const roleLabel = useRoleLabel()
  return (
    <div className="space-y-2" role="radiogroup" aria-label={t("leadAssignmentTitle")}>
      {people.map((person) => (
        <button
          key={person.id}
          type="button"
          role="radio"
          aria-checked={value === person.id}
          data-lead-assignee={person.id}
          onClick={() => onChange(person.id)}
          className={cn(
            "flex w-full items-center justify-between gap-4 rounded-lg border px-4 py-3 text-left transition-colors",
            value === person.id ? "border-primary bg-primary/5 ring-1 ring-primary/20" : "hover:bg-muted/50",
          )}
        >
          <span>
            <span className="block text-sm font-medium">{person.name}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {showRole && person.role ? `${roleLabel(person.role)} · ` : ""}
              {t("leadAssignmentActiveCount", { count: person.activeLeadCount })}
            </span>
          </span>
          {person.recommended && !showRole ? (
            <Badge className="shrink-0">{t("leadAssignmentRecommended")}</Badge>
          ) : value === person.id ? (
            <Check className="h-4 w-4 shrink-0 text-primary" />
          ) : null}
        </button>
      ))}
    </div>
  )
}

export function LeadAssigneePicker({ candidates, standIns, promotable, value, onChange, onPromote }: {
  candidates: LeadAssigneeOption[]
  standIns: LeadAssigneeOption[]
  promotable: LeadPromotionOption[]
  value: string
  onChange: (id: string) => void
  /** Gives the person the «Sales» role; resolves once the lists have been read again. */
  onPromote: (person: LeadPromotionOption) => Promise<void>
}) {
  const t = useTranslations("inboxV2")
  const roleLabel = useRoleLabel()
  const [asking, setAsking] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)

  if (candidates.length > 0) {
    return (
      <div className="space-y-2 border-t pt-4" data-lead-assignees="sellers">
        <div>
          <h3 className="text-sm font-semibold">{t("leadAssignmentSellerTitle")}</h3>
          <p className="text-xs text-muted-foreground">{t("leadAssignmentSellerHint")}</p>
        </div>
        <AssigneeRows people={candidates} value={value} onChange={onChange} showRole={false} />
      </div>
    )
  }

  const promote = async (person: LeadPromotionOption) => {
    setSaving(person.id)
    try {
      await onPromote(person)
      setAsking(null)
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="space-y-4 border-t pt-4" data-lead-assignees="stand-ins">
      <div>
        <h3 className="text-sm font-semibold">{t("leadAssignmentNoSellersTitle")}</h3>
        <p className="text-xs text-muted-foreground">
          {standIns.length > 0 ? t("leadAssignmentStandInHint") : t("leadAssignmentNobodyHint")}
        </p>
      </div>
      {standIns.length > 0 ? (
        <AssigneeRows people={standIns} value={value} onChange={onChange} showRole />
      ) : null}
      {promotable.length > 0 ? (
        <div className="space-y-2" data-lead-promotable="">
          <div>
            <h4 className="text-sm font-medium">{t("leadAssignmentPromoteTitle")}</h4>
            <p className="text-xs text-muted-foreground">{t("leadAssignmentPromoteHint")}</p>
          </div>
          {promotable.map((person) => (
            <div key={person.id} className="rounded-lg border px-4 py-3" data-lead-promote={person.id}>
              <div className="flex items-center justify-between gap-4">
                <span>
                  <span className="block text-sm font-medium">{person.name}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{roleLabel(person.role)}</span>
                </span>
                {asking === person.id ? null : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={saving !== null}
                    onClick={() => setAsking(person.id)}
                  >
                    <UserPlus className="mr-2 h-3.5 w-3.5" />
                    {t("leadAssignmentPromoteAction")}
                  </Button>
                )}
              </div>
              {asking === person.id ? (
                <div className="mt-3 space-y-3 rounded-md bg-muted/40 p-3">
                  <p className="text-xs text-foreground">
                    {t("leadAssignmentPromoteConfirm", {
                      name: person.name,
                      from: roleLabel(person.role),
                      to: roleLabel("sales"),
                    })}
                  </p>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={saving !== null}
                      onClick={() => setAsking(null)}
                    >
                      {t("cancel")}
                    </Button>
                    <Button type="button" size="sm" disabled={saving !== null} onClick={() => promote(person)}>
                      {saving === person.id ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : null}
                      {t("leadAssignmentPromoteYes")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : standIns.length === 0 ? null : (
        <p className="text-xs text-muted-foreground">{t("leadAssignmentRoleWhere")}</p>
      )}
    </div>
  )
}

/** What is still missing, in words — beside the button and under the cursor. */
export function useLeadBlockerText() {
  const t = useTranslations("inboxV2")
  return (blockers: LeadConversionBlocker[]): string => {
    if (blockers.length === 0) return ""
    const parts = blockers.map((blocker) => t(`leadBlocker_${blocker}` as never))
    return t("leadBlockersLine", { missing: parts.join("; ") })
  }
}
