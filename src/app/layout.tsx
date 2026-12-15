import type { Metadata, Viewport } from "next"
import { headers } from "next/headers"
import type { AbstractIntlMessages } from "next-intl"
import { getLocale, getMessages, getTimeZone } from "next-intl/server"
import { IntlCatalogProvider } from "@/components/intl-catalog-provider"
import { Providers } from "@/components/providers"
import type { Locale } from "@/i18n/routing"
import { BASEMAP_PROVIDER_META, basemapProviderFromEnv, serializeBasemapProvider } from "@/lib/mtm/basemap-provider"
import { readSessionForDocument } from "@/lib/session-seed"
import { Toaster } from "sonner"
import "./globals.css"

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL ||
      process.env.NEXTAUTH_URL ||
      "https://app.leaddrivecrm.org",
  ),
  title: "LeadDrive CRM",
  description: "SaaS CRM for IT Outsourcing Companies",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48", type: "image/x-icon" },
      { url: "/favicon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "LeadDrive CRM",
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#001E3C",
}

const PUBLIC_AUTH_PATHS = new Set([
  "/login",
  "/forgot-password",
  "/reset-password",
  "/login/setup-2fa",
  "/login/verify-2fa",
])
const PUBLIC_PORTAL_PATHS = new Set([
  "/portal/login",
  "/portal/register",
  "/portal/set-password",
])
// «Ссылка на местоположение»: the page behind /share/location/<token> is
// opened by somebody with no account at all. The literal is the page's own
// path (LOCATION_SHARE_LINK_PAGE_PATH in src/lib/mtm/location-share-link.ts);
// a test keeps the two equal.
const PUBLIC_LOCATION_SHARE_LINK_PATH = "/share/location"
// The branch screen at an entrance (src/app/screen): a tablet with no account.
const PUBLIC_BRANCH_SCREEN_PATH = "/screen"

/**
 * Do not serialize the complete CRM catalog into unauthenticated auth/portal
 * hydration data. Besides increasing every public response, the full catalog
 * includes internal RBAC labels that have no place on a sign-in page.
 *
 * Every other page gets `null`: no messages in its HTML at all. The browser
 * loads the whole catalog of the page's language as a cached file of its own
 * (src/components/intl-catalog-provider.tsx) — writing it into every page
 * made the HTML of the home page 1.8 MB.
 */
function messagesForClient(
  pathname: string | null,
  messages: AbstractIntlMessages,
): AbstractIntlMessages | null {
  const normalizedPath = pathname?.replace(/\/+$/, "") || "/"
  if (PUBLIC_AUTH_PATHS.has(normalizedPath)) {
    return { auth: messages.auth } as AbstractIntlMessages
  }
  if (PUBLIC_PORTAL_PATHS.has(normalizedPath)) {
    return { portal: messages.portal } as AbstractIntlMessages
  }
  // A stranger's page gets the few sentences it shows and nothing else of the
  // catalog — which is every module's labels, a megabyte and a half of them.
  if (normalizedPath === PUBLIC_LOCATION_SHARE_LINK_PATH || normalizedPath.startsWith(`${PUBLIC_LOCATION_SHARE_LINK_PATH}/`)) {
    return { mtmLocationShareLink: messages.mtmLocationShareLink } as AbstractIntlMessages
  }
  if (normalizedPath === PUBLIC_BRANCH_SCREEN_PATH) {
    return { attendanceBranchScreen: messages.attendanceBranchScreen } as AbstractIntlMessages
  }
  return null
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const hdrs = await headers()
  // Who is signed in comes with the page: the browser used to ask for it after
  // the page had loaded, and every page waited for that answer before asking
  // for anything of its own (lib/session-seed.ts). Started here so the read
  // runs beside the catalog's; it never rejects.
  const sessionRead = readSessionForDocument(hdrs.get("x-request-pathname"))
  const locale = await getLocale()
  // next-intl's server provider used to fill this in by itself; the client
  // provider is told it, so dates on screen stay in the same zone.
  const timeZone = await getTimeZone()
  const messages = messagesForClient(
    hdrs.get("x-request-pathname"),
    await getMessages() as AbstractIntlMessages,
  )
  const nonce = hdrs.get("x-nonce") ?? undefined
  const session = await sessionRead
  // The organisation's currency travels with the page too: an amount whose record names no currency (a lead's
  // value, a forecast, a quota) is shown in it rather than in the build's dollar (lib/currency.ts).
  const sessionOrgId = (session?.user as { organizationId?: string } | undefined)?.organizationId
  // Loaded only with a session, like auth() in session-seed: the sign-in and portal pages never get this far.
  const orgCurrency = sessionOrgId
    ? await import("@/lib/org-default-currency").then((m) => m.readOrgCurrencyForDocument(sessionOrgId), () => null)
    : null
  // Whose tiles the maps fall back to, as the running deployment says it now
  // — read here, on the server, so that changing it needs no build
  // (src/lib/mtm/basemap-provider.ts). Nothing is written while no backup is named.
  const basemapProvider = serializeBasemapProvider(basemapProviderFromEnv())
  // Field UX audit 2026-09-05 (W-03): the document language drives screen
  // readers, hyphenation and spell-check, so it follows the request locale
  // (x-locale from the proxy, ru/az/en) instead of a hard-coded "en".
  //
  // translate="no" and the "notranslate" meta keep the browser's own page
  // translation off. Chrome translates by wrapping every text node in <font>
  // tags; React then removes a text node that is no longer where it left it
  // and the whole page falls into the error screen («Xəta baş verdi»,
  // NotFoundError on removeChild). Zeytun, 2026-12-07: a sales colleague could
  // not open /boards at all. The CRM is translated by its own language switch.

  return (
    <html lang={locale} translate="no" suppressHydrationWarning>
      <head>
        <meta name="google" content="notranslate" />
        {basemapProvider ? <meta name={BASEMAP_PROVIDER_META} content={basemapProvider} /> : null}
      </head>
      <body className="font-sans antialiased">
        {/* src/i18n/request.ts only ever answers with one of the locales. */}
        <IntlCatalogProvider locale={locale as Locale} timeZone={timeZone} messages={messages}>
          <Providers nonce={nonce} session={session} orgCurrency={orgCurrency}>{children}</Providers>
          {/* Below the 56-px header (header.tsx, h-14): a pop-up must never sit
              on the bell or the profile it is about (Zeytun, 2026-12-03). */}
          <Toaster richColors position="top-right" offset={{ top: 64 }} mobileOffset={{ top: 64 }} />
        </IntlCatalogProvider>
      </body>
    </html>
  )
}
