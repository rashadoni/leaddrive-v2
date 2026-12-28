"use client"

/** The card of a company (companies/[id]) — help article (Azerbaijani). */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function CompanyDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz müştəri şirkətlərlə işləyirsiniz" goal="Şirkətin kartını açmaq, vəziyyəti görmək və növbəti addımı atmaq">
        Kart siyahıda şirkətə basanda açılır. Yuxarıdakı tünd zolaq vəziyyəti deyir və növbəti addımı təklif edir. Aşağıda əlaqə, bölmələr və təfərrüatlar var. Rolunuz üçün gizli olan sahə burada göstərilmir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>Zolaqda ad, vəziyyət («3 açıq sövdələşmə var», «Çoxdandır xəbər yoxdur», «Əlaqə şəxsi əlavə edin») və düymələr var. Sağda açıq sövdələşmələrin məbləği (hər valyuta ayrıca), kontaktlar, aktiv müqavilələr, son qeyd və şirkətin CRM-ə əlavə olunduğu gün göstərilir.</p>
        <p>«Çoxdandır xəbər yoxdur» o zaman çıxır ki, sövdələşmə açıqdır, son qeyd, zəng və ya məktub isə 30 gündən əvvəl olub.</p>
        <p>Zolağın altında telefon, e-poçt, sayt və şəhər var. Telefonun yanındakı düymə həqiqi zəng başladır.</p>
      </HelpSection>

      <HelpSection title="Növbəti addımı atın">
        <HelpStep n={1}>
          <p>Zolaqdakı açıq rəngli düyməyə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">İndi ən vacib olan budur: sövdələşməni açmaq, kontakt əlavə etmək, söhbəti qeyd etmək və ya sövdələşmə yaratmaq. Yanında hüququnuz olan digər düymələr durur.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Qeyd et</HelpKey> «Tarixçə» bölməsində formanı açır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Qeyd, zəng, məktub və ya görüş seçin, nə barədə razılaşdığınızı yazın və yadda saxlayın.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Yeni sövdələşmə</HelpKey> və <HelpKey>Yeni müqavilə</HelpKey> bu şirkəti özü yazır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yadda saxlayandan sonra sövdələşmə kartda görünür.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bölmələr">
        <HelpStep n={1}>
          <p><HelpKey>İcmal</HelpKey> — açıq sövdələşmələr, son qeydlər, imzalar, öz sahələriniz və şirkət haqqında məlumat.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sağda VÖEN, direktor, ünvan, məsul şəxs, kredit limiti və bank var. Boş sətirlər göstərilmir. Öz sahələri yerindəcə dəyişmək olar.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Kontaktlar</HelpKey> — şirkətin adamları.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yeni kontakt birbaşa bu şirkətdə yaranır, mövcud olanı tapıb bağlamaq da olar. Kontaktı şirkətdən çıxaranda o silinmir, CRM-də qalır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Sövdələşmələr</HelpKey>, <HelpKey>Lidlər</HelpKey> və <HelpKey>Müqavilələr</HelpKey> — şirkətlə bağlı hər şey.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Açmaq üçün sətrə basın. Lidləri və müqavilələri onlara girişi olanlar görür.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Tarixçə</HelpKey> — qeydlər, zənglər, məktublar, mesajlar, müraciətlər və sövdələşmələr, yenilər yuxarıda.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sövdələşmə və müraciət basanda açılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p><HelpKey>Zənglər</HelpKey> — son 20 zəng.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">İstiqamət, nəticə, müddət və kiminlə olduğu. Telefoniya qoşulmayıbsa, bölmə bunu deyir.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p><HelpKey>Qiymətləndirmə</HelpKey> yalnız qiymət profili olan şirkətlərdə var.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Xidmətləri görmək üçün kateqoriyaya basın.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Məlumatı dəyişin">
        <HelpStep n={1}>
          <p>Yuxarıda sağda <HelpKey>Redaktə et</HelpKey> düyməsinə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hazırkı məlumatlarla forma açılır. Yalnız ad məcburidir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Düzəldin və yadda saxlayın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Kart dərhal yenisini göstərir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">1C-dən gələn aptekin kartı «Sifarişlər» bölməsində açılır. Belə aptekin adı, ünvanı və telefonu 1C-də dəyişdirilir.</HelpCallout>
    </div>
  )
}
