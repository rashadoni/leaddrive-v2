"use client"

/**
 * Finance — Maliyyə icmalı (Overview tab) help article (Azerbaijani).
 * Köhnə birgə "budgeting" məqaləsindən ayrılıb: yalnız
 * Maliyyə → İcmal tabını əhatə edir (il/dövr seçimi, Excel ixracı,
 * xəbərdarlıqlar, 5 kart, trend/struktur/yaş qrafikləri,
 * maliyyə xülasəsi). Kreditor/Fondlar/Ödənişlər tabları
 * AYRI səhifələrdir və bura DAXİL DEYİL.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function FinanceoverviewHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Maliyyəçi, biznes sahibi və ya rəhbərsiniz"
        goal="Bir ekranda nə qədər pul gəldiyini və getdiyini, sizə kimin, sizin kimə borclu olduğunuzu görmək və gecikmələri tez tutmaq"
      >
        Səhifəyə soldakı menyudan <HelpKey>Maliyyə</HelpKey> bölməsini açıb{" "}
        <HelpKey>İcmal</HelpKey> tabında qalmaqla çatırsınız (səhifə həmişə bu tabla açılır). Bütün
        rəqəmlər yalnız sizin təşkilatınızın məlumatından hesablanır. İcmal yalnız oxunan tablodur —
        burada heç nə yaratmırsınız, sadəcə baxır, dövr seçir və ixrac edirsiniz; faktiki faktura,
        ödəniş və fondlar qonşu tablardadır.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Başlıqda <HelpKey>Maliyyə</HelpKey> adı, yanında tur təkrarı və kömək düymələri var.
          Altında bölmələr durur: <HelpKey>İcmal</HelpKey>, <HelpKey>Kreditor (A/P)</HelpKey>,{" "}
          <HelpKey>Bank</HelpKey>, <HelpKey>Fondlar</HelpKey>, <HelpKey>Ödənişlər</HelpKey> və başqaları. Sizə kim borcludur —{" "}
          <HelpKey>Hesab-fakturalar</HelpKey> → <HelpKey>Müştərilər</HelpKey> görünüşündədir. Bu məqalə yalnız <strong>İcmal</strong> tabını izah edir.
          İcmal tabının yuxarısında <strong>Maliyyə icmalı</strong> başlığı və seçilmiş dövr (məs.
          «2026 ili üçün əsas göstəricilər» və ya tarix aralığı) yazılır; sağda dövr idarəetmələri və{" "}
          <HelpKey>Excel ixrac</HelpKey> düyməsi var. Altda — varsa — xəbərdarlıqlar zolağı, sonra beş
          kart, qrafiklər və maliyyə xülasəsi gəlir.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Daxil olub">Seçilmiş dövrdə müştərilərin ödənişləri — hesabın tarixinə görə yox, ödəniş gününə görə. Satış proqnozu doldurulubsa, rəqəmin altında «Satış planı» görünür.</HelpDef>
          <HelpDef term="Ödənilib">Təchizatçı hesablarının ödənişləri və icra olunmuş ödəniş tapşırıqları — bunlar da ödəniş gününə görə.</HelpDef>
          <HelpDef term="Fərq">Daxil olan minus ödənilən. Bu, mənfəət yox, pulun hərəkətidir.</HelpDef>
          <HelpDef term="Debitor (A/R)">Sizə borclu məbləğ; gecikmiş faktura varsa kartın altında sayı yazılır.</HelpDef>
          <HelpDef term="Kreditor (A/P)">Sizin borclu olduğunuz məbləğ; gecikmiş ödəniş varsa sayı göstərilir.</HelpDef>
          <HelpDef term="Satış planı">Satış proqnozundakı məbləğ. Pulun yanında duran plandır: ödəniş olmayan ay sıfır göstərir.</HelpDef>
          <HelpDef term="Debitor yaşı">Sizə borcun nə qədər köhnə olduğunu göstərən bölgü: vaxtı keçməyib, 1-30 gün, 31-60 gün, 61-90 gün və 90+.</HelpDef>
          <HelpDef term="Netto mövqe">Debitor mənfi Kreditor — kimə nə qədər borclu olduğunuzun ümumi balansı.</HelpDef>
          <HelpDef term="Valyuta">CRM-də məzənnə yoxdur, ona görə fərqli valyutalar toplanmır. Bir neçə valyutanız varsa, yuxarıda seçim çıxır: bütün kartlar və qrafiklər bir valyutanı göstərir.</HelpDef>
        </dl>
        <p>
          Aşağıda iki sıra qrafik durur: birincidə solda <strong>Aylar üzrə pul</strong>, sağda dairəvi{" "}
          <strong>Pul nəyə gedib</strong>; ikincidə solda <strong>Debitor yaşı</strong>, sağda isə bütün
          rəqəmlərin sətir-sətir toplandığı <strong>Maliyyə xülasəsi</strong> kartı.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: dövrü seç və göstəriciləri oxu">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı il açılan siyahısından il seçin (keçən il, cari il və gələn il variantları
            verilir).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Başlıq altındakı izah «&lt;seçilmiş il&gt; ili üçün əsas göstəricilər»ə dəyişir və bütün
            kartlar, qrafiklər və xülasə həmin ilin rəqəmləri ilə yenidən yüklənir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Konkret tarix aralığı istəyirsinizsə, il açılan siyahısının yanında <HelpKey>və ya</HelpKey>{" "}
            yazısından sonrakı iki tarix sahəsini doldurun — birinci «başlanğıc», ikinci «son» tarix.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər iki tarix dolanda başlıq altındakı izah «&lt;başlanğıc&gt; – &lt;son&gt;» aralığına
            keçir, il açılan siyahısı boz (deaktiv) olur və göstəricilər seçilmiş aralıq üzrə hesablanır.
            İkinci tarix birincidən əvvəl seçilə bilməz.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Tarix aralığını ləğv edib ilə qayıtmaq üçün yanında peyda olan <HelpKey>Dövrü sıfırla</HelpKey>{" "}
            düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər iki tarix sahəsi boşalır, il açılan siyahısı yenidən aktivləşir və göstəricilər həmin ilə
            qayıdır. <HelpKey>Dövrü sıfırla</HelpKey> düyməsi yalnız aralıq seçilmiş olanda görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Beş kartı oxuyun: daxil olub, ödənilib, fərq, debitor və kreditor.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Plan varsa, «Daxil olub» altında satış planı və ona nisbətən faiz görünür. Gecikmiş sənəd varsa,
            Debitor və Kreditor altında «&lt;say&gt; gecikmiş» yazılır; son ödəniş günü hələ gecikmə sayılmır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>Kartların altında «ödəniş tarixi məlum deyil» sətri varsa, onu oxuyun.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Bu, hesab ödənilmiş kimi qeyd olunub, ödənişin özü isə yazılmayanda çıxır: CRM pulun gəldiyini
            bilir, amma nə vaxt gəldiyini bilmir və onu hesabın ayında göstərir. Ayın rəqəmi dəqiq olsun deyə
            ödənişi hesabın özündə qeyd edin.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: xəbərdarlıqları yoxla">
        <HelpStep n={1}>
          <p>
            Kartların üstündəki <HelpKey>Xəbərdarlıqlar</HelpKey> zolağına baxın (problem yoxdursa
            bu zolaq ümumiyyətlə görünmür).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər xəbərdarlıq rəngli zolaq kimi çıxır: qırmızı (kritik), narıncı (xəbərdarlıq) və ya mavi
            (məlumat) — yanında uyğun ikona. Xəbərdarlıq müştərilərin gecikmiş hesabları və ya
            sizin gecikmiş ödənişləriniz barədədir — hansı valyutanı seçməyinizdən asılı olmayaraq, hamısı üzrə.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Xəbərdarlıqda <HelpKey>Aç</HelpKey> keçidi varsa onu basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sizi həmin problemin aid olduğu səhifəyə (məs. gecikmiş hesablar üçün borclu müştərilərin siyahısına)
            keçirir ki, oradan birbaşa hərəkət edə biləsiniz. Hər xəbərdarlıqda bu keçid olmaya da bilər.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: qrafikləri və xülasəni oxu">
        <HelpStep n={1}>
          <p>
            Soldakı enli <HelpKey>Aylar üzrə pul</HelpKey> qrafikinə baxın: daxil olub (yaşıl sütun),
            ödənilib (qırmızı sütun), fərq (mavi xətt) və varsa, satış planı (boz qırıq xətt).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kursoru üzərinə aparanda kiçik pəncərə həmin ayın rəqəmlərini seçilmiş valyutada göstərir. Ay
            adları sizin dilinizdə yazılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Sağdakı <HelpKey>Pul nəyə gedib</HelpKey> dairəvi qrafikinə baxın — ödənişlər hesabın
            kateqoriyası üzrə, kateqoriya yoxdursa, kimə ödənildiyinə görə bölünür.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Dairənin altında hər kateqoriya rəngli nöqtə, ad və faizlə sadalanır; ən böyük artıq
            kateqoriyalar «Digər» altında toplanır. Ödəniş olmayıbsa, «Bu dövrdə ödəniş olmayıb»
            yazılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Debitor yaşı</HelpKey> üfüqi sütun qrafikinə baxın — sizə borcun nə qədər köhnə
            olduğu (vaxtı keçməyib, 1-30, 31-60, 61-90, 90+ gün).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər yaş zolağı ayrı rənglə göstərilir; sütun üzərinə kursoru aparanda məbləğ valyuta ilə
            çıxır. Açıq debitor yoxdursa, «Debitor yaşı məlumatı yoxdur» yazılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Sağdakı <HelpKey>Maliyyə xülasəsi</HelpKey> kartını oxuyun — bütün əsas rəqəmlərin sətir-sətir
            siyahısı.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Satış planı, daxil olub, ödənilib, fərq, debitor, kreditor və{" "}
            <strong>Netto mövqe (A/R – A/P)</strong> — sətir-sətir, məbləğlərlə.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: hesabatı Excel-ə ixrac et">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Excel ixrac</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Cari görünüşün — seçdiyiniz il və ya tarix aralığının — maliyyə hesabatı Excel faylı kimi
            endirilir. Düyməyə basanda hər hansı dövr seçimi onsuz da nəzərə alınır, ona görə əvvəlcə
            istədiyiniz ili/aralığı seçin. Faylda bütün valyutalar var, hər biri öz sətrində.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          İl seçimi ilə tarix aralığı bir-birini əvəz edir: aralıq doldurulanda il açılan siyahısı
          deaktiv olur. Konkret rüb və ya ay üçün dəqiq mənzərə istəyirsinizsə tarix aralığından
          istifadə edin; bütün il üzrə müqayisə üçün isə il açılan siyahısı daha rahatdır.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          İcmal tabı yalnız mövcud məlumatı oxuyur — burada faktura və ya ödəniş{" "}
          <strong>dəyişdirilmir</strong>. Hesablardakı pul qalığı burada yoxdur: CRM əvvəldə nə qədər pul
          olduğunu bilmir və bank çıxarışını oxumur. Kart sıfır göstərirsə, bu dövrdə qeyd olunmuş ödəniş
          yoxdur.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün maliyyə göstəriciləri yalnız sizin təşkilatınızla məhdudlaşır — başqa təşkilatın
          rəqəmlərini görmürsünüz. Excel ixracı da eyni qaydada yalnız öz tenant-ınızın məlumatını
          ehtiva edir.
        </p>
      </HelpCallout>
    </div>
  )
}
