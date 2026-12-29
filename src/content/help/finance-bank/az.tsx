"use client"

/** Finance → Bank: the statement, the questions, came and went, the cash desk (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceBankHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Mühasib və ya biznes sahibisiniz" goal="Hesablarda və kassada nə qədər pul olduğunu bilmək və ödənişləri əl ilə qeyd etməmək">
        Menyudan <HelpKey>Bank</HelpKey> bölməsini açın. İnternet-bankdan çıxarış yükləyirsiniz: CRM qalığı göstərir, hansı hesabların ödənildiyini tapır, bilmədiyini isə sizdən soruşur.
      </HelpScenario>

      <HelpSection title="Çıxarışı necə yükləməli">
        <HelpStep n={1}>
          <p>Hələ hesab yoxdursa, <HelpKey>Hesab əlavə et</HelpKey> düyməsini basın: adı, bank və valyuta kifayətdir.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesab yuxarıda, qalıqların yanında görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>İnternet-bankda lazımi günlərin çıxarışını Excel (.xlsx), CSV, MT940 və ya 1C faylı kimi yükləyin. PDF uyğun deyil.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Fayl kompüterinizdədir. CRM bankın özü ilə bağlı deyil.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Çıxarış yüklə</HelpKey> düyməsini basın, hesabı seçin, sonra <HelpKey>Fayl seç</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Neçə sətrin oxunduğu və neçəsinin yeni olduğu yazılır, qalıq yenilənir.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>CRM cədvəli ilk dəfə görürsə, sütunları göstərir. Hər birinin altında nə olduğunu yoxlayın və <HelpKey>Düzdür, oxu</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Cavab yadda qalır: bu bankın növbəti çıxarışında soruşmayacaq.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="CRM-in tapdıqlarını təsdiqləyin">
        <HelpStep n={1}>
          <p><HelpKey>Baxıb təsdiqlə</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər sətirdə hansı hesabın ödənildiyi və CRM-in niyə belə düşündüyü yazılıb: nömrə, VÖEN, məbləğ.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Şübhəli olanın işarəsini götürün və <HelpKey>Təsdiqlə</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Ödənişlər bankdakı günlə yazılır, hesabların borcu azalır. İşarəsi götürülən sətir suallara keçir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Suallara cavab verin">
        <HelpStep n={1}>
          <p><HelpKey>Təsnif edilməmiş əməliyyatlar</HelpKey> görünüşündə bir sual durur: bank nə yazıb və CRM nə düşünür. Düzdürsə, <HelpKey>Hə, odur</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Ödəniş yazılır. Pul hesabdan azdırsa, nə qədər borc qalacağı əvvəlcədən yazılıb.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Başqa şeydirsə, yandakı düymələrdən seçin: <HelpKey>Bank komissiyası</HelpKey>, <HelpKey>Əmək haqqı</HelpKey>, <HelpKey>Vergi</HelpKey>, <HelpKey>Öz hesabımıza köçürmə</HelpKey>, ya da <HelpKey>Başqa hesab-faktura</HelpKey> və <HelpKey>Təchizatçının hesabı</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Öz hesablarınız arasında köçürmə nə gəlir, nə xərc sayılır. Eyni əməliyyat təkrar olunanda CRM əvvəlki cavabınızı təklif edir.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Bilmirsinizsə, <HelpKey>Bilmirəm, sonra</HelpKey>. Heç nə yazılmamalıdırsa, <HelpKey>Bu sətri nəzərə alma</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Növbəti sual açılır. Keçdiyiniz sual siyahıda qalır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bir köçürmə bir neçə hesabı ödəyibsə">
        <HelpStep n={1}>
          <p>Müştəri bir neçə hesabı bir köçürmə ilə ödəyibsə, CRM həmin hesabları özü işarələyir. Yoxlayın, lazım olsa, işarələri dəyişin. CRM təklif etməyibsə, sualın yanında <HelpKey>Bir neçə hesab</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Rəngli zolaq pulun necə bölündüyünü göstərir. Hər hesabın altında tam bağlandığı və ya nə qədər borc qalacağı yazılıb.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Pul artıq qalırsa, bunun nə olduğunu seçin: avans, başqa gəlir və ya qaytarılacaq pul. Sonra «Hə, 2 hesaba yaz» basın (düymədə hesabların sayı yazılır).</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər hesabın öz ödənişi bankdakı günlə yazılır. Səhvdirsə, <HelpKey>Səhvdir, hamısını geri al</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Avans qalıbsa, bu müştərinin növbəti göndərilmiş hesabını açın və «Avansdan 100,00 ₼ yaz» basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesabın borcu azalır, bankda heç nə dəyişmir: bu pul artıq gəlmişdi. Təchizatçıya qabaqcadan göndərdiyiniz pul da belə işləyir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Mədaxil və məxaric">
        <HelpStep n={1}>
          <p><HelpKey>Mədaxil və məxaric</HelpKey> görünüşünü açın və ayı, hesabı və ya kassanı seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yuxarıdakı üç rəqəm aşağıdakı siyahının cəmidir. <HelpKey>Gəlib</HelpKey> və ya <HelpKey>Gedib</HelpKey> üstünə basanda yalnız o tərəf qalır.</HelpCallout>
        </HelpStep>
        <dl className="rounded-md border p-3">
          <HelpDef term="Bank təsdiqləyib">Pul çıxarışda var və nə olduğu deyilib.</HelpDef>
          <HelpDef term="Yoxlanmayıb">Pul çıxarışda var, nə olduğu hələ deyilməyib. Məbləğ cəmə daxildir.</HelpDef>
          <HelpDef term="Çıxarışda yoxdur">Ödəniş əllə yazılıb, amma o günün çıxarışında yoxdur. Yoxlayın: bəlkə pul getməyib.</HelpDef>
          <HelpDef term="Günü məlum deyil">Hesab ödənilmiş kimi qeyd olunub, ödənişin özü yazılmayıb. Hesabın öz gününə qoyulub.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Hesablar və kassa">
        <HelpStep n={1}>
          <p><HelpKey>Hesablar</HelpKey> görünüşündə kassanın yanında <HelpKey>Qalığı yaz</HelpKey> düyməsini basın və kassada nə qədər pul olduğunu yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Kassa qalıqların yanında görünür. Sonra yazılan nağd ödənişlər onu özü dəyişir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Yüklədiyiniz fayllar aşağıdadır: <HelpKey>Endir</HelpKey> faylı qaytarır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Heç bir sətrinə cavab verilməyibsə, administrator çıxarışı silə bilər.</HelpCallout>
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
          <p>Cavabdan dərhal sonra ekranın aşağısındakı mesajda <HelpKey>Geri al</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sətir yenidən cavab gözləyir, yazdığı ödəniş silinir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sonra bunu administrator edir: <HelpKey>Mədaxil və məxaric</HelpKey> siyahısında ödənişi açır və <HelpKey>Səhvdir, yenidən yoxla</HelpKey> basır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Əllə yazılmış ödənişdə düymənin adı <HelpKey>Ödənişi geri al</HelpKey> olur.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="«Mühasibat» da işləyirsə">
        <HelpStep n={1}>
          <p>Hesabı uçot aparırsa, onun çıxarışına yalnız «Mühasibat»da cavab verilir: eyni əməliyyat iki dəfə yazılmır. <HelpKey>Çıxarışı aç</HelpKey> düyməsi ora aparır. Burada bütün gələn və gedən pul yenə görünür.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Uçota düşməyib</HelpKey> filtri müştərinin burada yazılmış, amma uçota düşməmiş ödənişlərini göstərir, məsələn, kartla ödənişi. <HelpKey>Uçota gətir</HelpKey> düyməsi hazır doldurulmuş sənədi açır.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p>Uçotun aparmadığı hesablar, məsələn, dollar hesabı, əvvəlki kimi burada yoxlanılır.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Eyni çıxarışı yenidən yükləmək dublikat yaratmır: CRM olan sətirləri tanıyır.</li>
          <li>Ödənişi əvvəl əllə yazmısınızsa, CRM bank sətrini ona bağlayır, ikinci dəfə yazmır.</li>
          <li>Çıxarış bir həftədən köhnədirsə, hesabın yanında yazılır.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Çıxarışı «Maliyyə» açıq olan əməkdaşlar görür. Fayl şifrələnmiş saxlanılır. Suallara ödəniş yaza bilən əməkdaşlar cavab verir.</HelpCallout>
    </div>
  )
}
