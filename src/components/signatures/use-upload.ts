"use client"

/** «Sənəd göndər»: the chosen PDF becomes a draft and its page opens. */
import { useCallback, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { fileProblemKey } from "@/components/signatures/shared"

export function useSignUpload(card: { companyId?: string; contactId?: string; dealId?: string } = {}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const going = useRef(false)
  const { companyId, contactId, dealId } = card
  const upload = useCallback(
    async (file: File | null | undefined) => {
      if (!file || going.current) return
      going.current = true
      setBusy(true)
      setProblem(null)
      try {
        const form = new FormData()
        form.set("file", file)
        if (companyId) form.set("companyId", companyId)
        if (contactId) form.set("contactId", contactId)
        if (dealId) form.set("dealId", dealId)
        const res = await fetch("/api/v1/signatures", { method: "POST", body: form })
        const body = await res.json().catch(() => null)
        if (res.ok && body?.data?.id) {
          router.push(`/signatures/${body.data.id}`)
          return // the button stays busy until the page opens
        }
        setProblem(res.status === 413 ? "fileTooLarge" : fileProblemKey(body?.code))
      } catch {
        setProblem("uploadFailed")
      }
      going.current = false
      setBusy(false)
    },
    [router, companyId, contactId, dealId],
  )
  return { upload, busy, problem }
}
