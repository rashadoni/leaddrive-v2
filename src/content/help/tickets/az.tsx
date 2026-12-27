"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function TicketsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştərilərə cavab verən əməkdaş və ya onların rəhbəri" goal="Kimin cavab gözlədiyini görmək və vaxtında cavab vermək">
        <p>Səhifə özü yenilənir: yeni müraciət 20 saniyə ərzində görünür.</p>
      </HelpScenario>
      <HelpSection title="Hər şey bir baxışda">
        <HelpStep n={1}><p><HelpKey>Əsas iş</HelpKey> ən çox gözləyən müştərini göstərir: nə yazıb və nə qədər vaxt qalıb. <HelpKey>Cavab yaz</HelpKey> müraciəti açır, <HelpKey>Mən götürürəm</HelpKey> onu sizə verir, <HelpKey>Sonrakı</HelpKey> növbəti müştəriyə keçir.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Söz verdiyimiz vaxt</HelpKey> açıq müraciətlərdən neçəsinin vaxtında getdiyini sayır.</p></HelpStep>
        <HelpStep n={3}><p>Dörd rəf müraciətləri ayırır: <HelpKey>Əvvəlcə bunlar</HelpKey>, <HelpKey>Bizdən cavab gözləyir</HelpKey>, <HelpKey>Müştərinin cavabını gözləyirik</HelpKey>, <HelpKey>Həll olunub</HelpKey>. Rəfə basın, aşağıda məhz o müraciətlər qalacaq.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Vaxt zolağı nə deyir?">
        <p>Yaşıl: vaxt var. Narıncı: iki saatdan az qalıb. Qırmızı: söz verdiyimiz vaxt keçib. Müddətləri <HelpKey>Cavab müddətləri</HelpKey> bölməsində qoyursunuz.</p>
      </HelpSection>
      <HelpSection title="Yeni müraciət yazmaq">
        <HelpStep n={1}><p>Müştəri zəng edibsə, <HelpKey>Yeni müraciət</HelpKey> düyməsini basın, mövzunu, kateqoriyanı və müştərini yazın.</p></HelpStep>
        <HelpStep n={2}><p>Məcburi olan yalnız mövzudur. Qalanını sonra da yaza bilərsiniz.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Lövhə və siyahı">
        <p>Axtarışın yanındakı düymələr görünüşü dəyişir. Lövhədə kartı sütundan sütuna çəkmək olar, siyahıda filtrlər və bütün sütunlar var.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Müraciəti silmək onu tamam yox edir. İş bitibsə, silməyin: <HelpKey>Həll olundu</HelpKey> düyməsini basın, tarixçə qalsın.</p></HelpCallout>
    </div>
  )
}
