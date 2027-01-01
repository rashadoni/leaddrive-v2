"use client"

/**
 * Compact "?" trigger that opens the HelpDrawer for a given slug.
 *
 * Drop it next to any page header — it consolidates state ownership of
 * the drawer so consumers don't each re-implement `useState(false)`.
 *
 * Variants:
 *   icon  → 32×32 round ghost button with just the ? glyph (default)
 *   label → outlined button with "Help" text (use in main toolbars)
 *   quiet → the same word on a plain outlined button, for page headers that
 *           already have one filled action (MTM, owner 2026-10-31)
 */
import dynamic from "next/dynamic"
import { useState } from "react"
import { HelpCircle } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import type { HelpSlug } from "@/content/help/registry"

// Every page has this button and few people press it: the drawer brings the index of all the articles, so it comes with the press.
const HelpDrawer = dynamic(() => import("./help-drawer").then((file) => file.HelpDrawer), { ssr: false })

interface HelpButtonProps {
  slug: HelpSlug
  variant?: "icon" | "label" | "quiet"
  className?: string
  onOpenChange?: (open: boolean) => void
}

export function HelpButton({ slug, variant = "icon", className, onOpenChange }: HelpButtonProps) {
  const [open, setOpen] = useState(false)
  const [asked, setAsked] = useState(false)
  // `nav.help` lives in messages/{en,ru,az}.json — keep the key generic
  // so the same button label works across every feature page. All three
  // locales carry the key; missing-key would be a build-time i18n bug,
  // not a runtime concern → no fallback wrapper needed.
  const t = useTranslations("nav")
  const label = t("help")
  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setAsked(true)
    setOpen(nextOpen)
    onOpenChange?.(nextOpen)
  }

  const trigger =
    variant === "quiet" ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() => handleOpenChange(true)}
        className={`min-h-9 ${className ?? ""}`}
      >
        <HelpCircle className="h-4 w-4 mr-1.5" />
        {label}
      </Button>
    ) : variant === "label" ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() => handleOpenChange(true)}
        className={`border-orange-200 bg-orange-50/60 text-orange-800 hover:bg-orange-100 hover:text-orange-900 dark:border-orange-900/60 dark:bg-orange-950/20 dark:text-orange-300 dark:hover:bg-orange-950/40 ${className ?? ""}`}
      >
        <HelpCircle className="h-4 w-4 mr-1.5" />
        {label}
      </Button>
    ) : (
      // Brand-tinted "?" so help is noticeable next to a page title (was a
      // muted-grey ghost that blended into the header). Mirrors the primary
      // accent of the App Launcher button in the top header.
      <Button
        variant="ghost"
        size="icon"
        onClick={() => handleOpenChange(true)}
        aria-label={label}
        className={`h-8 w-8 rounded-full bg-orange-50 text-orange-800 ring-1 ring-orange-200 hover:bg-orange-100 hover:text-orange-900 transition-colors dark:bg-orange-950/30 dark:text-orange-300 dark:ring-orange-900/60 dark:hover:bg-orange-950/50 ${className ?? ""}`}
      >
        <HelpCircle className="h-4 w-4" />
      </Button>
    )

  return (
    <>
      {/* TooltipProvider is mounted globally in (dashboard)/layout.tsx — do
          NOT add a local one here. shadcn's Provider tracks a single
          delayDuration registry; nested instances would create flicker
          and double-mount the timer machinery. */}
      <Tooltip>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent side="bottom">
          <p className="text-xs">{label}</p>
        </TooltipContent>
      </Tooltip>

      {asked && <HelpDrawer slug={slug} open={open} onOpenChange={handleOpenChange} />}
    </>
  )
}
