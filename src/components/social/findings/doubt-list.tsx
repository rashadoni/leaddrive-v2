"use client"

/** «Əmin deyilik»: the search is not sure the record is about the brand, and a person says. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ExternalLink, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { sendJson, useMoments } from "@/components/person-card/kit"
import { PlaceSign, usePlaceName } from "./place"

export interface Doubt {
  id: string
  platform: string
  text: string | null
  openUrl: string | null
  publishedAt: string | null
  createdAt: string
  subjects: Array<{ id: string; name: string | null }>
  suggestedSubjectId: string | null
}

export function DoubtCard({ doubt, mayDecide, onDecided }: { doubt: Doubt; mayDecide: boolean; onDecided: (id: string) => void }) {
  const t = useTranslations("socialFindings")
  const placeName = usePlaceName()
  const { moment } = useMoments()
  const [busy, setBusy] = useState<string | null>(null)
  const brands = doubt.subjects.filter((subject) => subject.name)

  async function say(action: "accept" | "reject", subjectId?: string) {
    setBusy(subjectId ?? action)
    try {
      const answer = await sendJson(`/api/v1/social/ingest-envelopes/${encodeURIComponent(doubt.id)}/resolve`, "POST", { action, ...(subjectId ? { subjectId } : {}) })
      const status = (answer.data as { status?: string } | undefined)?.status
      toast.success(action === "reject" ? t("doubt.rejected") : status === "REPLAYED" || status === "ALREADY_ACCEPTED" ? t("doubt.accepted") : t("doubt.later"))
      onDecided(doubt.id)
    } catch { toast.error(t("doubt.failed")); setBusy(null) }
  }
  const yes = brands.length > 1 ? brands.slice(0, 5) : [brands[0] ?? { id: doubt.suggestedSubjectId ?? "", name: null }]
  return (
    <article data-testid="doubt" className="flex min-w-0 gap-4 rounded-2xl border bg-card p-4 sm:px-5">
      <PlaceSign place={doubt.platform} className="max-sm:hidden" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground"><span>{placeName(doubt.platform)}</span><span>{moment(doubt.publishedAt ?? doubt.createdAt)}</span>{brands.length > 0 && <span>{brands.map((brand) => brand.name).join(", ")}</span>}</p>
        <p className="line-clamp-6 max-w-[72ch] whitespace-pre-line text-base leading-relaxed [overflow-wrap:anywhere]">{doubt.text ?? t("doubt.noText")}</p>
        {doubt.openUrl && <a href={doubt.openUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 w-fit items-center gap-1.5 text-[15px] font-semibold text-orange-800 underline decoration-orange-300 underline-offset-4 dark:text-orange-300"><ExternalLink aria-hidden className="h-4 w-4" />{t("openPost")}</a>}
        {mayDecide && (
          <div className="flex flex-col gap-2 border-t pt-3">
            <b className="text-[15px] font-semibold">{t("doubt.ask")}</b>
            <div className="flex flex-wrap gap-2">
              {yes.map((brand) => <Button key={brand.id} disabled={busy !== null} onClick={() => void say("accept", brand.id || undefined)} className="h-11 text-[15px]">{busy === (brand.id || "accept") && <Loader2 className="animate-spin" />}{brands.length > 1 ? t("doubt.yesBrand", { name: brand.name ?? "" }) : t("doubt.yes")}</Button>)}
              <Button variant="outline" disabled={busy !== null} onClick={() => void say("reject")} className="h-11 text-[15px]">{busy === "reject" && <Loader2 className="animate-spin" />}{t("doubt.no")}</Button>
            </div>
          </div>
        )}
      </div>
    </article>
  )
}
