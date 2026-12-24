"use client"

/** The face of a material: its own small picture, or a drawing of what it is. */
import { useEffect, useRef, useState } from "react"
import { Play } from "lucide-react"
import { takePictureTurn } from "@/lib/client/picture-turns"
import { cn } from "@/lib/utils"

export function MaterialPicture({ kind, src, label, className }: { kind: string; src: string | null; label?: string; className?: string }) {
  return (
    <span className={cn("relative block overflow-hidden bg-[#EFEBE5] dark:bg-neutral-800", className)}>
      {src ? <Picture key={src} src={src} kind={kind} /> : <Drawing kind={kind} />}
      {kind === "video" && (
        <span aria-hidden="true" className="absolute inset-0 m-auto grid h-10 w-10 place-items-center rounded-full bg-neutral-900/80 text-white">
          <Play className="ml-0.5 h-4 w-4 fill-current" />
        </span>
      )}
      {label && <span className="absolute bottom-2 left-2 rounded-md bg-neutral-900/85 px-2 py-0.5 text-[11px] font-semibold text-white">{label}</span>}
    </span>
  )
}

/** How long to wait before asking again for a picture the server was too busy to give. */
export const PICTURE_RETRY_MS = [1500, 5000]

/** A private file behind the session comes in its turn and once near the screen; the browser's own copy (blob:) at once. */
function Picture({ src, kind }: { src: string; kind: string }) {
  const own = !src.startsWith("/")
  const place = useRef<HTMLSpanElement | null>(null)
  const over = useRef<() => void>(() => {})
  const [near, setNear] = useState(own || typeof IntersectionObserver === "undefined")
  const [attempt, setAttempt] = useState(0)
  const [asked, setAsked] = useState<string | null>(own ? src : null)

  useEffect(() => {
    if (near || !place.current) return
    const watch = new IntersectionObserver((seen) => { if (seen.some((one) => one.isIntersecting)) setNear(true) }, { rootMargin: "300px" })
    watch.observe(place.current)
    return () => watch.disconnect()
  }, [near])

  useEffect(() => {
    if (own || !near || attempt > PICTURE_RETRY_MS.length) return
    const ask = () => { over.current = takePictureTurn(() => setAsked(attempt === 0 ? src : `${src}?again=${attempt}`)) }
    const timer = attempt === 0 ? null : setTimeout(ask, PICTURE_RETRY_MS[attempt - 1])
    if (!timer) ask()
    return () => { if (timer) clearTimeout(timer); over.current(); over.current = () => {} }
  }, [own, near, attempt, src])

  if (attempt > PICTURE_RETRY_MS.length) return <Drawing kind={kind} />
  if (!asked) return <span ref={place} className="block h-full w-full" />
  return (
    // eslint-disable-next-line @next/next/no-img-element -- see above: not a public picture
    <img
      src={asked} alt="" className={cn("block h-full w-full object-cover", kind === "document" && "object-top")}
      onLoad={() => over.current()}
      onError={() => { over.current(); if (own) return; setAsked(null); setAttempt((n) => n + 1) }}
    />
  )
}

function Drawing({ kind }: { kind: string }) {
  if (kind === "video") {
    return (
      <svg aria-hidden="true" viewBox="0 0 400 250" preserveAspectRatio="xMidYMid slice" className="block h-full w-full">
        <rect width="400" height="250" fill="#2A2826" /><path d="M0 190 110 110 190 170 270 90 400 190V250H0Z" fill="#4A4541" /><circle cx="310" cy="58" r="20" fill="#F7B58A" />
      </svg>
    )
  }
  if (kind === "link") {
    return (
      <svg aria-hidden="true" viewBox="0 0 400 250" preserveAspectRatio="xMidYMid slice" className="block h-full w-full">
        <rect width="400" height="250" fill="#E9E5DF" /><rect x="70" y="46" width="260" height="158" rx="10" fill="#fff" stroke="#D3CCC1" /><path d="M70 76H330" stroke="#D3CCC1" />
        <g fill="#C9C2B8"><circle cx="86" cy="61" r="4" /><circle cx="100" cy="61" r="4" /><circle cx="114" cy="61" r="4" /></g>
        <g transform="translate(164 104) scale(3)" fill="none" stroke="#EA580C" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </g>
      </svg>
    )
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 400 250" preserveAspectRatio="xMidYMid slice" className="block h-full w-full">
      <rect width="400" height="250" fill="#EFEBE5" />
      <g transform="translate(120 26)">
        <path d="M0 0H112L160 46V200H0Z" fill="#fff" stroke="#D8D2C8" /><path d="M112 0V46H160Z" fill="#EA580C" />
        <path d="M22 74H136M22 96H136M22 118H100M22 140H136M22 162H84" stroke="#CFC8BD" strokeWidth="7" strokeLinecap="round" />
      </g>
    </svg>
  )
}
