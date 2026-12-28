"use client"

/** «İstehsal hesabatı» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingReportsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Rəhbər və ya maliyyə" goal="Sexin müddətə əməl edib-etmədiyini və nə qazandığını görmək">
        Hesabata müddəti seçilmiş dövrə düşən sifarişlər daxildir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Vaxtında">hazır olmuş və ya müddəti keçmiş sifarişlərdən neçəsi günündə hazır olub.</HelpDef>
          <HelpDef term="İndi gecikir">müddəti keçib, hələ hazır deyil.</HelpDef>
          <HelpDef term="Mənfəət, plan">satış qiyməti minus planlanan material və iş. Hər valyuta ayrıca; qiyməti bilinməyən sifariş sayılmır.</HelpDef>
          <HelpDef term="Mərhələlərin vaxtı">bitmiş mərhələlər üzrə plan və fakt. Fakt çoxdursa, rəng dəyişir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p>Dövrü yuxarıda seçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Rəqəmlər və siyahı dərhal yenilənir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Excel-ə çıxar</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Faylda hər sifariş ayrıca sətirdir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Fakt daim plandan çoxdursa, məhsulun tərkibində dəqiqələri yeni versiya ilə düzəldin.</HelpCallout>

      <HelpCallout kind="warning">Bu hesabatda materialın faktiki xərci yoxdur. Şirkət «Anbar» işlədirsə, o, sifarişin səhifəsində, «Maya dəyəri» bölməsindədir.</HelpCallout>

      <HelpCallout kind="security">Mənfəəti yalnız xərcləri görməyə icazəsi olanlar görür.</HelpCallout>
    </div>
  )
}
