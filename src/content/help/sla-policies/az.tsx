"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SlaPoliciesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Dəstək komandasının rəhbəri və ya administrator" goal="Müştəriyə nə vaxt cavab veriləcəyini müəyyən etmək">
        <p>Müddətləri administrator dəyişir, qalanları yalnız görür.</p>
      </HelpScenario>
      <HelpSection title="Müddət qoymaq">
        <HelpStep n={1}><p>Hər prioritetin öz plitəsi var. <HelpKey>−</HelpKey> və <HelpKey>+</HelpKey> ilk cavabın və həllin vaxtını dəyişir.</p></HelpStep>
        <HelpStep n={2}><p>Aşağıdakı xətt nümunədir: müştəri saat 10:00-da yazıbsa, cavab və həll saat neçədə olacaq.</p></HelpStep>
        <HelpStep n={3}><p>Yeni müddət yalnız <HelpKey>Yadda saxla</HelpKey> basandan sonra işləyir və yeni müraciətlərə aiddir.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Gecikəndə nə olur?">
        <HelpStep n={1}><p>Qaydalar aşağıdadır: kimə xəbər getsin və ya prioritet qalxsın. Açar qaydanı işə salır və ya dayandırır.</p></HelpStep>
        <HelpStep n={2}><p>Yeni qayda yazmaq üçün <HelpKey>Qaydaları dəyiş</HelpKey>.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Yalnız iş saatları">
        <p>Adətən vaxt gecə və həftəsonu da gedir. <HelpKey>Cədvəl</HelpKey> görünüşündə qaydanı açın və iş təqvimini seçin, onda yalnız iş saatları sayılacaq.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Yerinə yetirə biləcəyiniz müddəti qoyun. Qısa, amma pozulan söz uzun sözdən pisdir.</p></HelpCallout>
    </div>
  )
}
