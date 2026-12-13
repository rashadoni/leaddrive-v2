"use client"

/** «Sənəd göndər»: the chosen PDF — several become one, in the order chosen — becomes a draft and its page opens. */
import { useCallback, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { fileProblemKey } from "@/components/signatures/shared"

export function useSignUpload(card: { companyId?: string; contactId?: string; dealId?: string } = {}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  /** Which of several files was not taken. */
  const [problemFile, setProblemFile] = useState<string | null>(null)
  const going = useRef(false)
  const { companyId, contactId, dealId } = card
  const upload = useCallback(
    async (chosen: FileList | File[] | null | undefined) => {
      const files = [...(chosen ?? [])]
      if (files.length === 0 || going.current) return
      going.current = true
      setBusy(true)
      setProblem(null)
      setProblemFile(null)
      try {
        const form = new FormData()
        for (const file of files) form.append("file", file)
        if (companyId) form.set("companyId", companyId)
        if (contactId) form.set("contactId", contactId)
        if (dealId) form.set("dealId", dealId)
        const res = await fetch("/api/v1/signatures", { method: "POST", body: form })
        const body = await res.json().catch(() => null)
        if (res.ok && body?.data?.id) {
          router.push(`/signatures/${body.data.id}`)
          return // the button stays busy until the page opens
        }
        if (files.length > 1 && typeof body?.file === "string") setProblemFile(body.file)
        setProblem(res.status === 413 ? "fileTooLarge" : fileProblemKey(body?.code))
      } catch {
        setProblem("uploadFailed")
      }
      going.current = false
      setBusy(false)
    },
    [router, companyId, contactId, dealId],
  )
  return { upload, busy, problem, problemFile }
}
