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

      <HelpSection title="Hesabı fayldan necə doldurmalı">
        <HelpStep n={1}>
          <p><HelpKey>Yeni hesab</HelpKey> düyməsini basın və pəncərənin yuxarısında <HelpKey>Fayl seçin</HelpKey> ilə təchizatçının hesabını seçin: PDF və ya şəkil (JPG, PNG, WEBP). Eyni pəncərə yuxarı paneldəki <HelpKey>Da Vinci</HelpKey> düyməsindən də açılır — «Təchizatçı hesabını fayldan oxu».</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yarım dəqiqəyə qədər «oxunur» yazısı, sonra dolu xanalar: təchizatçı, nömrə, məbləğ, valyuta, tarix. Fayl xanaların yanında durur — tutuşdurmaq üçün.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Hər xananın yanındakı işarəyə baxın: <HelpKey>fayldan</HelpKey> — dəyər fayldan götürülüb; <HelpKey>faylda yoxdur</HelpKey> — faylda belə məlumat yoxdur, xana boşdur; <HelpKey>oxunmadı</HelpKey> — faylda var, amma oxumaq alınmadı. Boş xanaları özünüz doldurun, səhvi düzəldin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Xananı dəyişən kimi işarə itir: bu artıq sizin yazdığınızdır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Qaralama kimi saxla</HelpKey> düyməsini basın. Hər şey düzdürsə, siyahıda həmin sətirdə <HelpKey>İşə sal</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesab «Qaralama» statusu ilə siyahıda, oxunan fayl isə ona əlavə olunub. Qaralama borc sayılmır və gecikmiş olmur — yalnız «İşə sal»dan sonra.</HelpCallout>
        </HelpStep>
        <HelpCallout kind="security">Da Vinci özü heç nə saxlamır və ödəmir, faylda olmayan dəyəri də uydurmur. Oxunuş şirkətin süni intellekt limitindən ödənilir («Ayarlar → Sİ və xərclər»).</HelpCallout>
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
          <li>Qalandan çox ödəməyə və ya hesabı ikinci dəfə ödəməyə: nə düymə ilə, nə də ödəniş tapşırığı ilə.</li>
          <li>Ödənişi olan hesabı ləğv etməyə. Əvvəlcə administrator onu silir: <HelpKey>Dəyiş</HelpKey> → «Hesab üzrə ödənişlər» → <HelpKey>Ödənişi sil</HelpKey>.</li>
          <li>Eyni təchizatçının eyni ildə eyni nömrəli ikinci hesabını daxil etməyə. Başqa təchizatçıda nömrə eyni ola bilər.</li>
        </ul>
      </HelpSection>

      <HelpCallout kind="security">Hesabı və fayllarını «Maliyyə» açıq olan şəxslər görür. Fayllar şifrələnmiş saxlanılır. Hesabı və ya faylı yalnız administrator silə bilər; hesabla birlikdə onun ödənişləri və faylları da silinir.</HelpCallout>
    </div>
  )
}
