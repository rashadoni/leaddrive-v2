"use client"

/** «Mənim işlərim» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingMyWorkHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Sexdə işləyən" goal="İndi nə etməli olduğunu görmək və işi qeyd etmək">
        Səhifə telefon üçündür. Burada yalnız sizə verilən mərhələlər var; qiymət və müştəri göstərilmir.
      </HelpScenario>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p>Yuxarıdakı işə baxın: nə, neçə ədəd, hansı ölçü, hansı günə. Çertyoj varsa, üstünə basıb böyüdün.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Ölçü və qeydlər çertyojun altında yazılıb.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>İşə başlayanda <HelpKey>Başladım</HelpKey>, bitirəndə <HelpKey>Hazırdır</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Növbəti mərhələ növbəti işçidə açılır, iş vaxtı özü yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Nəsə mane olursa, <HelpKey>Problem var</HelpKey> basın və səbəbi seçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Ustaya bildiriş gedir, sifariş lövhədə qırmızı görünür.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Aşağıda">
        <dl className="rounded-md border p-3">
          <HelpDef term="Sonra">sizin növbəti işləriniz. «Gözləyir» yazılıbsa, əvvəlki mərhələ hələ bitməyib.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">İş çoxdan başlayıbsa, <HelpKey>Hazırdır</HelpKey> basanda nə qədər çəkdiyi soruşulur: yalnız iş vaxtını yazın.</HelpCallout>

      <HelpCallout kind="security">Başqasının mərhələsini bitirmək olmaz; bunu menecer edə bilər.</HelpCallout>
    </div>
  )
}
