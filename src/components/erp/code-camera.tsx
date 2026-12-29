"use client"

/**
 * The camera instead of a scanner (ERP card 047e, rule B-617). A browser that reads codes itself is asked to; any other —
 * the iPhone's, Chrome on Windows — hands its picture over to our own reader (`lib/products/barcode.ts`).
 */
import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { readBarcodePicture } from "@/lib/products/barcode"

interface Detector { detect: (from: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type DetectorMaker = { new (options: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> }
const FORMATS = ["ean_13", "ean_8", "upc_a", "code_128"]
/** Between two looks at the picture. */
const EVERY_MS = 90
/** One code held before the camera is one scan, however long it is held; taken away for this long and shown again — the next one. */
const GONE_MS = 900
/** The part of the picture the frame on the screen shows, and how wide it is read. */
const PART = { width: 0.86, height: 0.42 }, WIDEST = 960

async function makeDetector(): Promise<Detector | null> {
  const Maker = (window as unknown as { BarcodeDetector?: DetectorMaker }).BarcodeDetector
  if (!Maker) return null
  try {
    const known = await Maker.getSupportedFormats?.()
    return known && !known.includes("ean_13") ? null : new Maker({ formats: known ? FORMATS.filter((one) => known.includes(one)) : FORMATS })
  } catch {
    return null
  }
}

export function CodeCamera({ onCode }: { onCode: (code: string) => void }) {
  const t = useTranslations("erpWork.scan")
  const video = useRef<HTMLVideoElement>(null)
  const [problem, setProblem] = useState<"cameraNone" | "cameraDenied" | null>(null)
  const latest = useRef(onCode)
  useEffect(() => { latest.current = onCode })
  useEffect(() => {
    let live = true, stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined
    let last = "", lastAt = 0
    const canvas = document.createElement("canvas")
    const said = (code: string | null | undefined) => {
      if (!code) return
      const held = code === last && Date.now() - lastAt < GONE_MS
      last = code
      lastAt = Date.now()
      if (held) return
      navigator.vibrate?.(60)
      latest.current(code)
    }
    const look = (from: HTMLVideoElement): string | null => {
      const wide = from.videoWidth * PART.width, tall = from.videoHeight * PART.height, scale = Math.min(1, WIDEST / wide)
      if (!wide || !tall) return null
      canvas.width = Math.round(wide * scale)
      canvas.height = Math.round(tall * scale)
      const drawing = canvas.getContext("2d", { willReadFrequently: true })
      if (!drawing) return null
      drawing.drawImage(from, (from.videoWidth - wide) / 2, (from.videoHeight - tall) / 2, wide, tall, 0, 0, canvas.width, canvas.height)
      return readBarcodePicture(drawing.getImageData(0, 0, canvas.width, canvas.height))
    }
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setProblem("cameraNone"); return }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } })
      } catch {
        if (live) setProblem("cameraDenied")
        return
      }
      const shown = video.current
      if (!live || !shown) { stream.getTracks().forEach((track) => track.stop()); return }
      shown.srcObject = stream
      await shown.play().catch(() => {})
      const detector = await makeDetector()
      const tick = async () => {
        if (!live) return
        // A picture that would not read is passed over: the next one comes at once.
        try { said(detector ? (await detector.detect(shown))[0]?.rawValue : look(shown)) } catch { /* the next picture */ }
        if (live) timer = setTimeout(() => void tick(), EVERY_MS)
      }
      void tick()
    }
    void start()
    return () => { live = false; clearTimeout(timer); stream?.getTracks().forEach((track) => track.stop()) }
  }, [])
  if (problem) return <p className="rounded-2xl bg-muted/60 p-4 leading-snug" role="alert" data-testid="camera-problem">{t(problem)}</p>
  return (
    <div className="relative overflow-hidden rounded-2xl bg-black" data-testid="code-camera">
      <video ref={video} className="block max-h-[46vh] min-h-48 w-full object-cover" muted playsInline aria-label={t("byCamera")} />
      <span className="pointer-events-none absolute inset-x-[7%] inset-y-[24%] rounded-2xl border-2 border-white/80" aria-hidden><span className="absolute inset-x-3 top-1/2 h-0.5 bg-orange-500" /></span>
      <p className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 px-4 pb-3 pt-8 text-center text-sm font-semibold text-white">{t("cameraHint")}</p>
    </div>
  )
}
