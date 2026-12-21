"use client"

import { CheckCircle2, MessageCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { COMMENTS_SCOPE_REQUESTED, IG_COMMENTS_SCOPE } from "@/lib/social/instagram-comments"

/**
 * «Şərhlər» under an Instagram account's row on the channels screen: whether comments under this
 * account's posts come into the CRM, and the one button that turns them on.
 *
 * Owner, 2026-12-08: Zeytun's employee had no way to switch comments on from the CRM. The «Qoş»
 * tile asks Instagram for Direct only — the comments permission is asked for by `?comments=1`,
 * which nobody types into an address bar. Until Meta approves the permission for every account
 * (COMMENTS_SCOPE_REQUESTED), only an account that accepted the app's tester invite can grant it;
 * the line says so, so a refusal from Instagram is not a surprise.
 *
 * The button reconnects THIS account (the callback updates the row by its Instagram id): the
 * conversations, its name and Direct stay as they are.
 */
type Locale = "az" | "ru" | "en"

const COPY: Record<Locale, { on: string; off: string; connect: string; testerHint: string; hint: string }> = {
  az: {
    on: "Şərhlər CRM-ə gəlir",
    off: "Şərhlər CRM-ə gəlmir",
    connect: "Şərhləri qoş",
    testerHint: "Əvvəlcə bu hesabda Instagram-da dəvəti qəbul edin: Settings → Apps and websites → Tester Invites → Accept. Sonra «Şərhləri qoş» basın, həmin hesaba girin və «Allow» seçin. Direct mesajları dəyişmir.",
    hint: "«Şərhləri qoş» basın, həmin hesaba girin və «Allow» seçin. Direct mesajları dəyişmir.",
  },
  ru: {
    on: "Комментарии приходят в CRM",
    off: "Комментарии не приходят в CRM",
    connect: "Подключить комментарии",
    testerHint: "Сначала примите приглашение в Instagram этого аккаунта: Settings → Apps and websites → Tester Invites → Accept. Потом нажмите «Подключить комментарии», войдите в этот аккаунт и выберите «Allow». Direct не меняется.",
    hint: "Нажмите «Подключить комментарии», войдите в этот аккаунт и выберите «Allow». Direct не меняется.",
  },
  en: {
    on: "Comments come into the CRM",
    off: "Comments do not come into the CRM",
    connect: "Connect comments",
    testerHint: "First accept the invite in this account's Instagram: Settings → Apps and websites → Tester Invites → Accept. Then press «Connect comments», sign in to this account and choose «Allow». Direct stays as it is.",
    hint: "Press «Connect comments», sign in to this account and choose «Allow». Direct stays as it is.",
  },
}

export function instagramCommentsGranted(settings: unknown): boolean {
  const s = settings && typeof settings === "object" && !Array.isArray(settings) ? settings as Record<string, unknown> : {}
  return Array.isArray(s.grantedScopes) && s.grantedScopes.includes(IG_COMMENTS_SCOPE)
}

export function instagramCommentsConnectHref(channelId: string): string {
  return `/api/v1/social/oauth/instagram/start?from=channels-instagram&channelId=${encodeURIComponent(channelId)}&comments=1`
}

export function InstagramCommentsLine({ channelId, settings, locale }: { channelId: string; settings: unknown; locale: string }) {
  const c = COPY[(locale === "ru" || locale === "en" ? locale : "az") as Locale]
  if (instagramCommentsGranted(settings)) {
    return (
      <p data-testid="instagram-comments-line" data-state="on" className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> {c.on}
      </p>
    )
  }
  return (
    <div data-testid="instagram-comments-line" data-state="off" className="mt-2 rounded-lg border border-dashed border-border bg-muted/40 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-foreground">
          <MessageCircle className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /> {c.off}
        </span>
        <Button asChild size="sm" className="h-7 px-3 text-xs">
          <a href={instagramCommentsConnectHref(channelId)} data-testid="instagram-comments-connect">{c.connect}</a>
        </Button>
      </div>
      <p className="mt-1.5 text-xs leading-5 text-muted-foreground">{COMMENTS_SCOPE_REQUESTED ? c.hint : c.testerHint}</p>
    </div>
  )
}
