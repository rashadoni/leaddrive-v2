import { UnansweredAlertSettingsScreen } from "@/components/inbox/unanswered-alert/alert-settings"

/**
 * «Cavabsız müştəri xəbərdarlığı» — the settings of «Клиент без ответа N минут». Reached from
 * «Gələnlər analitikası» («Xəbərdarlıq qur»); it has no menu item, and the menu keeps that one lit.
 */
export default function UnansweredAlertPage() {
  return <UnansweredAlertSettingsScreen />
}
