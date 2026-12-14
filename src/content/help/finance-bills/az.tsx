"use client"

/** Finance → A/P: a supplier's bill — entered, corrected, paid (2026-12-14). The figures above the list are in "finance-overview". */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBillsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Mühasib və ya biznes sahibisiniz" goal="Kimə nə qədər borclu olduğunuzu bilmək və hesabların özünü əl altında saxlamaq">
        Açın: <HelpKey>Maliyyə</HelpKey>, sonra <HelpKey>Kreditor (A/P)</HelpKey> bölməsi. Burada təchizatçıların sizə yazdığı hesablar durur.
      </HelpScenario>

      <HelpSection title="Hesabı necə daxil etməli">
        <HelpStep n={1}>
          <p><HelpKey>Yeni hesab</HelpKey> düyməsini basın və təchizatçının adını yazmağa başlayın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Təchizatçılarınızın siyahısı. Lazım olan yoxdursa, elə burada yaratmaq olar. Sadəcə adı yazıb saxlamaq da olar: hesab təchizatçının kartı olmadan yadda qalacaq.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Nömrəni, hesabın nə üçün olduğunu, məbləği, valyutanı və hesabın tarixini yazın. Ödəniş müddəti məlumdursa, onu da göstərin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Nə çatmırsa, elə həmin xananın altında qırmızı ilə yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Fayl əlavə et</HelpKey> düyməsini basın və təchizatçının hesabını seçin: PDF, şəkil, Excel və ya Word, hər biri 9 MB-a qədər, ən çoxu 10 fayl. Sonra <HelpKey>Hesab yarat</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesab siyahıda görünəcək. Nömrənin yanındakı sancaq neçə fayl əlavə olunduğunu göstərir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Hesabı necə düzəltməli">
        <HelpStep n={1}>
          <p>Hesabın sətrində <HelpKey>Dəyiş</HelpKey> düyməsini və ya hesabın nömrəsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Eyni pəncərə: xanalar dolu, fayllar və ödənişlər də burada.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Lazım olanı düzəldin və <HelpKey>Yadda saxla</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Qalıq və status özü yenidən hesablanır. Ödənişlər yerində qalır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Ödənişi necə qeyd etməli">
        <HelpStep n={1}>
          <p><HelpKey>Ödə</HelpKey> düyməsini basın. Məbləğ ödənilməli qalıqdır, gün bu gündür; başqa cür ödəmisinizsə, dəyişin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Qalıq azalacaq, ödəniş isə göstərdiyiniz günlə «İcmal» və «Ödənişlər» bölmələrində görünəcək.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="CRM nəyə icazə vermir">
        <ul className="list-disc space-y-1 pl-5">
          <li>Ödənişi olan hesabın valyutasını dəyişməyə.</li>
          <li>Artıq ödənilmiş məbləğdən az məbləğ yazmağa.</li>
          <li>Eyni təchizatçının eyni ildə eyni nömrəli ikinci hesabını daxil etməyə. Başqa təchizatçıda nömrə eyni ola bilər.</li>
        </ul>
      </HelpSection>

      <HelpCallout kind="security">Hesabı və fayllarını «Maliyyə» açıq olan şəxslər görür. Fayllar şifrələnmiş saxlanılır. Hesabı və ya faylı yalnız administrator silə bilər; hesabla birlikdə onun ödənişləri və faylları da silinir.</HelpCallout>
    </div>
  )
}
