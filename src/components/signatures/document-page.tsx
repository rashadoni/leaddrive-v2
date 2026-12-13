"use client"

/** One document of «İmzalar»: what may still be prepared is prepared, the rest is followed. */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DocumentPrepare } from "@/components/signatures/document-prepare"
import { DocumentStatus } from "@/components/signatures/document-status"
import type { SignDocumentView } from "@/components/signatures/types"

export function SignDocumentPage({ id }: { id: string }) {
  const t = useTranslations("signatures")
  const [doc, setDoc] = useState<SignDocumentView | null>(null)
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null)
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    try {
      const res = await fetch(`/api/v1/signatures/${encodeURIComponent(id)}`)
      const body = await res.json().catch(() => null)
      if (read !== reads.current) return
      if (!res.ok || !body?.data) return setProblem(res.status === 404 ? "missing" : "failed")
      setProblem(null)
      setDoc(body.data)
    } catch {
      if (read === reads.current) setProblem("failed")
    }
  }, [id])
  useEffect(() => { void load() }, [load])

  if (problem && !doc) {
    return (
      <div className="flex-1 p-10 text-center" data-testid={`signature-${problem}`}>
        <p className="text-muted-foreground">{t(problem === "missing" ? "documentMissing" : "loadFailed")}</p>
        <div className="mt-4 flex justify-center gap-2">
          {problem === "failed" && <Button type="button" variant="outline" onClick={() => void load()}>{t("retry")}</Button>}
          <Button asChild variant="outline"><Link href="/signatures">{t("toList")}</Link></Button>
        </div>
      </div>
    )
  }
  if (!doc) return <div className="flex flex-1 justify-center py-24"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
  // a document taken back and opened again is a new screen: its fields start from what is saved now
  return doc.may.edit ? <DocumentPrepare key={`${doc.id}-${doc.envelope?.id ?? "new"}`} doc={doc} onSent={load} /> : <DocumentStatus doc={doc} onChanged={load} />
}
