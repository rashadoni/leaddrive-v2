/**
 * The menu at a StaffDrive address. A company that bought sales and Personnel opens both addresses; here it finds
 * Personnel alone, and everything it has at its LeadDrive address (owner, 2026-12-27). StaffDrive's own client has
 * its whole menu wherever it signs in. The menu only: a right is a right at either address.
 */
import type { NavItem } from "@/lib/nav-items"

export function menuAtAddress<T extends Pick<NavItem, "group">>(items: T[], personnelOnly: boolean): T[] {
  if (!personnelOnly) return items
  const personnel = items.filter((item) => item.group === "Personnel")
  // A company without Personnel at a StaffDrive address would be left with an empty menu.
  return personnel.length ? personnel : items
}
