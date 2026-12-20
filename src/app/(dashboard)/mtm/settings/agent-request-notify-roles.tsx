"use client"

import { useTranslations } from "next-intl"
import { Checkbox } from "@/components/ui/checkbox"
import {
  coerceAgentRequestNotifyRoles,
  MTM_AGENT_REQUEST_NOTIFY_ROLES,
  type MtmAgentRequestNotifyRole,
} from "@/lib/mtm/agent-request-notify-roles"

/**
 * «Who is told of agents' requests» (owner, 2026-12-20: «чтоб я мог выбирать,
 * какой роли приходило; Саида хочет, чтоб ей приходило всё, а она админ»).
 * One tick per MTM role, each with the requests it is told of — the scope the
 * role decides in. The last tick cannot be taken away: with none, a request
 * would wait unseen. Saved with the page's own «Сохранить»; an administrator's
 * choice, like the module switches (the PUT drops it from anyone else).
 */
export function AgentRequestNotifyRoles({
  value,
  disabled,
  onChange,
}: {
  value: unknown
  disabled: boolean
  onChange: (roles: MtmAgentRequestNotifyRole[]) => void
}) {
  const ts = useTranslations("mtmSettingsPage")
  const chosen = coerceAgentRequestNotifyRoles(value)
  const toggle = (role: MtmAgentRequestNotifyRole, on: boolean) => {
    const next = on ? [...chosen, role] : chosen.filter((item) => item !== role)
    onChange(coerceAgentRequestNotifyRoles(next))
  }
  return (
    <section data-settings-group="groupAgentRequests" data-testid="mtm-agent-request-notify-roles" aria-label={ts("groupAgentRequests")}>
      {/* The panel around this block carries its title; the long explanation
          is under «Necə işləyir?» below. */}
      <div className="grid gap-3 lg:grid-cols-3">
        {MTM_AGENT_REQUEST_NOTIFY_ROLES.map((role) => {
          const on = chosen.includes(role)
          const last = on && chosen.length === 1
          const id = `mtm-agent-request-role-${role}`
          return (
            <label
              key={role}
              htmlFor={id}
              data-setting-row="agentRequestNotifyRoles"
              data-role={role}
              className={`flex items-start gap-3 rounded-2xl border-2 p-3 ${on ? "border-primary bg-card ring-4 ring-primary/15" : "border-border bg-card"} ${disabled || last ? "cursor-default" : "cursor-pointer"}`}
            >
              <Checkbox
                id={id}
                checked={on}
                disabled={disabled || last}
                onCheckedChange={(checked) => toggle(role, checked === true)}
                aria-describedby={`${id}-hint`}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{ts(`agentRequestRole_${role}`)}</span>
                <span id={`${id}-hint`} className="block text-xs text-muted-foreground">{ts(`agentRequestRole_${role}_hint`)}</span>
              </span>
            </label>
          )
        })}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        {disabled ? ts("agentRequestRolesAdminOnly") : ts("agentRequestRolesKeepOne")}
      </p>
      <details className="mt-3">
        <summary className="cursor-pointer list-none text-sm font-semibold text-primary">{ts("wall.how")}</summary>
        <p className="mt-1 text-sm text-muted-foreground">{ts("hintAgentRequests")}</p>
      </details>
    </section>
  )
}
