import { SetupHelperPage } from "@/components/setup-helper/setup-helper-page"

/** «Настройки → Помощник настройки»: the helper is always here, whatever was put off on a module's screen. */
export default function SetupHelperSettingsPage() {
  return (
    <div className="flex-1 p-4 md:p-6">
      <SetupHelperPage />
    </div>
  )
}
