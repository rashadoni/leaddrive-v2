"use client"

import dynamic from "next/dynamic"
import { useTour } from "./tour-provider"

// The steps of every tour and their animation: loaded when a tour starts, not with every page.
const RunningTour = dynamic(() => import("./running-tour").then((file) => file.RunningTour), { ssr: false })

/** Renders the active tour step. Place once in the layout. */
export function TourRenderer() {
  return useTour().activeTour ? <RunningTour /> : null
}
