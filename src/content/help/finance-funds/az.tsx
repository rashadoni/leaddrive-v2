"use client"

/** «Məqsədli fondlar» (/finance/funds): what is free, an envelope and how it fills, what the bank sent (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceFundsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Şirkətin puluna siz cavabdehsiniz" goal="Nə qədər pulun həqiqətən sərbəst olduğunu bilmək və vergini, maaşı xərcləməmək">
        Menyuda <HelpKey>Məqsədli fondlar</HelpKey> açın. Yuxarıda sərbəst pulunuz yazılır: hesablarda və kassada olan minus ayırdığınız. Pul hesabınızda qalır, CRM bankda heç nə köçürmür.
      </HelpScenario>

      <HelpSection title="Zərf yaradın">
        <HelpStep n={1}>
          <p><HelpKey>Yeni zərf</HelpKey> basın və nəyə ayırdığınızı seçin: <HelpKey>Vergilər</HelpKey>, <HelpKey>Maaş</HelpKey>, <HelpKey>Ehtiyat</HelpKey> və ya başqa.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Vergi və maaş üçün CRM təxmini məbləği özü yazır: e-qaimələrə və əvvəlki aylara görə. Dəyişə bilərsiniz.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Məbləği və lazım olan günü yazın. Hər ay lazımdırsa, <HelpKey>Hər ay eyni gün lazımdır</HelpKey> işarəsini qoyun.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Gün yazmasanız, CRM nə vaxt yığılacağını deyəcək.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Necə dolsun?</HelpKey> sualında <HelpKey>Hər ödənişdən faiz</HelpKey>, <HelpKey>Hər ay məbləğ</HelpKey> və ya <HelpKey>Özüm ayıracağam</HelpKey> seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sağda dərhal görünür: məbləğ günə qədər yığılacaq, yoxsa nə qədər çatmayacaq.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Zərf yarat</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Zərf siyahıda görünəcək. Bundan sonra gələn müştəri ödənişlərindən pay özü ayrılacaq.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Pul ayırın və götürün">
        <HelpStep n={1}>
          <p>Zərfdə <HelpKey>Ayır</HelpKey> və ya <HelpKey>Götür</HelpKey> basın və məbləği yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yazarkən sərbəst nə qədər qalacağı görünür. Olandan çox ayırmaq olmur.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Səhv etmisinizsə, aşağıdakı bildirişdə <HelpKey>Qaytar</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər şey əvvəlki kimi olur. On dəqiqədən sonra bunu administrator edə bilər.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bank vergini və ya maaşı köçürəndə">
        <HelpStep n={1}>
          <p>CRM soruşur: məbləğ zərfdən götürülsün? <HelpKey>Hə, götür</HelpKey> və ya <HelpKey>Yox, qalsın</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sual burada və «Bank» bölməsində görünür. Cavabsız CRM heç nə götürmür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«Kreditor borcları» bölməsində ödənişi yazanda zərf seçilmiş olur. Lazım deyilsə, <HelpKey>Zərfdən götürmə</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Ödənişi geri qaytarsanız, pul da zərfə qayıdır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Alış ödənildi: zərfdə <HelpKey>Ödənilib</HelpKey> yazılır. Onu bağlayın və ya <HelpKey>Redaktə et</HelpKey> basıb yeni məqsəd yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər ay üçün olan zərf ödənişdən sonra özü növbəti ayın pulunu yığmağa başlayır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Zərfi açın">
        <HelpStep n={1}>
          <p>Zərfin adına basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Aylar üzrə necə dolduğu, günə qədər nə qədər olacağı və hər əməliyyatın səbəbi.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Özü dolur</HelpKey> blokunda düymə ilə qaydanı söndürün və ya yandırın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yandırandan sonra yalnız yeni ödənişlər sayılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Zərf lazım deyilsə, <HelpKey>Zərfi bağla</HelpKey> basın. Bunu administrator edir.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">İçindəki pul yenidən sərbəst olur, tarixçə qalır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>Son günə bir həftə qalmış pul çatmırsa, CRM administratora bildiriş göndərir. Sərbəst pul bank çıxarışına görə sayılır: çıxarış yoxdursa, bu məbləğ göstərilmir. Müxtəlif valyutalar toplanmır.</p>
    </div>
  )
}
