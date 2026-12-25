"use client"

/**
 * «Свои поля» as a card of a record's page — companies, contacts, leads (2026-12-13,
 * docs/module-plans/own-fields.md). The fields are read from `<api>/own-fields`, a save is
 * a PATCH of the record. Without any field the block is drawn only for the person who can
 * add the first one.
 */

import { useEffect, useState } from "react"
import { useTranslations } from "next-intl"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { NO_OWN_FIELDS, OwnFieldsPanel, readOwnFieldsAccess, readOwnFieldsSave, type OwnFieldsAccess } from "./own-fields-panel"

const orgHeader = (orgId: string | undefined): Record<string, string> => (orgId ? { "x-organization-id": orgId } : {})

/** The organisation's own fields of one kind of record, as this person may see them. */
export function useOwnFieldsAccess(api: string, orgId: string | undefined): OwnFieldsAccess {
  const [access, setAccess] = useState<OwnFieldsAccess>(NO_OWN_FIELDS)
  useEffect(() => {
    let alive = true
    fetch(`${api}/own-fields`, { headers: orgHeader(orgId) })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (alive) setAccess(readOwnFieldsAccess(json)) })
      .catch(() => { /* the card works without them */ })
    return () => { alive = false }
  }, [api, orgId])
  return access
}

export function OwnFieldsCard({ access, record, api, recordId, values, canWrite, orgId, wall = false, onSaved }: {
  access: OwnFieldsAccess
  record: "company" | "contact" | "lead"
  /** `/api/v1/contacts` — the record is `<api>/<recordId>`. */
  api: string
  recordId: string
  /** The record's stored `customFields`. */
  values: unknown
  canWrite: boolean
  orgId: string | undefined
  /** On a wall of widgets (the lead's card): the same panel and heading as its neighbours. */
  wall?: boolean
  onSaved: () => void
}) {
  const t = useTranslations("ownFields")
  if (access.fields.length === 0 && !access.mayDefine) return null
  return (
    <Card className={cn("border-none shadow-sm bg-card", wall && "rounded-[22px] shadow-[0_1px_2px_rgb(40_25_10/0.07),0_18px_34px_-26px_rgb(40_25_10/0.5)]")} data-own-fields-card={record}>
      <CardHeader className="pb-3">
        <CardTitle className={wall ? "text-lg font-bold" : "text-sm font-semibold text-muted-foreground uppercase tracking-wide"}>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <OwnFieldsPanel
          {...access}
          record={record}
          values={values}
          canWrite={canWrite}
          idPrefix={`${record}-own`}
          onSaved={onSaved}
          save={async (patch) => readOwnFieldsSave(await fetch(`${api}/${recordId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", ...orgHeader(orgId) },
            body: JSON.stringify({ customFields: patch }),
          }))}
        />
      </CardContent>
    </Card>
  )
}
