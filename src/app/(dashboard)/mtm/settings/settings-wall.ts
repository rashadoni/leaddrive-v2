import { isValidTimezone, timezoneOffsetLabel } from "@/lib/timezone"
import type { SettingsTileIconName } from "./settings-tile-icon"

/**
 * «Parametrlər» as a wall, like «Bütün modullar» (owner, 2026-12-20, on a
 * mock-up: «Давай, делай»). Blocks by subject, two to a row; in a block,
 * tiles with a picture and what is set now; a tile pressed opens its settings
 * in a full row under its pair of blocks. Every setting the page shows is on
 * exactly one tile (`settings-wall.test.ts`): a setting on no tile is a
 * setting nobody can change.
 */
export const WALL_CATEGORIES = ["visit", "alerts", "map", "routes", "company", "app", "clients", "extra"] as const
export type WallCategory = typeof WALL_CATEGORIES[number]

/** Two blocks to a row; the panel of an opened tile comes under its row. */
export const WALL_ROWS: WallCategory[][] = [["visit", "alerts"], ["map", "routes"], ["company", "app"], ["clients", "extra"]]

/** Tiles whose settings are a block of their own, not rows of switches and numbers. */
export type WallCustomPanel =
  | "visitSteps" | "evaluation" | "requestRoles" | "routeButtons" | "clientCard" | "support" | "advanced" | "implementer" | "orderRules"

export type WallTile = {
  id: string
  category: WallCategory
  icon: SettingsTileIconName
  /** The settings shown in the tile's panel; their change or mistake marks the tile. */
  keys: string[]
  custom?: WallCustomPanel
  /** Seen and opened only by an administrator (rollout files). */
  adminOnlyTile?: boolean
}

export const WALL_TILES: WallTile[] = [
  { id: "visitSteps", category: "visit", icon: "visitSteps", keys: [], custom: "visitSteps" },
  { id: "geofence", category: "visit", icon: "radius", keys: ["geofenceRadius"] },
  { id: "outsideZone", category: "visit", icon: "farPin", keys: ["agentCheckInOutsideZone"] },
  { id: "photos", category: "visit", icon: "camera", keys: ["maxPhotosPerVisit"] },
  { id: "watermark", category: "visit", icon: "photoText", keys: ["photoWatermarkEnabled"] },
  { id: "evaluation", category: "visit", icon: "evaluation", keys: ["visitEvaluationQuestions"], custom: "evaluation" },
  { id: "orderRules", category: "visit", icon: "orderRules", keys: ["agentOrderAtClient", "agentOrderRouteDay", "agentOrderShelfPhoto"], custom: "orderRules" },

  { id: "longVisit", category: "alerts", icon: "timer", keys: ["alertLongBreak", "autoCheckoutMinutes"] },
  { id: "wrongPlace", category: "alerts", icon: "wrongPlace", keys: ["alertOutOfZone", "deviationThresholdMeters", "deviationAlertThrottleMinutes"] },
  { id: "requestRoles", category: "alerts", icon: "bell", keys: ["agentRequestNotifyRoles"], custom: "requestRoles" },

  { id: "late", category: "map", icon: "late", keys: ["lateAfterHour"] },
  { id: "offline", category: "map", icon: "offline", keys: ["offlineThresholdSeconds"] },
  { id: "shareLink", category: "map", icon: "link", keys: ["locationShareLinksEnabled"] },
  { id: "customerEta", category: "map", icon: "car", keys: ["customerEtaLinksEnabled", "customerEtaLinkChannel", "customerEtaAgentScope", "customerEtaAgentIds"] },

  { id: "routeButtons", category: "routes", icon: "buttons", keys: ["routeTargetTypes"], custom: "routeButtons" },
  { id: "routeAssignments", category: "routes", icon: "team", keys: ["routeAssignmentsEnabled"] },
  { id: "routeTravel", category: "routes", icon: "road", keys: ["routeTravelEnabled"] },
  { id: "routeNavigation", category: "routes", icon: "navigation", keys: ["routeTravelNavigationEnabled"] },
  { id: "workCalendar", category: "routes", icon: "calendarOff", keys: ["enforceWorkCalendarForRoutes"] },

  { id: "timezone", category: "company", icon: "globe", keys: ["timezone"] },
  { id: "dayClose", category: "company", icon: "moon", keys: ["workdayAutoCloseEnabled", "workdayAutoCloseHour"] },
  { id: "support", category: "company", icon: "headset", keys: ["supportEmail", "supportPhone"], custom: "support" },

  { id: "selfTasks", category: "app", icon: "taskPlus", keys: ["taskSelfCreate"] },
  { id: "selfRecurring", category: "app", icon: "repeat", keys: ["taskSelfRecurring"] },
  { id: "teamSchedule", category: "app", icon: "teamCalendar", keys: ["teamScheduleVisibilityEnabled"] },

  { id: "clientCard", category: "clients", icon: "clientCard", keys: [], custom: "clientCard" },
  { id: "fieldContacts", category: "clients", icon: "clients", keys: ["fieldContactsEnabled"] },
  { id: "promotions", category: "clients", icon: "promo", keys: ["pharmacyPromotionsEnabled"] },
  { id: "planograms", category: "clients", icon: "shelf", keys: ["planogramsEnabled"] },
  { id: "merchandising", category: "clients", icon: "stand", keys: ["merchandisingEnabled"] },

  { id: "visitPolicies", category: "extra", icon: "rules", keys: ["visitPoliciesEnabled"] },
  { id: "brandPotential", category: "extra", icon: "brand", keys: ["brandPotentialPerAgentEnabled"] },
  { id: "excelImports", category: "extra", icon: "excel", keys: ["excelImportsEnabled"] },
  {
    id: "gpsHistory", category: "extra", icon: "gps", custom: "advanced",
    keys: ["gpsInterval", "locationWindowMinutes", "historyMaxAccuracyMeters", "historyStopRadiusMeters", "historyStopMinimumMinutes"],
  },
  { id: "implementer", category: "extra", icon: "tools", keys: [], custom: "implementer", adminOnlyTile: true },
]

