import { getRequestConfig } from "next-intl/server"
import { headers } from "next/headers"
import { defaultLocale, locales, type Locale } from "./routing"

/**
 * The language of a page nobody has chosen one for: no `?lang=` the proxy
 * honours and no `NEXT_LOCALE` cookie. A booking link belongs to an
 * organization, so it opens in that organization's language; every other page
 * opens in the application default. Loaded only for those links: this file runs
 * for every page, and theirs is the only one that has to ask the database.
 */
async function unchosenLocale(pathname: string | null): Promise<Locale> {
  if (!pathname?.startsWith("/book/")) return defaultLocale
  const { bookingLinkLocale } = await import("@/lib/booking/link-locale")
  return (await bookingLinkLocale(pathname)) ?? defaultLocale
}

export default getRequestConfig(async () => {
  const headersList = await headers()
  // The proxy names the language the reader chose, and the page it was asked for.
  const chosen = headersList.get("x-locale")
  const locale = locales.includes(chosen as Locale)
    ? chosen as Locale
    : await unchosenLocale(headersList.get("x-request-pathname"))

  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
    onError(error) {
      if (error.code === "MISSING_MESSAGE") return
      console.error(error)
    },
    getMessageFallback({ key, namespace }) {
      return namespace ? `${namespace}.${key}` : key
    },
  }
})
