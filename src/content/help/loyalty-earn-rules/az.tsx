"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/earn-rules/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyEarnRulesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Loyallıq proqramına cavabdehsiniz" goal="Müştərinin nəyə görə və neçə xal alacağını qurmaq">
        Bölmə: <HelpKey>Loyallıq</HelpKey> → <HelpKey>Xallar nəyə görə verilir</HelpKey>. Hər qayda bir suala cavab verir: müştəri nəyə görə xal qazanır.
      </HelpScenario>

      <HelpSection title="Qayda yaratmaq">
        <HelpStep n={1}>
          <strong>Nəyə görə.</strong> <HelpKey>Yeni qayda</HelpKey> düyməsini basın və səbəbi seçin: alış, qeydiyyat, ad günü, tanışını gətirmək, rəy, sorğu, uğurlu satış və ya öz hadisəniz.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Neçə xal.</strong> Alış üçün məbləğə görə (hər 1 ₼ üçün) və ya hər dəfə eyni sayda. Digər səbəblərdə xal hər dəfə eynidir. Yanda hər səviyyənin neçə xal alacağı görünür.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Şərtlər.</strong> Qaydanın adı, müddəti və yüksək səviyyənin daha çox qazanıb-qazanmaması. <HelpKey>Daha dəqiq şərtlər</HelpKey> altında məhsul kateqoriyası və sıra var.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Sonra">
        <HelpStep n={1}>
          <strong>Söndürmək.</strong> Siyahıdakı açar qaydanı dayandırır, verilmiş xallar qalır.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Dəyişmək.</strong> <HelpKey>Redaktə et</HelpKey>. Səbəb dəyişmir: başqa səbəb üçün yeni qayda yaradın.
        </HelpStep>
        <HelpStep n={3}>
          <strong>İki qayda uyğun gələndə.</strong> Sıra rəqəmi böyük olan qayda işləyir.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Məsləhət">
        Başlamaq üçün iki qayda bəsdir: hər 1 ₼ üçün 1 xal və qeydiyyata görə kiçik hədiyyə.
      </HelpCallout>
    </div>
  )
}
