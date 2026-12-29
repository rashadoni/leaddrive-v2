"use client"

/**
 * Nothing was read yet: what will be here and how it begins. The same steps open where the extension is not installed, and
 * the steps to renew it where it is an old one: the file is installed by hand and Chrome does not renew it.
 */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { Download, Play, Puzzle } from "lucide-react"
import { HERO, LIGHT, PANEL } from "@/components/invoices/board/kit"
import { Button } from "@/components/ui/button"
import { getHelpVideoForSlug, normalizeHelpVideoLocale } from "@/content/help/video-assets"
import { E_QAIME_EXTENSION_VERSION, E_QAIME_EXTENSION_ZIP } from "@/lib/finance/e-qaime-extension"
import { cn } from "@/lib/utils"

/** The file and Chrome's own way to add it; an old one is taken away first, or there would be two. */
const STEPS = { install: ["file", "mode", "folder", "enter"], renew: ["fileAgain", "remove", "folder", "reload"] } as const

/** The lesson that shows every step, Chrome's own pages included (owner 2026-12-29: «Да, снимай»). */
const LESSON = "finance-e-qaime-install"
const ACT = "inline-flex min-h-11 items-center gap-2 rounded-xl border px-4 text-[15px] font-semibold transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-[18px] [&_svg]:w-[18px]"

export function InstallSteps({ renew = false, onClose }: { renew?: boolean; onClose?: () => void }) {
  const t = useTranslations("eqaimeBoard.install")
  const lesson = getHelpVideoForSlug(LESSON, normalizeHelpVideoLocale(useLocale()))
  return (
    <section className={cn(PANEL, "grid gap-3.5 p-5")} data-testid={renew ? "renew-steps" : "install-steps"}>
      <header className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-[18px] font-bold tracking-tight">{t(renew ? "renewTitle" : "title")}</h2>{onClose && <button type="button" onClick={onClose} data-testid="install-close" className="min-h-10 rounded-lg px-2 text-[14.5px] font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("close")}</button>}</header>
      <ol className="grid gap-2.5">
        {STEPS[renew ? "renew" : "install"].map((id, index) => <li key={id} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 text-[15px] leading-snug"><i aria-hidden className="grid h-7 w-7 place-items-center rounded-full bg-orange-100 text-sm font-bold not-italic text-orange-900 dark:bg-orange-500/20 dark:text-orange-200">{index + 1}</i><span className="self-center">{t(`step.${id}`)}</span></li>)}
      </ol>
      <div className="flex flex-wrap gap-2.5">
        <a href={E_QAIME_EXTENSION_ZIP} download data-testid="install-get" className={ACT}><Download aria-hidden />{t("getFile")}</a>
        {lesson && <button type="button" data-testid="install-lesson" onClick={() => window.dispatchEvent(new CustomEvent("leaddrive:open-help-video", { detail: { slug: LESSON } }))} className={cn(ACT, "border-orange-200 bg-orange-50 text-orange-800 dark:border-orange-500/30 dark:bg-orange-500/15 dark:text-orange-200")}><Play aria-hidden />{t("lesson")}</button>}
      </div>
      <p className="text-[14px] leading-snug text-muted-foreground">{t("note")}</p>
    </section>
  )
}

/** One line over the page while this browser holds an older extension than the file; the steps open under it. */
export function OldExtension({ version }: { version: string }) {
  const t = useTranslations("eqaimeBoard.install")
  const [open, setOpen] = useState(false)
  return (
    <>
      <section className={cn(PANEL, "flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4")} data-testid="extension-old">
        <Puzzle aria-hidden className="h-6 w-6 shrink-0 text-orange-700 dark:text-orange-300" />
        <p className="min-w-0 flex-[1_1_260px] text-[15px] leading-snug"><b className="block font-semibold">{t("old")}</b><span className="text-muted-foreground">{t("oldText", { version, fresh: E_QAIME_EXTENSION_VERSION })}</span></p>
        {!open && <Button variant="outline" className="h-11 !rounded-xl text-[15px] max-[480px]:w-full" data-testid="extension-renew" onClick={() => setOpen(true)}>{t("renew")}</Button>}
      </section>
      {open && <InstallSteps renew onClose={() => setOpen(false)} />}
    </>
  )
}

export function FirstDay({ installed, canWrite, onInstall, onRead }: { installed: boolean; canWrite: boolean; onInstall: () => void; onRead: () => void }) {
  const t = useTranslations("eqaimeBoard.first")
  return (
    <section className={HERO} data-testid="first-day">
      <div className="grid justify-items-start gap-2 p-5 @[760px]:px-8 @[760px]:pb-6 @[760px]:pt-8">
        <h2 className="text-balance text-[27px] font-bold leading-[1.14] tracking-tight @[760px]:text-[32px]">{t("title")}</h2>
        <p className="max-w-[60ch] text-[#dcc9ba]">{t(canWrite ? "text" : "readOnly")}</p>
        {canWrite && <button type="button" className={cn(LIGHT, "mt-2 max-[480px]:w-full")} data-testid="first-go" onClick={installed ? onRead : onInstall}><Puzzle aria-hidden />{t(installed ? "read" : "install")}</button>}
      </div>
      <ol className="grid gap-3 px-4 pb-5 @[760px]:grid-cols-3 @[760px]:px-8 @[760px]:pb-8">
        {["extension", "enter", "come"].map((id, index) => (
          <li key={id} className="grid content-start gap-1.5 rounded-[18px] border border-white/15 bg-white/[0.07] px-[18px] py-4">
            <b className="flex items-center gap-2.5 text-[16.5px] font-semibold leading-snug"><i aria-hidden className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#ffe3cf] text-sm not-italic text-[#5a2003]">{index + 1}</i>{t(id)}</b>
            <span className="text-[14.5px] leading-relaxed text-[#dcc9ba]">{t(`${id}Text`)}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
