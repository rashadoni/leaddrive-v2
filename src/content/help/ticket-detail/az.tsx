"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function TicketDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Müştəriyə cavab verən əməkdaş" goal="Müraciəti oxumaq, cavab vermək və işi bitirmək">
        <p>Yazışma özü yenilənir, səhifəni təzələmək lazım deyil.</p>
      </HelpScenario>
      <HelpSection title="Müraciətin yolu">
        <HelpStep n={1}><p>Yuxarıda dörd addım var: <HelpKey>Gəldi</HelpKey>, <HelpKey>Kimsə baxır</HelpKey>, <HelpKey>Cavab verildi</HelpKey>, <HelpKey>Həll olundu</HelpKey>. Rəngli addım indi harada olduğunuzu göstərir.</p></HelpStep>
        <HelpStep n={2}><p>İş bitəndə <HelpKey>Həll olundu</HelpKey> düyməsini basın. Müştəri razı deyilsə, <HelpKey>Yenidən aç</HelpKey>.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Cavab yazmaq">
        <HelpStep n={1}><p><HelpKey>Müştəriyə</HelpKey> seçilibsə, müştəri yazdığınızı görür. <HelpKey>Komandaya qeyd</HelpKey> sarı rəngdədir və onu yalnız əməkdaşlar görür.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Da Vinci yazsın</HelpKey> cavabın qaralamasını hazırlayır. Oxuyun, düzəldin və özünüz göndərin.</p></HelpStep>
        <HelpStep n={3}><p>Fayl əlavə etmək olar: şəkil, PDF, Word və Excel, hər biri 10 MB-a qədər.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Bir düymə ilə">
        <HelpStep n={1}><p>Tez-tez təkrarlanan addımlar plitələrdədir. Basanda əvvəlcə nə dəyişəcəyi göstərilir, sonra təsdiq edirsiniz.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Şikayət kimi qeyd et</HelpKey> müraciəti şikayətlər reyestrinə salır. Bunu geri qaytarmaq olmur.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Sağdakı bloklar">
        <HelpStep n={1}><p><HelpKey>Vaxt</HelpKey> cavaba nə qədər qaldığını göstərir. <HelpKey>Kim baxır</HelpKey> müraciəti bir basışla başqasına verir, <HelpKey>Uyğun adamı tap</HelpKey> isə bilən adamı özü seçir.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Daha çox</HelpKey> altında köhnə, ətraflı forma durur: mövzu, prioritet, kateqoriya, zənglər və biliklər bazası.</p></HelpStep>
      </HelpSection>
      <HelpCallout kind="tip"><p>Bağlanmış müraciətə yazmaq olmur. Əvvəlcə onu yenidən açın.</p></HelpCallout>
    </div>
  )
}
