"use client"

import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react"
import { mtmPhotoRetryUrl } from "@/lib/mtm/photo-thumbnail-url"
import { takePictureTurn } from "@/lib/client/picture-turns"

export const MTM_PHOTO_RETRY_DELAY_MS = 1500
/** Tries before a tile says «file not found»: the first load and this many more. */
export const MTM_PHOTO_RETRIES = 3

/**
 * A field photo tile. The upload proxy gives one person no more than eight
 * files at once and answers the rest 429; `<img>` cannot see the status.
 * Audit 2026-12-28: 7 of the 28 tiles of «Fotolar» said «Fayl tapılmadı» while
 * every file was on the disk — a page asked for all of them at once and one
 * retry was not enough. So a tile loads in its turn (`takePictureTurn`, a few
 * at a time) and retries with a growing pause; only after the last try is it
 * reported (e.g. as «file missing»).
 */
export function PhotoThumbnailImg({ src, onFinalError, ...props }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "onError"> & {
  src: string
  onFinalError?: () => void
}) {
  const [attempt, setAttempt] = useState(0)
  const [turn, setTurn] = useState(false)
  const end = useRef<(() => void) | null>(null)

  useEffect(() => {
    setAttempt(0)
  }, [src])

  // Wait for a place in the line before each try; give it back when the picture loaded or failed.
  useEffect(() => {
    setTurn(false)
    const release = takePictureTurn(() => setTurn(true))
    end.current = release
    return () => { release(); end.current = null }
  }, [src, attempt])

  const done = () => {
    end.current?.()
    end.current = null
  }

  if (!turn) return <span aria-hidden="true" className={props.className} />
  return (
    <img decoding="async"
      {...props}
      // A lazy picture below the screen would keep its place in the line and hold up the ones after it.
      loading="eager"
      alt={props.alt ?? ""}
      src={attempt === 0 ? src : mtmPhotoRetryUrl(src, attempt)}
      onLoad={(event) => { done(); props.onLoad?.(event) }}
      onError={() => {
        done()
        if (attempt >= MTM_PHOTO_RETRIES) {
          onFinalError?.()
          return
        }
        setTimeout(() => setAttempt(attempt + 1), MTM_PHOTO_RETRY_DELAY_MS * (attempt + 1))
      }}
    />
  )
}
