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
          <strong>Ad və tarix.</strong> <HelpKey>Yeni kampaniya</HelpKey> düyməsini basın. Beş addım var və yanda nəticə görünür: burada alıcının telefonu. Adı yazın, müddəti seçin.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Məhsullar.</strong> Bir qəbzdə neçə məhsul lazım olduğunu və hansı məhsulların sayıldığını yazın. Qəbzdəki yazını da əlavə edin; yandakı qəbzdə sistemin sətri tanıyıb-tanımadığını sınayın.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Hədiyyələr.</strong> Hər hədiyyənin sayı, şansı və gündəlik limiti. Yandakı yüz qutu neçəsinin hədiyyəli çıxacağını göstərir. Bitən və ya günün limiti dolan hədiyyə çıxmır.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Mağazalar.</strong> Hamıya bir QR kod və ya hər mağazaya öz kodu. Qalibin hədiyyəni haradan alacağını da burada yazın.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Yoxla və başlat.</strong> Hamısına baxın və <HelpKey>Kampaniyanı başlat</HelpKey> basın. Hazır deyilsə, <HelpKey>Qaralama kimi saxla</HelpKey>. Sonra QR kodu <HelpKey>İcmal</HelpKey> vərəqindən yükləyib çap edin.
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
          <strong>Qaydaların dəyişməsi.</strong> Kampaniyanın adının yanında <HelpKey>Redaktə et</HelpKey> basın. Başlamış kampaniyada tarix, məhsul və hədiyyə dəyişikliyini başqa menecer və ya administrator kampaniya səhifəsinin yuxarısında təsdiqləyir; o vaxta qədər köhnə qaydalar işləyir. Ad və mağazalar dərhal dəyişir.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Qiymətlər.</strong> <HelpKey>Qiymətlər</HelpKey> vərəqi qəbzlərə əsasən məhsulunuzun hansı satış yerində neçəyə satıldığını göstərir. Aşağıdakı siyahıda rəqibin məhsulunu tapıb <HelpKey>Rəqibdir</HelpKey> basın: qiyməti sizinki ilə yanaşı düşəcək. Yalnız bu kampaniyaya göndərilən qəbzlər sayılır, bütün bazar yox.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Fasilə və son.</strong> <HelpKey>Dayandır</HelpKey> müvəqqətidir: kampaniya sonra həmin QR kodla davam edir. <HelpKey>Bitir</HelpKey> isə həmişəlikdir: səhifədə bitmə tarixi yazılır, QR kod qəbz qəbul etmir və çap üçün verilmir. Qazanılmış hədiyyələri təhvil vermək olur.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Məsləhət">
        Tanınmayan qəbz adını <HelpKey>Qaydalar</HelpKey> vərəqində həmin məhsula əlavə edin — növbəti belə qəbzi sistem özü qəbul edəcək.
      </HelpCallout>
    </div>
  )
}
