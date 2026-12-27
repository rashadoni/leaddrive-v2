"use client"

import { useEffect, useRef, useState } from "react"
import { COMPANY_CHECK_ENDPOINT, VOEN_LENGTH, voenDigits, type CompanyRefusal, type CompanyState } from "@/lib/access-gate/rules"

export type CompanyField = {
  voen: string
  type: (typed: string) => void
  /** What the registry said of the ten digits in the field; null — not ten digits yet, or being asked. */
  state: CompanyState | null
  asking: boolean
  /** The company's name: the registry's, or typed by hand while the registry does not answer. */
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
 */
export function useCompanyCheck(): CompanyField {
  const [voen, setVoen] = useState("")
  const [said, setSaid] = useState<{ voen: string; state: CompanyState; name: string | null } | null>(null)
  const [typed, setTyped] = useState("")
  const current = useRef("")
  current.current = voen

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
  const name = answer?.state === "active" ? answer.name ?? "" : typed
  return {
    voen,
    type: (value) => setVoen(voenDigits(value)),
    state: answer?.state ?? null,
    asking: voen.length === VOEN_LENGTH && !answer,
    name,
    typeName: setTyped,
    ready: answer?.state === "active" || (answer?.state === "unchecked" && typed.trim().length > 1),
    refuse: (code) => {
      if (code === "VOEN_NOT_FOUND") setSaid({ voen, state: "missing", name: null })
      if (code === "COMPANY_CLOSED") setSaid({ voen, state: "closed", name: null })
      if (code === "COMPANY_REQUIRED") setSaid({ voen, state: "unchecked", name: null })
    },
  }
}
