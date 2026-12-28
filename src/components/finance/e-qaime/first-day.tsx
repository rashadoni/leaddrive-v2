"use client"

/** Nothing was read yet: what will be here and how it begins. The same steps open where the extension is not installed. */
import { useTranslations } from "next-intl"
import { Download, Puzzle } from "lucide-react"
import { HERO, LIGHT, PANEL } from "@/components/invoices/board/kit"
import { cn } from "@/lib/utils"
import { E_QAIME_EXTENSION_ZIP, E_QAIME_STORE_URL } from "./kit"

/** From the store it is one press; until the extension is there — the file and Chrome's own way to add it. */
const STEPS = E_QAIME_STORE_URL ? ["store", "enter"] : ["file", "mode", "folder", "enter"]

export function InstallSteps({ onClose }: { onClose?: () => void }) {
  const t = useTranslations("eqaimeBoard.install")
  return (
    <section className={cn(PANEL, "grid gap-3.5 p-5")} data-testid="install-steps">
      <header className="flex flex-wrap items-center gap-3"><h2 className="mr-auto text-[18px] font-bold tracking-tight">{t("title")}</h2>{onClose && <button type="button" onClick={onClose} className="min-h-10 rounded-lg px-2 text-[14.5px] font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{t("close")}</button>}</header>
      <ol className="grid gap-2.5">
        {STEPS.map((id, index) => <li key={id} className="grid grid-cols-[28px_minmax(0,1fr)] gap-x-3 text-[15px] leading-snug"><i aria-hidden className="grid h-7 w-7 place-items-center rounded-full bg-orange-100 text-sm font-bold not-italic text-orange-900 dark:bg-orange-500/20 dark:text-orange-200">{index + 1}</i><span className="self-center">{t(`step.${id}`)}</span></li>)}
      </ol>
      <a href={E_QAIME_STORE_URL ?? E_QAIME_EXTENSION_ZIP} {...(E_QAIME_STORE_URL ? { target: "_blank", rel: "noopener noreferrer" } : { download: true })} data-testid="install-get" className="inline-flex min-h-11 items-center gap-2 justify-self-start rounded-xl border px-4 text-[15px] font-semibold transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:h-[18px] [&_svg]:w-[18px]">{E_QAIME_STORE_URL ? <Puzzle aria-hidden /> : <Download aria-hidden />}{t(E_QAIME_STORE_URL ? "fromStore" : "getFile")}</a>
      <p className="text-[14px] leading-snug text-muted-foreground">{t("note")}</p>
    </section>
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
