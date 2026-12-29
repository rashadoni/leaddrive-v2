"use client"

/** «Pul axını proqnozu» (/finance/forecast): the thirteen weeks, what can be done, «what if» and Monday's letter. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceForecastHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Şirkətin puluna cavabdehsiniz" goal="Pulun hansı həftə çatmayacağını əvvəlcədən görmək">
        Menyudan <HelpKey>Pul axını proqnozu</HelpKey> bölməsini açın. Yuxarıda ən çətin həftə və nə qədər çatmayacağı yazılır.
      </HelpScenario>

      <HelpSection title="13 həftəyə necə baxmalı">
        <HelpStep n={1}>
          <p>Bankın son çıxarışını <HelpKey>Bank</HelpKey> bölməsinə yükləyin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Proqnoz həmin qalıqdan başlayır. Çıxarış yoxdursa, CRM məbləğ demir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sütunlardan birinə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Altda həmin həftə gələn və gedən pul açılır: kimdən, kimə, hansı sənəd üzrə. «≈» işarəsi olan sətir son 3 ayın ortasıdır, sənədi hələ yoxdur.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Ehtiyat</HelpKey> məbləğini − və + ilə seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesablarda bundan az pul qalan həftələr sarı olur.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Çətin həftə üçün nə etməli">
        <HelpStep n={1}>
          <p><HelpKey>Nə etmək olar?</HelpKey> blokunda <HelpKey>Hesabla</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sütunlar dəyişir: borc yığılsa və ya təchizatçı gözləsə nə olacağını görürsünüz. Bu, heç nəyi yazmır və ödəmir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Yanındakı keçiddən hesabı və ya ödənişi açın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">İşi orada görürsünüz: müştəriyə xatırladırsınız, ödəniş gününü dəyişirsiniz.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Nə olar, əgər…">
        <HelpStep n={1}>
          <p><HelpKey>Nə olar, əgər…</HelpKey> görünüşünü açın, filial, kredit və ya yeni işçi seçin və rəqəmləri yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Üç ssenari görünür: gəlir gözlədiyiniz kimi, bir az çox və xeyli az olsa. Neçə aya ödəyəcəyi və pulun hansı həftə çatmayacağı yazılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bazar ertəsi məktubu">
        <HelpStep n={1}>
          <p><HelpKey>Bazar ertəsi məktubu</HelpKey> düyməsini basın, kimə gedəcəyini seçin və məktubu yandırın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər bazar ertəsi səhər saat 8-də bir səhifəlik məktub gedir. <HelpKey>İndi mənə göndər</HelpKey> onu dərhal yalnız sizə göndərir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>Gecikən borc proqnoza daxil deyil: pul gələnə qədər ona güvənmək olmaz. Müxtəlif valyutalar toplanmır.</p>
    </div>
  )
}
