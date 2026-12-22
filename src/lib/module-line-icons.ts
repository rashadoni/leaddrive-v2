/**
 * A module's line icon — what the sidebar draws beside a module's name (owner 2026-12-21, on a competitor's menu:
 * «иконки меню у них аккуратнее, у нас как-то колхоз»; mock «Меню, помощник настройки…» — «Давай»). One stroke, one
 * size, no tile under it; the colour belongs to the module of the page you are on. The colour pictures stay where
 * there is room for them: «Все модули» and the dashboard's quick access (`module-tile.tsx`).
 *
 * Keyed by the wall's module id (`WALL_MODULES`), plus the settings. A new module needs a line here: until it has
 * one the sidebar draws the common grid, and `sidebar-line-icons.test.ts` is red.
 */
import {
  Award,
  Calculator,
  CalendarCheck,
  ChartPie,
  Factory,
  FileCheck,
  FolderKanban,
  Handshake,
  HeartPulse,
  House,
  IdCard,
  Landmark,
  LayoutGrid,
  LifeBuoy,
  Lightbulb,
  MapPin,
  Megaphone,
  MessagesSquare,
  MonitorPlay,
  Package,
  Phone,
  Radar,
  Settings,
  Signature,
  Sparkles,
  SquareKanban,
  Trophy,
  Truck,
  Umbrella,
  Users,
  Wallet,
  Zap,
  type LucideIcon, ScanBarcode,
} from "lucide-react"

export const MODULE_LINE_ICONS: Readonly<Record<string, LucideIcon>> = {
  crm: House,
  sales: Handshake,
  contracts: FileCheck,
  meetings: CalendarCheck,
  omni: MessagesSquare,
  support: LifeBuoy,
  calls: Phone,
  social: Radar,
  marketing: Megaphone,
  loyalty: Award,
  finance: Wallet,
  procurement: Truck,
  manufacturing: Factory,
  warehouse: Package,
  accounting: Calculator,
  pos: ScanBarcode,
  boards: SquareKanban,
  projects: FolderKanban,
  field: MapPin,
  personnel: IdCard,
  approvals: Signature,
  reports: ChartPie,
  davinci: Sparkles,
  advisor: Lightbulb,
  kpi: Trophy,
  hrm: Users,
  health: HeartPulse,
  insurance: Umbrella,
  publicSector: Landmark,
  media: MonitorPlay,
  energy: Zap,
  settings: Settings,
}

/** The line icon of a module; the common grid for a group no module names. */
export function moduleLineIcon(moduleId: string | null): LucideIcon {
  return (moduleId && MODULE_LINE_ICONS[moduleId]) || LayoutGrid
}
