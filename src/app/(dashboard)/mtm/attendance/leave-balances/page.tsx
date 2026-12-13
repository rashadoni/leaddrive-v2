import { redirect } from "next/navigation"

/** Former page; now Personnel → Leave → balances. */
export default function AttendanceLeaveBalancesRedirect() {
  redirect("/mtm/attendance/leave?tab=balances")
}
