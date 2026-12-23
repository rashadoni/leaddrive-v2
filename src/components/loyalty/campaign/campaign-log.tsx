"use client"

/** Who did what in a campaign, newest first; nothing here is ever removed. */
import { useTranslations } from "next-intl"
import { Check, CheckCheck, Flag, Gift, History, Pause, Pencil, Play, Plus, Send, Swords, Undo2, X, type LucideIcon } from "lucide-react"
import { IconTile, type Tint } from "@/components/loyalty/guided/guided"
import type { CampaignState } from "@/lib/loyalty/campaign/admin"
import { useChangeText } from "./campaign-overview"
import { Block, momentText } from "./campaign-parts"

const LOOK: Record<string, { icon: LucideIcon; tint: Tint }> = {
  create: { icon: Plus, tint: "stone" },
  update: { icon: Pencil, tint: "stone" },
  start: { icon: Play, tint: "green" },
  resume: { icon: Play, tint: "green" },
  pause: { icon: Pause, tint: "amber" },
  finish: { icon: Flag, tint: "stone" },
  propose: { icon: Send, tint: "amber" },
  approve_change: { icon: CheckCheck, tint: "green" },
  withdraw_change: { icon: Undo2, tint: "stone" },
  approve_receipt: { icon: Check, tint: "green" },
  reject_receipt: { icon: X, tint: "rose" },
  prize_won: { icon: Gift, tint: "orange" },
  hand_prize: { icon: Gift, tint: "green" },
  mark_rival: { icon: Swords, tint: "teal" },
  unmark_rival: { icon: Undo2, tint: "stone" },
}

export function CampaignLog({ log }: { log: CampaignState["log"] }) {
  const t = useTranslations("slice2.loyaltyCampaigns")
  const changeText = useChangeText()
  if (log.length === 0) return null
  return (
    <Block title={t("log.title")} hint={t("log.hint")} testId="campaign-log">
      <ul className="space-y-3 text-sm">
        {log.map((row, index) => {
          const look = LOOK[row.action] ?? { icon: History, tint: "stone" as const }
          return (
            <li key={index} className="flex items-start gap-3">
              <IconTile icon={look.icon} tint={look.tint} size="sm" />
              <div className="min-w-0 flex-1 leading-5">
                <p>
                  <b className="font-semibold">{row.who ?? t("log.system")}</b>{" · "}{t.has(`log.${row.action}`) ? t(`log.${row.action}`) : row.action}
                  {typeof row.detail?.prize === "string" ? ` — ${row.detail.prize}` : ""}
                  {typeof row.detail?.rival === "string" ? ` — ${row.detail.rival}` : ""}
                  {typeof row.detail?.reason === "string" ? ` — ${t(`reasons.${row.detail.reason}`)}` : ""}
                </p>
                {Array.isArray(row.detail?.changes) && <p className="text-muted-foreground">{(row.detail.changes as Parameters<typeof changeText>[0][]).map(changeText).join("; ")}</p>}
              </div>
              <span className="shrink-0 tabular-nums text-muted-foreground">{momentText(row.at)}</span>
            </li>
          )
        })}
      </ul>
    </Block>
  )
}
