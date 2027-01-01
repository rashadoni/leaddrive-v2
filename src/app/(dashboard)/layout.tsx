"use client"

import { usePageBrand } from "@/components/brand-context"
import { menuAtAddress } from "@/lib/brand-menu"
import dynamic from "next/dynamic"
import { useMemo, useState, useEffect, useRef } from "react"
import { useSession } from "next-auth/react"
import { setClientRoleAccess } from "@/lib/role-access"
import { usePathname, useRouter } from "next/navigation"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { dashboardFont } from "@/lib/fonts/dashboard-font"
import { Sidebar } from "@/components/sidebar"
import { SupportMobileNavigation } from "@/components/support-mobile-navigation"
import { Header } from "@/components/header"
import { ThemeProvider } from "@/components/theme-provider"
import { CommandSearch } from "@/components/command-search"
import { AppLauncher } from "@/components/app-launcher"
import { LauncherPrefsProvider } from "@/contexts/launcher-prefs-context"
import { accessibleNavItems, isBoardsOnlyWorkspace, isNavItemEnabled, isNavPathRoleBlocked, matchNavItem } from "@/lib/nav-items"
import { useNavOrgContext } from "@/hooks/use-mtm-org-settings"
import { ModuleDisabled } from "@/components/module-disabled"
import { AiAssistantPanel } from "@/components/ai-assistant-panel"
import { VoiceOrb } from "@/components/ai/voice-orb"
import { ContentSearchBar } from "@/components/ai/content-search-bar"
import { MotionPage } from "@/components/ui/motion-page"
import { WallpaperProvider } from "@/contexts/wallpaper-context"
import { DashboardHeroProvider, useDashboardHero } from "@/contexts/dashboard-hero-context"
import { TicketBadgeProvider } from "@/contexts/ticket-badge-context"
import { DashboardWallpaper } from "@/components/dashboard-wallpaper"
import { TicketNotifier } from "@/components/ticket-notifier"
import { CrossTenantNotice } from "@/components/cross-tenant-notice"
import { VoipCallProvider } from "@/components/voip-call-provider"
import { ShellEventsProvider } from "@/components/shell-events-provider"
import { TourProvider } from "@/components/tour/tour-provider"
import { TourRenderer } from "@/components/tour/tour-renderer"
import { TooltipProvider } from "@/components/ui/tooltip"
import { HelpVideoLauncher } from "@/components/help/help-video-launcher"
import { HelpVideoFirstVisitPrompt } from "@/components/help/help-video-first-visit"
import { dashboardAssistantVisibility } from "@/lib/dashboard-assistant-visibility"
import { ReviewerWatermark } from "@/components/reviewer-watermark"
import { PlatformVisitStrip } from "@/components/platform-admin/visit-strip"
import { TrialStrip } from "@/components/trial/trial-chip"
import { CrmAppearanceProvider } from "@/components/ui/crm-appearance"
import { PageSkeleton } from "@/components/ui/page-skeleton"
import { WebVitalsReporter } from "@/components/web-vitals-reporter"

// Shows nothing and works only for a company with pharmacy promotions: it comes after the page.
const PharmacyPromotionOutboxSync = dynamic(() => import("@/components/mtm/pharmacy-promotion-outbox-sync").then((file) => file.PharmacyPromotionOutboxSync), { ssr: false })

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1 },
  },
})

