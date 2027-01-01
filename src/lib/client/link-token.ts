"use client"

import { useEffect, useState } from "react"

/** Letters sent before 2027-01-02 have the token after «?». It is moved at once, or every next request would carry it to the server as the page it came from. */
function tokenOfLink(): string | null {
  const old = new URLSearchParams(window.location.search).get("token")
  if (old) window.history.replaceState(null, "", `${window.location.pathname}#token=${encodeURIComponent(old)}`)
  return old ?? new URLSearchParams(window.location.hash.slice(1)).get("token")
}

/**
 * The token of a one-time link that sets a password. It stands after «#», which a browser never sends, so the server's log
 * does not hold it. `undefined` until the page is in the browser, `null` when the link has none.
 */
export function useLinkToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is known in the browser only
    setToken(tokenOfLink())
    // Another link pasted into this tab changes only the part after «#», and the browser does not load the page again.
    const reopen = () => window.location.reload()
    window.addEventListener("hashchange", reopen)
    return () => window.removeEventListener("hashchange", reopen)
  }, [])
  return token
}
