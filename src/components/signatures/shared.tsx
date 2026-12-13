"use client"

import { AlertCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import type { SignDocumentStatus, SignerState } from "@/lib/sign-docs/view"

/** The colour of a signer, the same at their card and at their places on the page. */
export const SIGNER_COLORS = ["#2f66b3", "#b1592c", "#2d7d5a", "#7c4fb0", "#a13a5e", "#4b6072", "#8a6a12", "#1f7a8c", "#5a5fc0", "#6b4a3a"] as const
export const signerColor = (number: number) => SIGNER_COLORS[(number - 1) % SIGNER_COLORS.length]

export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? (words[words.length - 1][0] ?? "") : "")).toLocaleUpperCase("az")
}

/** A person's own colour in a list, kept by their name. */
export function avatarColor(name: string): string {
  let sum = 0
  for (const char of name) sum = (sum * 31 + char.codePointAt(0)!) % 9973
  return SIGNER_COLORS[sum % SIGNER_COLORS.length]
}

export function Avatar({ name }: { name: string }) {
  return (
    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white" style={{ backgroundColor: avatarColor(name) }} aria-hidden>
      {initials(name)}
    </span>
  )
}

/** A state is a word in its colour: no pills. */
export const SIGNER_STATE_CLASS: Record<SignerState, string> = {
  signed: "text-green-700 dark:text-green-400",
  turn: "text-orange-700 dark:text-orange-400",
  viewed: "text-blue-700 dark:text-blue-400",
  not_delivered: "text-red-700 dark:text-red-400",
  declined: "text-red-700 dark:text-red-400",
  delivered: "text-muted-foreground",
  sent: "text-muted-foreground",
  waiting: "text-muted-foreground",
  expired: "text-muted-foreground",
}

export const STATUS_CLASS: Record<SignDocumentStatus, string> = {
  draft: "text-muted-foreground",
  waiting: "text-amber-700 dark:text-amber-400",
  signed: "text-green-700 dark:text-green-400",
  declined: "text-red-700 dark:text-red-400",
  recalled: "text-muted-foreground",
  expired: "text-red-700 dark:text-red-400",
}

export function StatusDot({ className, children }: { className: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-medium", className)}>
      <span className="h-2 w-2 shrink-0 rounded-full bg-current" aria-hidden />
      {children}
    </span>
  )
}

export function Problem({ text, testId }: { text: string; testId?: string }) {
  return (
    <p className="flex items-start gap-1 text-xs font-medium text-destructive" role="alert" data-testid={testId ?? "field-problem"}>
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  )
}

/** Why a file was not taken, as a key of the `signatures` messages. */
export function fileProblemKey(code: unknown): string {
  switch (code) {
    case "NOT_PDF": return "fileNotPdf"
    case "PASSWORD": return "filePassword"
    case "SIGNED": return "fileSigned"
    case "TOO_LARGE": return "fileTooLarge"
    case "TOO_MANY_PAGES": return "fileTooManyPages"
    case "TOO_MANY_FILES": return "fileTooMany"
    case "BROKEN": return "fileBroken"
    default: return "uploadFailed"
  }
}
