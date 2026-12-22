"use client"

/** «Kampaniyalar» — receipt campaigns with instant prizes (src/app/(dashboard)/loyalty/campaigns/page.tsx). */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyCampaignsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Marketinq meneceri və ya brend rəhbərisiniz" goal="Mağaza alıcıları üçün qəbzlə uduşlu kampaniya keçirmək">
        Bölmə: <HelpKey>Loyallıq</HelpKey> → <HelpKey>Kampaniyalar</HelpKey>. Alıcı mağazadakı QR kodu açır, nömrəsini təsdiqləyir, qəbzin şəklini göndərir və hədiyyə qazanıb-qazanmadığını dərhal öyrənir.
      </HelpScenario>

      <HelpSection title="Kampaniya qurmaq">
        <HelpStep n={1}>
          <strong>Yeni kampaniya.</strong> <HelpKey>Yeni kampaniya</HelpKey> düyməsini basın, adı, tarixləri və bir qəbzdə neçə məhsul lazım olduğunu yazın.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Məhsullar.</strong> Məhsulun adını və qəbzdə necə çap olunduğunu yazın. Sistem məhsulu bu yazıya görə tanıyır.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Hədiyyələr.</strong> Say, şans və gündəlik limit. Bitən və ya günün limiti dolan hədiyyə çıxmır.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Mağazalar.</strong> Vacib deyil. Hər mağaza öz QR kodunu alır.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Başlatmaq.</strong> <HelpKey>Kampaniyanı başlat</HelpKey> düyməsindən sonra QR kod işləyir. Onu <HelpKey>İcmal</HelpKey> vərəqindən yükləyib çap edin.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Hər gün">
        <HelpStep n={1}>
          <strong>Qəbzlər.</strong> Sistemin əmin olmadığı qəbzlər <HelpKey>Yoxlama gözləyir</HelpKey> siyahısındadır. Şəkli açın, təsdiqləyin və ya səbəbi seçib rədd edin: səbəbi alıcı da görür.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Hədiyyənin verilməsi.</strong> <HelpKey>Hədiyyələr</HelpKey> vərəqində alıcının kodunu yazın və <HelpKey>Hədiyyəni verdim</HelpKey> basın. Kod bir dəfə işləyir. Bunu kassa əməkdaşı da edə bilər.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Qaydaların dəyişməsi.</strong> Başlamış kampaniyada tarix, məhsul və hədiyyə dəyişikliyini ikinci əməkdaş <HelpKey>İcmal</HelpKey> vərəqində təsdiqləyir. Ad və mağazalar dərhal dəyişir.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Məsləhət">
        Tanınmayan qəbz adını <HelpKey>Qaydalar</HelpKey> vərəqində həmin məhsula əlavə edin — növbəti belə qəbzi sistem özü qəbul edəcək.
      </HelpCallout>
    </div>
  )
}
