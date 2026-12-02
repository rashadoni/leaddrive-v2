"use client"

/**
 * «Müddətlər və öhdəliklər» — kömək (Azərbaycan dilində). Müqavilə kartının bölməsi və
 * Müqavilələr → Müddətlər və öhdəliklər səhifəsi (/contracts/milestones). Qaydalar — src/lib/clm/contract-deadlines.ts.
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function contractsmilestonesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="İmzalanmış müqavilələri aparırsınız: hüquqşünas, mühasib, menecer"
        goal="Müqavilənin heç bir müddətini — öz və qarşı tərəfin — buraxmamaq"
      >
        Hər müqavilədə <HelpKey>Müddətlər və öhdəliklər</HelpKey> bölməsi var: kim, nəyi, hansı tarixədək edir,
        işçilərinizdən kim buna nəzarət edir və ona nə vaxt xatırlatmaq lazımdır.{" "}
        <HelpKey>Müqavilələr → Müddətlər və öhdəliklər</HelpKey> səhifəsi bütün müqavilələrin açıq müddətlərini toplayır.
      </HelpScenario>

      <HelpSection title="Hansı müddətlər olur">
        <dl className="rounded-md border p-3">
          <HelpDef term="Tarix">Adi müddət: filan günədək etmək.</HelpDef>
          <HelpDef term="Hər ay">Məsələn, «ayın 5-dək akt və e-qaimə». «Edildi»dən sonra müddət növbəti aya keçir və açıq qalır.</HelpDef>
          <HelpDef term="Hadisədən sonra">Məsələn, «inteqrasiya bitəndə 30 % hesab» və ya «pretenziyaya cavab — 10 iş günü». Hadisə baş verənədək tarix yoxdur; «Baş verdi» düyməsi tarixi qoyur: bu gün üstəgəl göstərilən günlər (iş günləri şənbə və bazarı keçir).</HelpDef>
          <HelpDef term="Kimin öhdəliyidir">«Biz» — biz edirik. «Qarşı tərəf» — müştəri və ya təchizatçı edir, sizin işçiniz isə bunun edildiyinə nəzarət edir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: müqavilə kartında müddət əlavə etmək">
        <HelpStep n={1}>
          <p>
            Müqaviləni və <HelpKey>Müddətlər və öhdəliklər</HelpKey> bölməsini açın, <HelpKey>Müddət əlavə et</HelpKey>{" "}
            düyməsini basın.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Nə etmək lazım olduğunu yazın, kimin öhdəliyi olduğunu və işçilərdən kimin nəzarət etdiyini, müddətin nə
            vaxt olduğunu (tarix, hər ay və ya hadisədən sonra) və neçə gün əvvəl xatırlatmağı seçin. Müqavilənin bəndi —
            istəyə görə.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Müddəti yadda saxla</HelpKey> düyməsini basın. Tarix və ya hadisə olmadan müddət yadda saxlanmır —
            CRM nəyin çatışmadığını deyəcək.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          İİ müqavilənin mətnini artıq oxuyubsa, müddətlərin altında «İİ mətndə müddətlər tapdı» bloku görünəcək.{" "}
          <HelpKey>Müddətlərə əlavə et</HelpKey> formanı doldurur: nə etmək lazımdır, bənd və «hadisədən N iş günü
          sonra». Kimin öhdəliyi və kimin nəzarət etdiyini özünüz seçin. Mətn oxunmayıbsa,{" "}
          <HelpKey>İİ ilə mətndə müddətləri tap</HelpKey> düyməsi var; müqavilələrin İİ ilə oxunmasını administrator
          «Ayarlar → AI Avtomatlaşdırma» bölməsində qoşur.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Xatırlatmalar">
        <p>
          Xatırlatma müddətə nəzarət edən şəxsə gəlir — zəngə və poçta, seçilmiş gün sayı qədər əvvəl və sonra müddət
          qeyd olunanadək hər gün. Heç kimin nəzarət etmədiyi müddət barədə administratorlar və menecerlər xatırlatma
          alır. Hadisə gözləyən müddət xatırlatmır: onun hələ tarixi yoxdur.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: «Müddətlər və öhdəliklər» səhifəsi">
        <HelpStep n={1}>
          <p>
            <HelpKey>Müqavilələr → Müddətlər və öhdəliklər</HelpKey> səhifəsini açın. Səhifə sizin nəzarət etdiyiniz
            müddətlərlə açılır (<HelpKey>Mənim</HelpKey>); <HelpKey>Hamısı</HelpKey> bütün işçilərin müddətlərini göstərir.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Müddətlər qruplara bölünüb: gecikən, bu həftə, bu ay, sonra və «tarix yoxdur — hadisədən sonra».{" "}
            <HelpKey>Biz</HelpKey> / <HelpKey>Qarşı tərəf</HelpKey> düymələri bir tərəfi saxlayır.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Edildi</HelpKey> və <HelpKey>Baş verdi</HelpKey> burada kartdakı kimi işləyir. Müqavilənin nömrəsi
            onun kartına keçiddir — müddəti orada dəyişir və silirlər.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          Yalnız təşkilatınızın müqavilələri görünür. Müddətləri müqavilələri aparan işçi əlavə edir və dəyişir;
          müddəti «Edildi» kimi ona nəzarət edən şəxs də qeyd edə bilər.
        </p>
      </HelpCallout>
    </div>
  )
}
