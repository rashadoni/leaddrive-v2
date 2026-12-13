"use client"

/**
 * The PDF a signer opens from WhatsApp or an e-mail: the pages as they are, with the signatures already
 * on them, and this signer's own places — «Bura toxunun», a date that puts itself, the fields to fill in.
 * Part of the public signing page: its own colours, no CRM theme.
 */
import { useTranslations } from "next-intl"
import { PdfPage, usePdf } from "@/components/signatures/pdf-pages"
import { placeStyle } from "@/components/signatures/place-box"
import { PLACE_VALUE_MAX, type PageSize, type SignPlace } from "@/lib/sign-docs/places"

export interface SignFile {
  title: string
  organizationName: string
  pages: PageSize[]
  places: Array<Omit<SignPlace, "signer">>
}

/** The hand a typed name is written in: the file is stamped by the same rule (src/lib/sign-docs/stamp.ts). */
export const handwritingFamily = (name: string) => (/[Ѐ-ӿ]/.test(name) ? "'LD Caveat', cursive" : "'LD Dancing Script', cursive")

export function HandwritingFonts() {
  return (
    <style>{`
      @font-face { font-family: 'LD Dancing Script'; src: url('/vendor/sign-fonts/dancing-script-600.woff2') format('woff2'); font-weight: 400 700; font-display: swap; }
      @font-face { font-family: 'LD Caveat'; src: url('/vendor/sign-fonts/caveat-600.woff2') format('woff2'); font-weight: 400 700; font-display: swap; }
    `}</style>
  )
}

export function SignFileDocument({ url, file, preview, values, missing, locked, onValue, onSignaturePress }: {
  url: string
  file: SignFile
  /** The signature as it is being made below, shown at its place. */
  preview: { typedName: string } | { svgPath: string; width: number; height: number }
  values: Record<string, string>
  missing: string[]
  locked: boolean
  onValue: (id: string, value: string) => void
  onSignaturePress: () => void
}) {
  const t = useTranslations("signPortal")
  const { state, retry } = usePdf(url)
  const today = new Date()
  const date = `${String(today.getDate()).padStart(2, "0")}.${String(today.getMonth() + 1).padStart(2, "0")}.${today.getFullYear()}`

  if (state.status === "failed") {
    return (
      <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center" data-testid="pdf-failed">
        <p className="text-sm text-zinc-700">{t("pdfFailed")}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={retry} className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-800">{t("tryAgain")}</button>
          <a href={url} target="_blank" rel="noreferrer" className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-800">{t("openFile")}</a>
        </div>
      </div>
    )
  }
  return (
    <div className="-mx-4 space-y-4 bg-zinc-200 px-3 py-4 sm:mx-0 sm:rounded-xl sm:p-6" data-testid="sign-file">
      {file.pages.map((size, i) => (
        <div key={i} className="mx-auto max-w-[780px]">
          {file.pages.length > 1 && <p className="mb-1 text-right text-xs text-zinc-600">{t("pageOf", { page: i + 1, total: file.pages.length })}</p>}
          <PdfPage pdf={state.status === "ready" ? state.pdf : null} number={i + 1} size={size} label={t("pageOf", { page: i + 1, total: file.pages.length })}>
            {!locked && file.places.filter((p) => p.page === i + 1).map((place) =>
              place.kind === "text" ? (
                <input
                  key={place.id}
                  id={`sign-place-${place.id}`}
                  value={values[place.id] ?? ""}
                  onChange={(e) => onValue(place.id, e.target.value)}
                  maxLength={PLACE_VALUE_MAX}
                  placeholder={place.label || t("textPlace")}
                  aria-label={place.label || t("textPlace")}
                  aria-invalid={missing.includes(place.id)}
                  className={`absolute min-h-6 rounded border-2 border-dashed px-1 text-[max(10px,1.4vw)] text-zinc-900 focus:outline-none focus:ring-2 sm:text-xs ${missing.includes(place.id) ? "border-red-600 bg-red-50 focus:ring-red-400" : "border-orange-600 bg-orange-50/90 focus:ring-orange-400"}`}
                  style={placeStyle(place)}
                />
              ) : place.kind === "date" ? (
                <span key={place.id} className="absolute flex items-center rounded border border-dashed border-zinc-400 bg-white/80 px-1 text-[clamp(7px,1.5vw,12px)] text-zinc-600" style={placeStyle(place)}>{date}</span>
              ) : (
                <button key={place.id} type="button" onClick={onSignaturePress} className="absolute flex items-center justify-center overflow-hidden rounded border-2 border-dashed border-orange-600 bg-orange-50/90 px-1 ring-4 ring-orange-500/15 focus:outline-none focus-visible:ring-orange-500/50" style={placeStyle(place)} data-testid={`sign-place-${place.id}`}>
                  <SignaturePreview preview={preview} empty={t("touchHere")} />
                </button>
              ),
            )}
          </PdfPage>
        </div>
      ))}
    </div>
  )
}

function SignaturePreview({ preview, empty }: { preview: { typedName: string } | { svgPath: string; width: number; height: number }; empty: string }) {
  if ("svgPath" in preview && preview.svgPath) {
    return <svg viewBox={`0 0 ${preview.width} ${preview.height}`} className="h-full w-full" aria-hidden><path d={preview.svgPath} fill="none" stroke="#1a2f7a" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></svg>
  }
  if ("typedName" in preview && preview.typedName.trim()) {
    return <span className="truncate text-[clamp(10px,2.6vw,22px)] leading-none text-[#1a2f7a]" style={{ fontFamily: handwritingFamily(preview.typedName) }}>{preview.typedName}</span>
  }
  return <span className="truncate text-[clamp(8px,2vw,13px)] font-semibold text-orange-800">{empty}</span>
}
