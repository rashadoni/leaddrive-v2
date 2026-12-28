"use client"

/** «Maliyyə parametrləri» (/finance/settings): the invoice on its own sheet, its letter, where the alerts come (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceSettingsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Şirkətin adından müştərilərə hesab göndərirsiniz" goal="Hesabın, məktubun və pul bildirişlərinin sizə uyğun olması">
        Menyuda <HelpKey>Maliyyə parametrləri</HelpKey> açın. Birinci vərəqdə müştərinizə gedən hesabın özü durur: dəyişmək istədiyiniz yerə basın, sağda sual açılır.
      </HelpScenario>

      <HelpSection title="Yeni şirkət: üç sual">
        <HelpStep n={1}>
          <p>VÖEN yazın və <HelpKey>Tap</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Şirkətin adı və ünvanı vergidən gəlir və dərhal hesabda görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>IBAN və bankın adını yazın, <HelpKey>Davam et</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Səhv IBAN qırmızı olur: CRM rəqəmləri özü yoxlayır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>ƏDV ödəyicisisiniz?</HelpKey> sualına cavab verin və <HelpKey>Hazırdır</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hesabın yekun məbləği dərhal dəyişir. İlk hesabı yaza bilərsiniz.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Hesabın bir yerini dəyişin">
        <HelpStep n={1}>
          <p>Vərəqdə şirkətin adına, nömrəyə, son günə, bank hesabına və ya imzaya basın. Siyahıdan da seçmək olar: <HelpKey>Nəyi dəyişək?</HelpKey></p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yazdıqlarınız vərəqdə dərhal görünür, üstündə «Hələ saxlanmayıb» yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Yadda saxla</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bundan sonra yazılan hesablar belə gedir. Göndərilmiş hesabların nömrəsi və son günü dəyişmir.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Rəng</HelpKey> yanında rəng seçin, <HelpKey>Şirkətiniz</HelpKey> bölməsində <HelpKey>Loqo yüklə</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Rəng və loqo vərəqdə, PDF-də, məktubda və müştərinin açdığı səhifədə eyni olur.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>İmza və möhür</HelpKey> bölməsində ağ kağızda çəkilmiş şəkli yükləyin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Ağ fonu CRM özü silir. İmza və möhür müştəriyə gedən hesabda və məktublarda durur.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Kartla ödənişi yandırın">
        <HelpStep n={1}>
          <p><HelpKey>Kartla ödəniş</HelpKey> açın, Kapital Bank-ın verdiyi giriş və parolu yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bunları bank müqavilə bağlayanda verir.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Yoxla və yandır</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">CRM əvvəlcə bankdan soruşur. Düz deyilsə, heç nə yanmır və səbəb yazılır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Məktubu yazın">
        <HelpStep n={1}>
          <p><HelpKey>Məktub</HelpKey> vərəqini açın və mətnin üstünə basıb yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Rəngli yerləri (şirkət, nömrə, məbləğ, son gün) CRM hər müştəri üçün özü doldurur.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sildiyiniz yeri sağdakı düymə ilə qaytarın, sonra <HelpKey>Özümə göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sınaq məktubu öz ünvanınıza gəlir. Müştəriyə heç nə getmir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bildirişlər hara gəlsin?">
        <HelpStep n={1}>
          <p><HelpKey>Bildirişlər</HelpKey> vərəqində hər sətir üçün <HelpKey>Proqramda</HelpKey>, <HelpKey>Telegram</HelpKey> və ya <HelpKey>Məktub</HelpKey> seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər basış dərhal saxlanır, sağda bildirişin necə gələcəyi görünür.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Telegram-ı qoşun</HelpKey> blokunda <HelpKey>Qoş</HelpKey> basın və botu maliyyə qrupunuza əlavə edin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">CRM qrupu özü tapır və adını göstərir. Nömrə köçürmək lazım deyil.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Qrupun yanında <HelpKey>Bura göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Qrupa bir sınaq mesajı gəlir. Botu kimsə qrupdan çıxarsa, burada yazılacaq.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>Hesabı, məktubu və kartla ödənişi administrator dəyişir, bildirişləri isə maliyyəni aparan əməkdaş da. Şirkətin rekvizitləri müqavilələrdəki «Bizim rekvizitlər» ilə eynidir: birini dəyişəndə o biri də dəyişir.</p>
    </div>
  )
}
