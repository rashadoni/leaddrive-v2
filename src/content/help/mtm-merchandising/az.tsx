"use client"

import { HelpCallout, HelpKey, HelpScenario, HelpSection } from "@/components/help/help-content"

export default function MtmMerchandisingHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz apteklərdəki məhsullara cavabdehsiniz" goal="Hansı aptekdə nəyin bitdiyini və stendlərin yerində olduğunu görmək">
        Agentlər aptekdəki ziyarətdə qısa yoxlama edir, siz isə nəticəni burada görürsünüz.
      </HelpScenario>

      <HelpSection title="Bir dəfə hazırlayın">
        <p><HelpKey>Parametrlər</HelpKey> düyməsini basın. <HelpKey>Məhsul əlavə et</HelpKey> ilə stoku yazılacaq məhsulları seçin: onlar 1C-dən və ya «Məhsullar və xidmətlər»dən götürülür. Bir neçəsini birdən seçib eyni brendi yaza bilərsiniz.</p>
        <HelpCallout kind="tip">Hər yoxlamanın üç səviyyəsi var: <HelpKey>Yoxdur</HelpKey>, <HelpKey>Var</HelpKey>, <HelpKey>Məcburi</HelpKey>. Məcburi olanı yoxlamadan agent ziyarəti bitirə bilmir.</HelpCallout>
      </HelpSection>

      <HelpSection title="Stok">
        <p>Sətirdə aptek, sütunda məhsul durur. Rəqəmin altında əvvəlki ziyarətdən fərq var. <HelpKey>Bitənlər</HelpKey> yalnız nəyinsə bitdiyi aptekləri göstərir.</p>
        <HelpCallout kind="tip">«Yoxlanmayıb» sıfır demək deyil: agent həmin məhsula rəqəm yazmayıb.</HelpCallout>
      </HelpSection>

      <HelpSection title="Stendlər">
        <p><HelpKey>Aptekə stend ver</HelpKey> basın, stendin adını, tarixi və aptekləri seçin. Agent növbəti ziyarətdə onun yerində olub-olmadığını şəkillə yazır.</p>
        <HelpCallout kind="tip">Stendi geri götürmüsünüzsə, <HelpKey>Geri götürüldü</HelpKey> basın: agent onu daha yoxlamır.</HelpCallout>
      </HelpSection>

      <HelpSection title="Vinillər">
        <p>Hər aptekin son ziyarəti: neçə vinil var, vəziyyəti necədir və agentin şərhi. Şəklin üstünə basanda böyük açılır.</p>
        <HelpCallout kind="tip">Şəkil hələ telefondadırsa, «Şəkil yoldadır» yazılır. İnternet olanda özü gəlir.</HelpCallout>
      </HelpSection>

      <HelpSection title="Agent telefonda nə edir">
        <p>Aptekdə ziyarətə başlayır və <HelpKey>Merçendayzinq</HelpKey> düyməsini basır. İçində stok, stendlər və vinillər var. İnternet yoxdursa, cavablar telefonda gözləyir və sonra özü göndərilir.</p>
      </HelpSection>
    </div>
  )
}
