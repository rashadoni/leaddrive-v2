"use client"

/**
 * The pages of a PDF as the signing screens show them: «İmzalar» (preparing,
 * following, the finished file) and the page a signer opens from WhatsApp.
 *
 * A page takes its place on the screen before it is drawn — its size is known —
 * so nothing jumps while a long document loads; it is drawn when it comes near
 * the screen and again when its width changes. Whatever lies over it (places to
 * sign) is the caller's, positioned in per cent of the page.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import { canvasDensity, openPdf, type PdfDocument } from "@/lib/client/pdf-view"
import type { PageSize } from "@/lib/sign-docs/places"

export type PdfState = { status: "loading" } | { status: "ready"; pdf: PdfDocument } | { status: "failed" }

export function usePdf(url: string): { state: PdfState; retry: () => void } {
  const [state, setState] = useState<PdfState>({ status: "loading" })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let stale = false
    let opened: PdfDocument | null = null
    setState({ status: "loading" })
    openPdf(url)
      .then((pdf) => {
        if (stale) return void pdf.destroy()
        opened = pdf
        setState({ status: "ready", pdf })
      })
      .catch(() => { if (!stale) setState({ status: "failed" }) })
    return () => {
      stale = true
      void opened?.destroy()
    }
  }, [url, attempt])
  return { state, retry: () => setAttempt((n) => n + 1) }
}

export function PdfPage({ pdf, number, size, label, children, onPress }: {
  pdf: PdfDocument | null
  /** 1-based. */
  number: number
  /** The shown size in points; without it the page waits for the file to say. */
  size?: PageSize
  label: string
  children?: ReactNode
  /** A press on the page itself, as fractions of it from its top left corner. */
  onPress?: (at: { x: number; y: number }) => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [measured, setMeasured] = useState<PageSize | null>(null)
  const [near, setNear] = useState(false)
  const [width, setWidth] = useState(0)
  const shown = size ?? measured

  useEffect(() => {
    if (size || !pdf) return
    let stale = false
    void pdf.getPage(number).then((page) => {
      const { width: w, height: h } = page.getViewport({ scale: 1 })
      if (!stale) setMeasured({ width: w, height: h })
    }).catch(() => undefined)
    return () => { stale = true }
  }, [pdf, number, size])

  useEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setWidth(Math.round(element.clientWidth))
    measure()
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    resized?.observe(element)
    if (typeof IntersectionObserver === "undefined") {
      setNear(true)
      return () => resized?.disconnect()
    }
    const seen = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true) }, { rootMargin: "600px" })
    seen.observe(element)
    return () => {
      resized?.disconnect()
      seen.disconnect()
    }
  }, [])

  useEffect(() => {
    if (!pdf || !near || !width || !shown) return
    let stale = false
    let task: { cancel(): void } | null = null
    void (async () => {
      const page = await pdf.getPage(number)
      const target = canvas.current
      if (stale || !target) return
      const scale = width / page.getViewport({ scale: 1 }).width
      const css = page.getViewport({ scale })
      const density = canvasDensity(css.width, css.height, window.devicePixelRatio)
      const viewport = page.getViewport({ scale: scale * density })
      // drawn aside and shown whole: the page does not blink white on every resize
      const sheet = document.createElement("canvas")
      sheet.width = Math.floor(viewport.width)
      sheet.height = Math.floor(viewport.height)
      const context = sheet.getContext("2d")
      if (!context) return
      const drawing = page.render({ canvasContext: context, viewport })
      task = drawing
      await drawing.promise
      if (stale) return
      target.width = sheet.width
      target.height = sheet.height
      target.getContext("2d")?.drawImage(sheet, 0, 0)
      target.dataset.drawn = "true"
    })().catch(() => undefined)
    return () => {
      stale = true
      task?.cancel()
    }
  }, [pdf, number, near, width, shown])

  return (
    <div
      ref={box}
      className="relative w-full overflow-hidden bg-white shadow-md"
      style={{ aspectRatio: shown ? `${shown.width} / ${shown.height}` : "210 / 297" }}
      data-testid={`pdf-page-${number}`}
      role="group"
      aria-label={label}
      onClick={
        onPress
          ? (e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              if (rect.width > 0 && rect.height > 0) onPress({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height })
            }
          : undefined
      }
    >
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" aria-hidden />
      {children}
    </div>
  )
}
