"use client"

/**
 * A contract's page that did not open says why, and never leaves the person on a dead end (audit 2026-12-05):
 * there is no such contract, it is not theirs to see, or it could not be read just now — each with the way
 * back to the list, and «Повторить» where trying again can help.
 */
import Link from "next/link"
import { useTranslations } from "next-intl"
import { ArrowLeft, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ContractLoadProblemKind } from "@/lib/clm/screen-refusals"

export function ContractLoadProblem({ kind, onRetry }: { kind: ContractLoadProblemKind; onRetry?: () => void }) {
  const t = useTranslations("contracts")
  const text = kind === "not_found" ? t("cardNotFound") : kind === "forbidden" ? t("cardNoAccess") : t("cardLoadError")
  return (
    <div className="mx-auto max-w-xl space-y-4 rounded-xl border bg-card p-6 text-center" data-testid={`contract-load-${kind}`}>
      <p role="alert" className="text-sm text-foreground">{text}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {kind === "error" && onRetry && (
          <Button onClick={onRetry} data-testid="contract-load-retry">
            <RefreshCw className="mr-1.5 h-4 w-4" /> {t("retry")}
          </Button>
        )}
        <Button asChild variant="outline">
          <Link href="/contracts" data-testid="contract-load-back">
            <ArrowLeft className="mr-1.5 h-4 w-4" /> {t("backToContracts")}
          </Link>
        </Button>
      </div>
    </div>
  )
}
