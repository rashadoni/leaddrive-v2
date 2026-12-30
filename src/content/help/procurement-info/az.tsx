"use client"

/** «Məlumat sorğuları» (Azərbaycan dili). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function ProcurementInfoHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Təchizat" goal="Nə alacağınızı dəqiqləşdirməzdən əvvəl kimin nə edə bildiyini öyrənmək">Bu, RFI-dir: qiymətsiz suallar. Təchizatçı linki açıb cavab yazır, qeydiyyat lazım deyil. Cavablar bir səhifədə yan-yana durur.</HelpScenario>
      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p><HelpKey>Yeni sorğu</HelpKey> basın. Mövzunu yazın, hazır suallardan seçin və ya özünüzünkünü əlavə edin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">«Cavab vacibdir» yanıbsa, təchizatçı o suala cavab verməsə göndərə bilmir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Təchizatçıları və son günü seçin, sonra <HelpKey>Göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">E-poçtu olana məktub gedir, olmayana linki WhatsApp-la özünüz göndərirsiniz. Susana proqram özü xatırladır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Cavabları oxuyun və <HelpKey>Uyğundur</HelpKey> ilə seçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Hər sualın altında hamının cavabı görünür: «Bəli» yaşıl, «Xeyr» qırmızı.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Tender keçir</HelpKey> düyməsi ilə davam edin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Seçdiyiniz təchizatçılar tenderdə artıq qeyd olunub.</HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpCallout kind="tip">Satınalma sorğusu hələ yoxdursa da soruşa bilərsiniz. Tender üçün isə sorğu lazımdır: onu seçmək təklif olunacaq.</HelpCallout>
      <HelpCallout kind="security">Təchizatçı başqa kimdən soruşduğunuzu görmür. Burada qiymət yoxdur, ona görə möhür də yoxdur: cavabı gələn kimi oxuyursunuz.</HelpCallout>
    </div>
  )
}
