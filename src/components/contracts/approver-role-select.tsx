"use client"

/**
 * Who decides a stage of approval: one of the CRM's own roles, picked by its name (owner 2026-12-02; audit
 * 2026-12-05). The field used to be free text — «director», «юрист» — and a role nobody in the CRM carries
 * can be decided by an administrator only, which the window never said. An empty choice stays what it was:
 * the stage is for any manager. A value saved earlier that is no CRM role is shown as written.
 */
import { useTranslations } from "next-intl"
import { APPROVER_ROLES, approverRoleLabelKey } from "@/lib/clm/screen-refusals"

export function ApproverRoleSelect({
  id,
  value,
  onChange,
  className = "h-8 w-full rounded border border-input bg-card px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20",
}: {
  id?: string
  value: string
  onChange: (role: string) => void
  className?: string
}) {
  const t = useTranslations("contracts")
  const known = (APPROVER_ROLES as readonly string[]).includes(value)
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={className} data-testid="approver-role">
      <option value="">{t("approvalAnyManager")}</option>
      {APPROVER_ROLES.map((role) => (
        <option key={role} value={role}>
          {t(approverRoleLabelKey(role) as never)}
        </option>
      ))}
      {value && !known && <option value={value}>{value}</option>}
    </select>
  )
}
