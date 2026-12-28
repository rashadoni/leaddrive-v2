"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ComplaintsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Şikayətlərə cavab verən əməkdaş və ya keyfiyyət üzrə məsul" goal="Ən təhlükəli şikayəti birinci həll etmək və heç birini itirməmək">
        <p>Hər şikayətin öz nömrəsi və riski var. Son vaxt qoyulubsa, o da kartda görünür.</p>
      </HelpScenario>
      <HelpSection title="Kartlar">
        <HelpStep n={1}><p>Yüksək riskli şikayətlər yuxarıda durur. Rəfə basın ki, yalnız həmin riski görəsiniz, bir də basın ki, hamısı qayıtsın.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Həll olundu</HelpKey> işi bitirir. <HelpKey>Rəhbərə ötür</HelpKey> şikayəti «Eskalasiya edilib» statusuna keçirir. Heç kimə məktub getmir.</p></HelpStep>
        <HelpStep n={3}><p>Şikayətin adına basın: cavab, məsul şəxs və tarixçə onun səhifəsindədir.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Cədvəl və Excel">
        <HelpStep n={1}><p><HelpKey>Cədvəl</HelpKey> görünüşündə brend, məhsul, risk və statusa görə filtrlər var.</p></HelpStep>
        <HelpStep n={2}><p>Digər əməliyyatlar düyməsi reyestri Excel-ə yükləyir və köhnə reyestri Excel-dən gətirir.</p></HelpStep>
      </HelpSection>
      <HelpCallout kind="tip"><p>Şikayət müraciətdən də yarana bilər: müraciətin səhifəsində <HelpKey>Şikayət kimi qeyd et</HelpKey>.</p></HelpCallout>
    </div>
  )
}
