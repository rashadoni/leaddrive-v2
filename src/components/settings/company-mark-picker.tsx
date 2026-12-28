"use client"

/**
 * The pictures of «Подпись и печать» (src/lib/company-marks.ts) as a page picks them: the page sends a `data:` URL
 * for a new one, its address back to keep it, "" to take it away. Shared by «Hesab-faktura ayarları» and the contracts
 * module's «Bizim rekvizitlər» (2026-12-03) — one way to make the picture, one place it is stored.
 */
import type { ReactNode } from "react"
import { Upload, X } from "lucide-react"
import { cn } from "@/lib/utils"

export type MarkField = "signerSignatureUrl" | "companyStampUrl" | "actSignerSignatureUrl"
/** A phone photo of a stamp is a few MB; past this it is not a stamp. */
export const MARK_SOURCE_MAX_BYTES = 15 * 1024 * 1024
/** A stamp 36 mm wide on a PDF needs no more than this many pixels on its long side. */
const MARK_MAX_SIDE = 900
/** The server's 2 MB of picture as a `data:` URL. */
export const MARK_MAX_DATA_URL_CHARS = Math.ceil((2 * 1024 * 1024 * 4) / 3) + 32
/** What a transparent picture sits on, so a person sees what is left of it. */
const CHECKERBOARD = { background: "repeating-conic-gradient(#e5e7eb 0% 25%, #ffffff 0% 50%) 50% / 16px 16px" }

/**
 * A photo or a scan of a stamp or a signature as the PNG that goes on the papers: no larger than it needs to be,
 * and with the white paper taken off — near-white turns transparent, grey fades out. `cut: false` — a logo: its white is its own.
 */
export function markPicture(file: File, cut = true): Promise<string> {
  return new Promise((resolve, reject) => {
    const source = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(source)
      const scale = Math.min(1, MARK_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight, 1))
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
      const ctx = canvas.getContext("2d")
      if (!ctx) return reject(new Error("no canvas"))
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      if (!cut) return resolve(canvas.toDataURL("image/png"))
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const data = imageData.data
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2]
        if (r > 200 && g > 200 && b > 200) {
          const brightness = (r + g + b) / 3
          data[i + 3] = Math.min(data[i + 3], Math.round(255 - ((brightness - 200) / 55) * 255))
        }
      }
      ctx.putImageData(imageData, 0, 0)
      resolve(canvas.toDataURL("image/png"))
    }
    img.onerror = () => {
      URL.revokeObjectURL(source)
      reject(new Error("unreadable"))
    }
    img.src = source
  })
}

/** One picture of the block: shown on a checkerboard with «Заменить» and «Убрать», or a place to upload one. */
export function MarkBox({ testId, label, url, uploadText, canChange, c, onPick, onRemove }: {
  testId: string
  label: string
  url: string
  uploadText: string
  canChange: boolean
  c: Record<string, string>
  onPick: (file: File | undefined) => void
  onRemove: () => void
}) {
  // the stored picture's address opens only for those who may change it; an old save may hold the picture itself
  const visible = url && (canChange || url.startsWith("data:image/"))
  const picker = (children: ReactNode, className: string) => (
    <label className={cn("cursor-pointer", className)}>
      {children}
      <input
        type="file"
        accept="image/png,image/jpeg,image/jpg,image/webp"
        className="sr-only"
        data-testid={`${testId}-input`}
        onChange={(e) => {
          onPick(e.target.files?.[0])
          e.target.value = ""
        }}
      />
    </label>
  )
  return (
    <div className="rounded-lg border" data-testid={testId}>
      {url ? (
        <div className="flex h-32 items-center justify-center rounded-t-lg p-2" style={CHECKERBOARD}>
          {visible ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={label} className="max-h-28 max-w-full object-contain" />
          ) : (
            <span className="rounded bg-white/90 px-2 py-1 text-xs font-medium text-emerald-700">✓ {c.markNotShown}</span>
          )}
        </div>
      ) : canChange ? (
        picker(
          <div className="flex h-32 flex-col items-center justify-center rounded-t-lg border-b border-dashed bg-muted/20 px-3 text-center hover:bg-muted/40">
            <Upload className="mb-1.5 h-6 w-6 text-muted-foreground" />
            <span className="text-sm font-medium">{uploadText}</span>
            <span className="mt-0.5 text-xs text-muted-foreground">{c.fileHint}</span>
          </div>,
          "block",
        )
      ) : (
        <div className="flex h-32 items-center justify-center rounded-t-lg bg-muted/20 text-sm text-muted-foreground">—</div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
        <span className="text-sm font-semibold">{label}</span>
        {canChange && url && (
          <span className="flex gap-1.5">
            {picker(
              <span className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-muted/50">
                <Upload className="h-3.5 w-3.5" />
                {c.replace}
              </span>,
              "",
            )}
            <button
              type="button"
              onClick={onRemove}
              className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              data-testid={`${testId}-remove`}
            >
              <X className="h-3.5 w-3.5" />
              {c.remove}
            </button>
          </span>
        )}
      </div>
    </div>
  )
}
