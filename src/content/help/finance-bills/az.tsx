"use client"

/** «Мы платим» (/finance/pay): the list, a new payment, the consent and the payment itself (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBillsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Təchizatçılara ödəniş edirsiniz" goal="Kimə, nə qədər və nə vaxt ödəyəcəyinizi görmək və pulun çatıb-çatmadığını bilmək">
        Menyudan <HelpKey>Kreditor borcları</HelpKey> bölməsini açın. Yuxarıda ödəyəcəyiniz ümumi məbləğ, altında ödənişlər durur. Bütün təchizatçı hesabları bir siyahıdadır.
      </HelpScenario>

      <HelpSection title="Pul çatırmı?">
        <HelpStep n={1}>
          <p><HelpKey>Pul çatırmı?</HelpKey> zolağında hesablardakı pul, sonra gecikən, bu həftənin və növbəti həftənin ödənişləri durur.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Pulun hansı günə qədər çatdığı və hamısını ödəmək üçün nə qədər çatmadığı yazılır. Pul bank çıxarışından götürülür: çıxarış yoxdursa, CRM məbləğ demir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sütunlardan birinin üstünə basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Siyahıda yalnız həmin sütunda sayılan ödənişlər qalır. Yenidən bassanız, hamısı qayıdır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Yeni ödənişi necə əlavə etməli">
        <HelpStep n={1}>
          <p><HelpKey>Yeni ödəniş</HelpKey> düyməsini basın. Hesab faylı (PDF və ya şəkil) varsa, <HelpKey>Fayl seç</HelpKey> ilə seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Da Vinci faylı oxuyur və xanaları doldurur. Yaşıl işarəli xanaları yandakı sənədlə tutuşdurun, səhv olanı düzəldin.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Fayl yoxdursa, üç suala özünüz cavab verin: kimə, nəyə görə və nə qədər, hansı günə qədər.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Nə çatmırsa, düymənin yanında yazılır. İcarə və internet kimi ödənişlər üçün <HelpKey>Hər ay təkrarlansın</HelpKey> seçin.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Siyahıya əlavə et</HelpKey> düyməsini basın. Məbləğ böyükdürsə, düymənin adı <HelpKey>Razılığa göndər</HelpKey> olur.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz"><HelpKey>Qaralama saxla</HelpKey> ödənişi hələ borc saymır: sonra açıb tamamlaya bilərsiniz.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="e-qaimə ilə gələn hesablar">
        <HelpStep n={1}>
          <p><HelpKey>Yoxlanmalıdır</HelpKey> qrupunda təchizatçıdan gələn, amma hələ baxılmayan qaimələr durur. <HelpKey>Yoxla</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Xanalar qaimədən dolur. Bu alış artıq siyahıdadırsa, CRM bunu deyir və qaiməni həmin hesaba bağlamağı təklif edir: borc iki dəfə yazılmır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Rəhbərin razılığı">
        <HelpStep n={1}>
          <p>Siyahının altında razılığın hansı məbləğdən lazım olduğu yazılıb. Bunu administrator dəyişir.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bu məbləğdən böyük ödəniş rəhbərin cavabını gözləyir, rəhbərə bildiriş gedir. Razılıq olmadan ödəniş yazılmır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Rəhbər <HelpKey>Razıyam</HelpKey> və ya <HelpKey>İmtina et</HelpKey> düyməsini basır. İmtina üçün səbəb lazımdır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Əlavə edən adama cavab bildirişlə gəlir. Məbləğ sonradan artsa, razılıq yenidən soruşulur. Öz əlavə etdiyi ödənişə razılığı yalnız administrator verə bilər.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Necə ödəməli">
        <HelpStep n={1}>
          <p>Sətirdə <HelpKey>Ödə</HelpKey> düyməsini basın. Təchizatçının hesab nömrəsini kopyalayıb pulu öz bankınızda göndərin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">CRM bankdan pul göndərmir, ödənişi qeyd edir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Hansı hesabdan, nə qədər və nə vaxt ödədiyinizi seçin, sonra <HelpKey>Ödədim, yaz</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hissə-hissə ödəmək olar: qalıq siyahıda qalır. Səhv yazılan ödənişi administrator geri götürür.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Bir neçə ödəniş üçün <HelpKey>Bu həftəninkini ödə</HelpKey> düyməsini basın. <HelpKey>Bank üçün siyahı</HelpKey> hesab nömrələri ilə Excel faylıdır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bank çıxarışı yüklənəndə CRM ödənişi orada tapır və bankın təsdiqlədiyi yazılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Siyahının digər görünüşləri">
        <HelpStep n={1}>
          <p><HelpKey>Təchizatçılar</HelpKey>: kimə nə qədər borclusunuz və ən köhnə borc neçə gün gecikir.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Hər ay</HelpKey>: hər ay özü yaranan ödənişlər. Sağdakı açar dayandırır və yenidən qoşur.</p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="«Mühasibat» da işləyirsə">
        <HelpStep n={1}>
          <p>Hesab uçota qəbul edilibsə, onun borcu orada aparılır və ödənişi də orada yazılır. Sətirdə <HelpKey>«Mühasibat»da ödənilir</HelpKey> yazılır, kartdakı <HelpKey>«Mühasibat»da ödə</HelpKey> düyməsi hazır doldurulmuş ödənişi açır.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Orada yazılan ödənişi burada təkrar yazmaq lazım deyil: qalıq özü azalır.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p>Əvvəlcə burada ödənilmiş, sonra uçota qəbul edilmiş hesabın kartı uçotda hələ nə qədər borc göründüyünü deyir.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Ödənişləri «Maliyyə» açıq olan işçilər görür. Administrator, menecer və maliyyəçi əlavə edir və ödənişi qeyd edir. Silmək və yazılmış ödənişi geri götürmək yalnız administratorun əlindədir. Fayllar şifrələnmiş saxlanılır.</HelpCallout>
    </div>
  )
}
