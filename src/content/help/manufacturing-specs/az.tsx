"use client"

/** «Məhsulun tərkibi» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingSpecsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Texnoloq, usta və ya menecer" goal="Bir dəfə yazmaq ki, hər sifariş materialı və mərhələni özü götürsün">
        Tərkib bir ədəd üçün yazılır. Sifariş onu miqdara vurur.
      </HelpScenario>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p><HelpKey>Yeni məhsul</HelpKey> basın, adını yazın. Kataloqda varsa, onu seçin: sövdələşmədə məhsul özü tanınacaq.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sövdələşmənin sətrində «Tərkibi yazılıb» görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Materialları yazın: miqdar, vahid, itki faizi. Əvvəl yazılmış material vahidini və qiymətini özü gətirir.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">İtki alınacaq miqdara əlavə olunur: 2 m² və 10 % — 2,2 m².</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Mərhələləri ardıcıllıqla yazın: neçə dəqiqə çəkir və kim edir.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Mərhələlər bir-birinin ardınca açılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Çertyoj və ya foto əlavə edin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">İşçi onu telefonda görür.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Dəyişiklik">
        <dl className="rounded-md border p-3">
          <HelpDef term="Yeni versiya">tərkib yalnız yeni versiya ilə dəyişir və səbəb yazılır. İşdə olan sifarişlər əvvəlki tərkiblə davam edir.</HelpDef>
          <HelpDef term="Bir saat iş">bütün sex üçün bir qiymət; yeni sifarişlərin maya dəyəri bununla hesablanır.</HelpDef>
          <HelpDef term="Arxiv">daha hazırlamadığınız məhsul. Köhnə sifarişlər qalır.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="warning">Bir sifarişdə bir valyuta olur: məhsulun qiymətləri hansı valyutada yazılıbsa, o. Məzənnə ilə çevrilmə yoxdur.</HelpCallout>

      <HelpCallout kind="security">Material qiymətlərini və maya dəyərini yalnız xərcləri görməyə icazəsi olanlar görür.</HelpCallout>
    </div>
  )
}
