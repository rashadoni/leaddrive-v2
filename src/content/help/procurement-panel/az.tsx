"use client"

/** «Təchizat paneli» (Azərbaycan dili). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementPanelHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Təchizat" goal="Günə nədən başlamağı bir baxışda bilmək">Panel üç suala cavab verir: məndən nə gözləyirlər, nə yoldadır, alışa nə qədər gedir.</HelpScenario>

      <HelpSection title="Sözlər">
        <dl className="rounded-md border p-3">
          <HelpDef term="Sizi gözləyir">yalnız sizin edə biləcəyiniz işlər. Başqasının təsdiqini gözləyən sifariş burada görünmür.</HelpDef>
          <HelpDef term="Qənaət">sifarişin məbləği eyni mal üçün gələn təkliflərin ortasından nə qədər azdır.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p>Tünd zolaqdakı düyməni basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Ən vacib iş açılır. Bir dənədirsə, birbaşa kartı.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Bunlar da gözləyir</HelpKey> blokuna baxın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər plitka bir növ işdir, üstündə sayı yazılıb.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Aşağıda 30 gün, 90 gün və ya 1 il seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Xərc, qənaət, aylar, təchizatçılar və büdcələr həmin dövr üçün hesablanır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Qənaət yalnız ən azı iki tam təklif olan sifarişlərdə hesablanır. Neçə sifarişin müqayisə olunduğu yanında yazılıb.</HelpCallout>

      <HelpCallout kind="tip">Orta təklifdən baha alınıbsa, panel bunu da açıq yazır.</HelpCallout>

      <HelpCallout kind="security">Məbləğləri yalnız alış qiymətlərini görmək hüququ olanlar görür.</HelpCallout>
    </div>
  )
}
