"use client"

import { useEffect, useRef, useState } from "react"
import { COMPANY_CHECK_ENDPOINT, VOEN_LENGTH, voenDigits, type CompanyRefusal, type CompanyState } from "@/lib/access-gate/rules"

export type CompanyField = {
  /** The visitor comes from abroad: no VÖEN, the company is named by hand. */
  abroad: boolean
  /** «My company is in Azerbaijan» and back. */
  setAbroad: (abroad: boolean) => void
  voen: string
  type: (typed: string) => void
  /** What the registry said of the ten digits in the field; null — not ten digits yet, or being asked. */
  state: CompanyState | null
  asking: boolean
  /** The company's name: the registry's, or typed by hand while the registry does not answer and from abroad. */
  name: string
  typeName: (typed: string) => void
  /** Good to go: the company is there, or the registry is silent and the name is typed. */
  ready: boolean
  /** The server's own refusal of this VÖEN, when it knew more than the page did. */
  refuse: (code: CompanyRefusal) => void
}

/**
 * The company of the demo and of the trial form: ten digits are asked about at once, without a button.
 * Only the answer to the digits that are in the field now counts — an earlier one that comes late does not.
 *
 * Whether there is a VÖEN to ask for is the server's word, so the form and the request agree: a page
 * drawn on the server passes it in, the others ask. No answer — the VÖEN is asked, as before.
 */
export function useCompanyCheck(known?: boolean): CompanyField {
  const [abroad, setAbroad] = useState(known ?? false)
  const chosen = useRef(known !== undefined)
  const [voen, setVoen] = useState("")
  const [said, setSaid] = useState<{ voen: string; state: CompanyState; name: string | null } | null>(null)
  const [typed, setTyped] = useState("")
  const current = useRef("")
  current.current = voen

  useEffect(() => {
    if (chosen.current) return
    void (async () => {
      const answer = await Promise.resolve(fetch(COMPANY_CHECK_ENDPOINT)).then((response) => (response.ok ? response.json() : null)).catch(() => null) as { voen?: boolean } | null
      // A person who has begun to type a VÖEN keeps the field.
      if (answer?.voen === false && !chosen.current && !current.current) setAbroad(true)
    })()
  }, [])

  useEffect(() => {
    if (voen.length !== VOEN_LENGTH || said?.voen === voen) return
    const asked = voen
    void (async () => {
      const answer = await fetch(COMPANY_CHECK_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voen: asked }) })
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null) as { state?: CompanyState; name?: string | null } | null
      if (current.current !== asked) return
      // The question did not get through: the name is typed by hand and the server asks again itself.
      setSaid({ voen: asked, state: answer?.state ?? "unchecked", name: answer?.name ?? null })
    })()
  }, [voen, said])

  const answer = said?.voen === voen ? said : null
  const name = !abroad && answer?.state === "active" ? answer.name ?? "" : typed
  return {
    abroad,
    setAbroad: (value) => {
      chosen.current = true
      setAbroad(value)
      if (value) setVoen("")
    },
    voen,
    type: (value) => setVoen(voenDigits(value)),
    state: answer?.state ?? null,
    asking: voen.length === VOEN_LENGTH && !answer,
    name,
    typeName: setTyped,
    ready: abroad ? typed.trim().length > 1 : answer?.state === "active" || (answer?.state === "unchecked" && typed.trim().length > 1),
    refuse: (code) => {
      // The server saw the visitor at home after all.
      if (code === "VOEN_REQUIRED") setAbroad(false)
      if (code === "VOEN_NOT_FOUND") setSaid({ voen, state: "missing", name: null })
      if (code === "COMPANY_CLOSED") setSaid({ voen, state: "closed", name: null })
      if (code === "COMPANY_REQUIRED") setSaid({ voen, state: "unchecked", name: null })
    },
  }
}
