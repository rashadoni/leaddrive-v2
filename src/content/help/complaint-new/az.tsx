"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ComplaintNewHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Şikayəti qəbul edən əməkdaş" goal="Şikayəti üç suala cavab verib yazmaq">
        <p>Yazdıqlarınız bu brauzerdə qalır: səhifəni bağlasanız da itmir.</p>
      </HelpScenario>
      <HelpSection title="Üç sual">
        <HelpStep n={1}><p><HelpKey>Nə baş verib?</HelpKey> Müştərinin sözlərini olduğu kimi yazın. Ad, telefon və şikayətin haradan gəldiyi də buradadır. Məhsul haqqında suallar ayrıca açılır və vacib deyil.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Nə dərəcədə ciddidir?</HelpKey> Sağlamlıq, yanğın və qanun yüksək riskdir.</p></HelpStep>
        <HelpStep n={3}><p><HelpKey>Kim araşdırsın?</HelpKey> Şöbəni seçin və ya adını yazın. Boş da qoymaq olar.</p></HelpStep>
      </HelpSection>
      <HelpSection title="AI təklifi">
        <p>Mətn 20 işarədən uzundursa, AI riski, şöbəni və növü özü təklif edir. Qərar sizindir, hər birini dəyişmək olar.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p><HelpKey>Geri</HelpKey> düyməsi cavabları silmir, əvvəlki suala qayıdır.</p></HelpCallout>
    </div>
  )
}
