import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * A page arriving: a short fade and rise. Plain CSS (`crm-page-enter` in globals.css), because it stands around every page:
 * through framer-motion it brought that library to all of them and kept the server's page invisible until React woke up.
 */
export function MotionPage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("crm-page-enter", className)}>{children}</div>
}