function DashboardShell({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession()
  const pathname = usePathname()
  // The page scrolls inside <main>, not the window, so Next's scroll-to-top on
  // navigation never reached it: a link followed from a scrolled page opened
  // the next page at the same depth (owner's E2E test, 2026-10-17: «Dərc et»
  // on the MTM panel landed on /mtm/routes scrolled past the draft it named).
  // Only a new path resets it; a page changing its own query keeps its place.
  const mainRef = useRef<HTMLElement>(null)
  useEffect(() => { mainRef.current?.scrollTo?.({ top: 0 }) }, [pathname])
  const { heroCommandVisible } = useDashboardHero()
  const user = session?.user
  // The organization's own rights for its roles reach every checkPermission on
  // the page before any page renders (lib/role-access.ts): pages wait for the
  // session below, and the buttons must say what the server will allow.
  setClientRoleAccess(user?.roleAccess)
  const outboxSession = user as { id?: string; email?: string; organizationId?: string; role?: string } | undefined
  // Who the session belongs to. Stable for as long as the same person is
  // signed in — deliberately without `iat`, see pageIdentityKey below.
  const sessionIdentity = outboxSession
    ? `${outboxSession.organizationId ?? ""}:${outboxSession.id ?? outboxSession.email ?? ""}:${outboxSession.role ?? ""}`
    : ""
  // The outbox sync wants the token rotation too: it re-runs when the token is
  // re-issued, which is what tells it the credentials it drains with are fresh.
  const outboxSessionKey = outboxSession ? `${sessionIdentity}:${session?.iat ?? ""}` : ""
  // Carries organization menu switches (e.g. field contacts). The page guard
  // below uses isNavItemEnabled, which ignores them: a hidden page still opens
  // by URL and explains itself instead of claiming the module is disabled.
  const org = useNavOrgContext(user)
  const { brand, personnelOnly } = usePageBrand()
  const oneModule = useMemo(() => brand === "staffdrive"
    && new Set(menuAtAddress(accessibleNavItems(org), personnelOnly).map((item) => item.group).filter((group) => group !== "Settings")).size === 1, [brand, personnelOnly, org])
  const mtmSyncItem = matchNavItem("/mtm/promotions")
  const mtmSyncEnabled = Boolean(mtmSyncItem && isNavItemEnabled(org, mtmSyncItem))

  // Hydration watchdog: the sidebar/header skeleton is meant for the brief
  // (~200ms) useSession() hydration gap. But if /api/auth/session hangs or fails
  // (slow next-auth resolve — see [P2] session-flip), `user` stays undefined and
  // the skeleton would render FOREVER (recoverable only by F5). After 6s we stop
  // waiting and render the menu with whatever org context we have (fallback
  // modules) — a brief fallback menu beats a permanently stuck skeleton. Once the
  // session eventually resolves, `user` becomes truthy and the menu re-renders
  // with the real modules. status === "unauthenticated" also releases the gate
  // immediately (middleware will redirect; no point showing a skeleton).
  const [hydrationTimedOut, setHydrationTimedOut] = useState(false)
  useEffect(() => {
    if (user) return // hydrated — watchdog not needed
    const t = setTimeout(() => setHydrationTimedOut(true), 6000)
    return () => clearTimeout(t)
  }, [user])
  const sessionLoaded = !!user || status === "unauthenticated" || hydrationTimedOut

  // The KPI Arena (leaderboard) is a full-bleed bubble visualization — the
  // content-top AI search bar clashes with it, so hide it there.
  //
  // On the dashboard the hero owns a larger, contextual Da Vinci field, so the
  // shared bar would be a duplicate — but only while the hero is actually
  // showing it. Support pages retain the same search with compact spacing.
  const isDashboardHome = pathname === "/dashboard"
  const hideContentSearch =
    (isDashboardHome && heroCommandVisible) || pathname.startsWith("/leaderboard")
  const compactSupportSearch = [
    "/tickets",
    "/complaints",
    "/knowledge-base",
    "/support",
    "/settings/ticket-categories",
    "/settings/sla-policies",
    "/settings/entitlement-templates",
    "/settings/escalation",
    "/settings/macros",
    "/settings/portal-users",
  ].some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
  const [launcherOpen, setLauncherOpen] = useState(false)

  // Direct-URL guard: if the current section's module/feature isn't enabled for
  // this tenant, render a clean "not enabled" screen instead of the page (the
  // page never mounts, so its data fetches — which would 403 — don't fire). The
  // real boundary is the API (requireAuth → 403); this is the UX layer.
  // Gated on `session` so the guard never flashes before the session loads;
  // superadmin bypasses; unknown paths (no nav item) are never blocked.
  const role = (user as { role?: string } | undefined)?.role
  const navItem = matchNavItem(pathname)
  const moduleBlocked =
    !!session &&
    role !== "superadmin" &&
    !!navItem &&
    !navItem.pageUngated && // page whose access is enforced server-side by its API (e.g. channels) — don't hard-block
    !isNavItemEnabled(org, navItem)
  // The same guard for ROLE: an organization-settings page this person's role
  // cannot use. Without it a manager who reached /settings/users got the whole
  // page — colleagues listed, Edit / Reset password / Delete drawn — built on
  // requests the API was refusing.
  const roleBlocked = !!session && !moduleBlocked && isNavPathRoleBlocked(org, pathname)
  const pageBlocked = moduleBlocked || roleBlocked

  // Someone who was given the boards and nothing else: the CRM home is not
  // theirs, send it to the boards. The sidebar stays — its «Boards» section
  // lists their folders and boards (owner, 2026-11-08).
  const boardsOnly = !!session && sessionLoaded && isBoardsOnlyWorkspace(org)
  const router = useRouter()
  useEffect(() => {
    if (boardsOnly && (pathname === "/dashboard" || pathname === "/")) router.replace("/boards")
  }, [boardsOnly, pathname, router])

  // Page-fetch race fix (44 pages): child pages do raw `fetch()` in
  // `useEffect([session])`. If a page mounts BEFORE the session is authenticated,
  // its fetch races to a 401 (cookie not ready), the response isn't retried, and
  // the page renders empty until F5 (full reload → SSR has the cookie). Gate the
  // child pages on `status === "authenticated"` so every page's fetch starts with
  // a ready session. The 6s watchdog is the backstop: a hung/failing session still
  // renders the page eventually (its fetch may 401, but at least it's not a blank
  // shell forever). status === "unauthenticated" is left to middleware (redirect).
  // SessionProvider.update() briefly reports loading while retaining the user.
  // Keep mounted page state through that refresh; identity and access gates below
  // still reset or block the page when the user, organization or rights change.
  const childrenReady = status === "authenticated" || (status === "loading" && !!user) || hydrationTimedOut
  const {
    contentSearchVisible,
    showFloatingAiLauncher,
    showFloatingVoiceOrb,
  } = dashboardAssistantVisibility({
    pathname,
    childrenReady,
    moduleBlocked: pageBlocked,
    hideContentSearch,
    heroCommandVisible: isDashboardHome && heroCommandVisible,
  })

  return (
    <ThemeProvider>
      <CrmAppearanceProvider enabled>
      <WallpaperProvider>
        <QueryClientProvider client={queryClient}>
          <TicketBadgeProvider>
          <TourProvider>
          <ShellEventsProvider>
          <VoipCallProvider>
          <TooltipProvider delayDuration={200}>
          <LauncherPrefsProvider>
          <DashboardWallpaper />
          <ReviewerWatermark />
          <div className="relative z-[2] flex h-screen min-w-0">
            {/* Portal target for the voice control's status line: inside this
                stacking context so in-place dialogs (z-[60]) still cover it.
                See VoiceInlineStatus. Empty and zero-size; its child is fixed. */}
            <div id="dashboard-voice-status-layer" data-crm-workspace="" />
            {/* sessionLoaded: while useSession() is still hydrating, the
                sidebar shows a skeleton and the header shows shimmer
                placeholders — rendering the menu from a default org context
                here silently hid module groups (MTM/Finance) and showed a
                fake "User" identity (recurring bug report 2026-06-11). */}
            <Sidebar org={org} sessionLoaded={sessionLoaded} />
            <div data-crm-workspace="" className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <PlatformVisitStrip />
              <TrialStrip />
              <Header
                orgName={user?.organizationName}
                userName={user?.name ?? undefined}
                sessionLoaded={sessionLoaded}
                onOpenLauncher={() => setLauncherOpen(true)}
                oneModule={oneModule}
              />
              <main className={`font-dashboard relative flex-1 overflow-x-hidden overflow-y-auto bg-background p-3 sm:p-4 lg:p-8 ${dashboardFont.variable}`} data-crm-workspace="" ref={mainRef}>
                {!childrenReady ? (
                  <PageSkeleton />
                ) : pageBlocked ? (
                  <ModuleDisabled reason={roleBlocked ? "role" : "module"} />
                ) : (
                  <>
                    <SupportMobileNavigation org={org} pathname={pathname} />
                    {/* Prominent AI search — top of content (hidden on the
                        full-bleed KPI Arena) */}
                    {contentSearchVisible && <ContentSearchBar compact={compactSupportSearch} />}
                    {/* Section help video — an in-flow card at the top of the
                        content (never a floating overlay), so it doesn't cover
                        the work area. Expands into a modal on click. */}
                    <HelpVideoLauncher />
                    {/* First visit to a section with a video: offer it once (help-video-first-visit.tsx). */}
                    <HelpVideoFirstVisitPrompt />
                    {/* Keyed on WHO is signed in, never on the token.
                        This used to be `key={outboxSessionKey}`, which carries
                        `session.iat`. Every GET /api/auth/session re-signs the
                        JWT to refresh its expiry (@auth/core jwt.js setIssuedAt),
                        so the iat — and with it the key — changed on the second
                        session read that next-auth's SessionProvider fires on
                        mount all by itself: the first read broadcasts on a fresh
                        BroadcastChannel, the provider's own listener hears it and
                        refetches. So a second or two after every page became
                        interactive, React threw the whole subtree away and built
                        it again: open wizards closed, half-typed forms were
                        wiped, every page-level fetch ran twice.
                        Identity still resets the page — switching account must
                        not leave the previous one's state on screen. Token
                        rotation is not an identity change. */}
                    <MotionPage key={sessionIdentity} className="min-w-0 max-w-full">{children}</MotionPage>
                  </>
                )}
              </main>
              <CommandSearch />
              <AppLauncher
                org={org}
                open={launcherOpen}
                onOpenChange={setLauncherOpen}
                userName={user?.name}
                className={`font-dashboard ${dashboardFont.variable}`}
              />
              <div className={`font-dashboard contents ${dashboardFont.variable}`}>
                <AiAssistantPanel showFloatingLauncher={showFloatingAiLauncher} />
              </div>
              {/* The voice orb renders nothing unless the pilot gate allows
                  this user. MTM moves its control into the in-flow AI bar so
                  it cannot intercept bottom/sticky operational actions. */}
              <VoiceOrb
                showFloatingLauncher={showFloatingVoiceOrb}
                inlineLauncherAvailable={contentSearchVisible}
              />
            </div>
            {/* Where a card's «Müzakirə» stands: beside the page, which gives way to it, or over the page
                when they do not both fit (components/discussions/record-discussion.tsx). Empty otherwise. */}
            <div id="dashboard-side-panel" data-crm-workspace="" className={`font-dashboard flex-none ${dashboardFont.variable}`} />
          </div>
          <TourRenderer />
          <TicketNotifier />
          <CrossTenantNotice />
          <WebVitalsReporter />
          {status === "authenticated" && mtmSyncEnabled ? <PharmacyPromotionOutboxSync sessionKey={outboxSessionKey} /> : null}
          </LauncherPrefsProvider>
          </TooltipProvider>
          </VoipCallProvider>
          </ShellEventsProvider>
          </TourProvider>
          </TicketBadgeProvider>
        </QueryClientProvider>
      </WallpaperProvider>
      </CrmAppearanceProvider>
    </ThemeProvider>
  )
}

/**
 * The hero provider sits above the shell because the shell reads it: the
 * dashboard page reports whether its Da Vinci field is on screen, and the
 * shell decides from that whether a second entry point to the same assistant
 * is worth rendering.
 */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <DashboardHeroProvider>
      <DashboardShell>{children}</DashboardShell>
    </DashboardHeroProvider>
  )
}