/** The tile that holds a setting: where a change is marked and a refused save is shown. */
export function wallTileOfKey(key: string): WallTile | undefined {
  return WALL_TILES.find((tile) => tile.keys.includes(key))
}

/**
 * Old addresses named a tab (`?tab=alerts`, from the live map and the client
 * list). They open the block that now holds those settings.
 */
export const WALL_CATEGORY_OF_OLD_TAB: Record<string, WallCategory> = {
  visit: "visit", routes: "routes", alerts: "alerts", clients: "clients", company: "company", admin: "extra",
}

/** Plain-letter text for the search: «foto» finds «Foto», «xerite» finds «Xəritə». */
export function foldSettingsText(text: string): string {
  return text
    .toLocaleLowerCase("az")
    .replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")
}

/**
 * A time zone as a person reads it: the city in the reader's language and the
 * offset from UTC now («Bakı (UTC+4)»), not the IANA name «Asia/Baku».
 */
const CITY_NAMES: Record<string, { az: string; ru: string; en: string }> = {
  "Asia/Baku": { az: "Bakı", ru: "Баку", en: "Baku" },
  "Asia/Tbilisi": { az: "Tbilisi", ru: "Тбилиси", en: "Tbilisi" },
  "Asia/Yerevan": { az: "İrəvan", ru: "Ереван", en: "Yerevan" },
  "Europe/Istanbul": { az: "İstanbul", ru: "Стамбул", en: "Istanbul" },
  "Europe/Moscow": { az: "Moskva", ru: "Москва", en: "Moscow" },
  "Asia/Dubai": { az: "Dubay", ru: "Дубай", en: "Dubai" },
  "Asia/Tashkent": { az: "Daşkənd", ru: "Ташкент", en: "Tashkent" },
  "Asia/Almaty": { az: "Almatı", ru: "Алматы", en: "Almaty" },
  "Asia/Tehran": { az: "Tehran", ru: "Тегеран", en: "Tehran" },
  "Europe/Kiev": { az: "Kiyev", ru: "Киев", en: "Kyiv" },
  "Europe/Minsk": { az: "Minsk", ru: "Минск", en: "Minsk" },
  "Europe/London": { az: "London", ru: "Лондон", en: "London" },
  "Europe/Berlin": { az: "Berlin", ru: "Берлин", en: "Berlin" },
  "Europe/Paris": { az: "Paris", ru: "Париж", en: "Paris" },
  "America/New_York": { az: "Nyu-York", ru: "Нью-Йорк", en: "New York" },
  UTC: { az: "UTC", ru: "UTC", en: "UTC" },
}

export function timezoneLabel(zone: string, locale: string, at: Date = new Date()): string {
  const lang = locale === "ru" || locale === "en" ? locale : "az"
  const city = CITY_NAMES[zone]?.[lang] ?? (zone.split("/").pop() ?? zone).replace(/_/g, " ")
  if (zone === "UTC") return city
  // Assembled from the offset by the shared helper, not by Intl: browsers
  // without Azerbaijani data print the zone names differently.
  const offset = isValidTimezone(zone) ? timezoneOffsetLabel(zone, at).replace(/^GMT/, "UTC") : ""
  return offset ? `${city} (${offset})` : city
}
