"use client"

/** Finance → Bank: the statement uploaded, its lines sorted out, a mistake undone (2026-12-15). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBankHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Mühasib və ya biznes sahibisiniz" goal="Hesablarda nə qədər pul olduğunu bilmək və ödənişləri əl ilə qeyd etməmək">
        <HelpKey>Maliyyə</HelpKey> bölməsində <HelpKey>Bank</HelpKey> vərəqini açın. Bura internet-bankdan çıxarış yüklənir: CRM hər hesabda qalığı göstərir və müştəri və təchizatçı hesablarından hansının ödəndiyini tapır.
      </HelpScenario>

      <HelpSection title="Çıxarışı necə yükləməli">
        <HelpStep n={1}>
          <p>Hələ hesab yoxdursa, hesabı əlavə edin: adı, bank, hesab nömrəsi (IBAN) və valyuta.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">«Qalıq ilk çıxarışdan sonra görünəcək» yazısı olan hesab kartı.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>İnternet-bankda lazımi günlər üçün çıxarışı Excel (.xlsx), CSV, MT940 və ya 1C üçün fayl kimi yükləyin. PDF uyğun deyil.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Fayl kompüterinizdədir.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Çıxarışı yüklə</HelpKey> düyməsini basın, hesabı və faylı seçin, sonra <HelpKey>Oxu</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Neçə sətrin oxunduğu və neçəsinin yeni olduğu yazılır. Hesab kartında çıxarışın son gününə qalıq görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>CRM sütunları tanımasa, cədvəli göstərəcək. Hər sütunun üstündə onda nə olduğunu seçin: tarix, mədaxil, məxaric, təyinat. <HelpKey>Çıxarışı oxu</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">CRM cavabı yadda saxlayır: bu bankın növbəti çıxarışını özü oxuyacaq.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Sətirlərə necə baxmalı">
        <HelpStep n={1}>
          <p><HelpKey>Baxılmalı</HelpKey> vərəqini açın. Hər sətrin altında CRM onun nəyə oxşadığını və niyə yazır: nömrə təyinatdadır, eyni VÖEN, eyni məbləğ.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">CRM əmin olanda yuxarıda «Hamısını təsdiqlə» düyməsi görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>İpucu düzdürsə, <HelpKey>Bəli, odur</HelpKey> düyməsini basın. Deyilsə — <HelpKey>Müştəri hesabını seç</HelpKey> və ya <HelpKey>Təchizatçı hesabını seç</HelpKey> və lazım olanı tapın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Ödəniş hesaba çıxarışda göstərilən günlə yazılır. Hesab ödənilmiş və ya qismən ödənilmiş olur.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Bank komissiyasını, əmək haqqını, vergiləri və ya öz hesablarınız arasında köçürməni <HelpKey>Digər…</HelpKey> ilə qeyd edin. Nəzərə alınmalı olmayanı — <HelpKey>Keç</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sətir «Baxılıb»a keçir. Öz hesablar arasında köçürmə nə gəlir, nə xərc sayılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Xərclərə necə baxmalı">
        <HelpStep n={1}>
          <p>Yuxarıda <HelpKey>Xərclərə nəzər</HelpKey> vərəqini açın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">CRM son 12 ayın çıxarışlarından baxmağa dəyən xərcləri göstərir: eyni ödəniş iki dəfə gedib, hər aylıq ödəniş bahalaşıb, sənədi olmayan məbləğ hər ay çıxır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Hər kartda cavab seçin: nə edəcəksiniz, ya da xərc düzdür.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Cavab yadda qalır və kart aşağı keçir. <HelpKey>Geri al</HelpKey> onu qaytarır. CRM özü heç nəyi ləğv etmir və geri istəmir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Səhvi necə düzəltməli">
        <HelpStep n={1}>
          <p><HelpKey>Baxılıb</HelpKey> vərəqini açın və sətrin yanında <HelpKey>Ləğv et</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sətir yenidən qərar gözləyir. Onun qeyd etdiyi ödəniş hesabdan silinir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Səhvən yüklənmiş çıxarışı, heç bir sətrinə baxılmayıbsa, «Yüklənmiş çıxarışlar» siyahısında silmək olar.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Çıxarış və sətirləri yox olur.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Eyni çıxarışı və ya üst-üstə düşən günlərin çıxarışını yenidən yükləmək dublikat yaratmır: CRM olan sətirləri tanıyır.</li>
          <li>Ödəniş artıq əl ilə qeyd olunubsa, CRM sətri ikinci dəfə yazmağı yox, onunla bağlamağı təklif edəcək.</li>
          <li>«İcmal»dakı qalıq son çıxarışlara görə seçilmiş valyutada bütün hesabların qalıqlarının cəmidir.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Çıxarışı və faylını «Maliyyə» açıq olan şəxslər görür. Fayl şifrələnmiş saxlanılır. Sətirlərə ödəniş qeyd edə bilənlər baxa bilər.</HelpCallout>
    </div>
  )
}
