import { createLucideIcon } from "lucide-react"

/** A shelf rack with packs on it: the menu's sign of «Planoqram». */
export const PlanogramIcon = createLucideIcon("planogram", [
  ["path", { d: "M4 3v18M20 3v18M4 9h16M4 15h16M4 21h16", key: "rack" }],
  ["path", { d: "M7 9V5.5h3V9M13 9V5h4v4M7 15v-3.5h4V15M14 15v-3h3v3", key: "packs" }],
])
