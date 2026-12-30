"use client"

/** Finance → E-qaimə: bringing the invoices in, answering, writing to payments, checks, purchases (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceEQaimeHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz mühasib və ya biznes sahibisiniz" goal="Elektron qaimələri ödənişlərlə bir yerdə görmək, əl ilə köçürməmək">
        Menyuda <HelpKey>E-qaimə</HelpKey> açın. e-Taxes portalındakı qaimələr burada işə görə düzülüb: hansı cavabınızı gözləyir, hansının ödənişi hələ yazılmayıb, nə ödənilib.
      </HelpScenario>

      <HelpSection title="Qaimələri necə yükləmək">
        <HelpStep n={1}>
          <p>İlk dəfə <HelpKey>Genişlənməni quraşdır</HelpKey> basın və dörd addımı edin. Bu, kompüterdə, Google Chrome-da edilir. Çıxardığınız qovluğu sonra silməyin: genişlənmə oradan işləyir. Chrome-da yandırdığınız «Developer mode» da yanılı qalsın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Portalda sağ aşağıda «LeadDrive · e-qaimə» düyməsi görünəcək.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>e-Taxes-ə həmişəki kimi, ASAN İmza ilə daxil olun və dövrü seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Genişlənmə qaimələri özü oxuyur və onlar LeadDrive-da görünür. Portalın şifrəsini istəmir.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Sonra <HelpKey>Yenilə</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yuxarıda qaimələrin axırıncı dəfə nə vaxt və kim tərəfindən oxunduğu yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Səhifənin üstündə <HelpKey>Genişlənmənin yeni versiyası çıxıb</HelpKey> yazılıbsa, <HelpKey>Necə yeniləməli</HelpKey> basın və dörd addımı edin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Köhnə genişlənməni silirsiniz, yenisini fayldan quraşdırırsınız. Səhifəni yeniləyəndən sonra bildiriş itir. Genişlənmə özü yenilənmir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Qaimələr özü gəlsin">
        <HelpStep n={1}>
          <p><HelpKey>Özü yenilənsin</HelpKey> düyməsini, sonra <HelpKey>Portala daxil ol</HelpKey> düyməsini basın və bir dəfə ASAN İmza ilə daxil olun.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Chrome və portal tabı açıq olduqca yeni qaimələr özü oxunur: əvvəlcədən hər 15 dəqiqədən bir, 9-dan 18-dək, iş günləri.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Tənzimlə</HelpKey> düyməsini basıb saatları, nə qədər tez-tez oxunacağını və yeni qaimədən kimin xəbər tutacağını seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Yanında gününüzün necə keçəcəyi yazılır. Proqram qaiməni özü təsdiq etmir və ödənişə yazmır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Portal girişi bağlayıb</HelpKey> yazılıbsa, <HelpKey>Yenidən daxil ol</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Buraxılan vaxtın qaimələri də oxunur. Daxil olmasanız, proqram bildirişlə xatırladır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Qaimələrə cavab verin">
        <HelpStep n={1}>
          <p>Siyahının yuxarısında <HelpKey>Cavabınızı gözləyir</HelpKey> durur, ən köhnəsi birinci. <HelpKey>e-Taxes-də aç</HelpKey> basın və qaiməni portalda təsdiqləyin və ya ondan imtina edin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">LeadDrive portalda heç nə imzalamır və dəyişmir: cavabı yalnız siz verirsiniz.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Qayıdın və <HelpKey>Yenilə</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Təsdiqlənən qaimə <HelpKey>Ödənişi yazılmayıb</HelpKey> qrupuna keçir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Hesabdan e-qaimə göndərin">
        <HelpStep n={1}>
          <p>Şirkətinizdə bu imkan açıqdırsa, hesabın kartında <HelpKey>E-qaimə göndər</HelpKey> düyməsi var. Bir neçə hesab üçün «E-qaimə» səhifəsində <HelpKey>Göndəriləcək</HelpKey> bölməsini açın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Mallar, məbləğ və ƏDV hesabdan özü keçir. Çatışmayan vergi kodu bir dəfə soruşulur və yadda saxlanır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Portala yüklə</HelpKey> basın və e-Taxes-ə öz şirkətiniz kimi daxil olun.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Genişlənmə portalda qaralama yazır. İmzasız heç nə göndərilmir. Portal qəbul etməsə, səbəbini LeadDrive-da görəcəksiniz.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Portalda, LeadDrive pəncərəsində <HelpKey>İmzala</HelpKey> basın. Dörd rəqəmli kod telefonunuzdakı ilə eynidirsə, PIN2-ni telefonda yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">E-qaimənin nömrəsi hesaba yazılır. PIN LeadDrive-a gəlmir. Müştərinin cavabını <HelpKey>Yenilə</HelpKey> gətirir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Qaiməni ödənişə yazın">
        <HelpStep n={1}>
          <p><HelpKey>Ödənişə yaz</HelpKey> basın və nə vaxta qədər ödəyəcəyinizi seçin: <HelpKey>Bu gün</HelpKey>, 15 və ya 30 gün, <HelpKey>Başqa gün</HelpKey>.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Basmazdan əvvəl «Kreditor borcları» bölməsində hansı məbləğin və son günün görünəcəyi yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Yenə <HelpKey>Ödənişə yaz</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Səhv etmisinizsə, aşağıdakı bildirişdə <HelpKey>Geri al</HelpKey>. Bu qaimə üzrə ödəmək lazım deyilsə, <HelpKey>Ödəniş lazım deyil</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Belə hesab artıq əl ilə yazılıbsa, sətirdə <HelpKey>Cavab ver</HelpKey> durur. Budursa, <HelpKey>Hə, budur</HelpKey>, başqadırsa, <HelpKey>Yox, başqa alışdır</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Qaimə yazılmış hesaba bağlanır, borc iki dəfə yazılmır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Qaiməni açın">
        <HelpStep n={1}>
          <p>Siyahıda şirkətin adına basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Mallar, say və qiymət, qaimədəki kimi, PDF-i, ödənişi və gəlişdən ödənişə qədər yolu.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Qiymət qalxıb</HelpKey> və ya <HelpKey>Qiymət düşüb</HelpKey> blokuna baxın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Malın qiyməti həmin təchizatçıdan əvvəlki alışdan nə qədər dəyişib.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Kimlə işlədiyinizi yoxlayın">
        <HelpStep n={1}>
          <p><HelpKey>Yoxlama</HelpKey> bölməsini açın və yoxlama düyməsini basın: bir dəfəyə 10 şirkətə qədər.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">LeadDrive vergi orqanının açıq reyestrindən soruşur: şirkət fəaliyyətdədirmi, vaxtı keçmiş borcu varmı, riskli siyahıdadırmı.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Qeydi olan şirkətdə <HelpKey>Bax</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bu, baxmaq üçün səbəbdir, ittiham deyil. Yoxlanılmamış şirkəti ekran təmiz adlandırmır.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Alış və satış">
        <HelpStep n={1}>
          <p><HelpKey>Alış və satış</HelpKey> bölməsini açın, ay və ya il seçin.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">ƏDV-siz nə qədər almısınız və bu, əvvəlki ayın həmin günlərindən nə qədər çox və ya azdır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Nəyin qiyməti dəyişib?</HelpKey>, <HelpKey>Kimdən alırsınız</HelpKey> və <HelpKey>Nə alırsınız</HelpKey> bloklarına baxın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Artıq ödənilən məbləğ seçilmiş dövrdən əvvəlki qiymətə görə sayılıb.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Qruplar nə deməkdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="Ödənişi yazılmayıb">Qaimə təsdiqlənib, amma «Kreditor borcları»nda hələ yoxdur.</HelpDef>
          <HelpDef term="Yazılıb və ödənilib">Ödəniş yazılıb və ya ödənilib, qaimə uçota qəbul edilib, ya da ödəmək lazım deyil.</HelpDef>
          <HelpDef term="Müştəri imtina edib">Müştərinin imtina etdiyi göndərilən qaimə: e-Taxes bu satışı saymır.</HelpDef>
          <HelpDef term="Ləğv edilib">Heç bir cəmə daxil deyil.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Qaimələri cədvəl kimi yükləmək üçün <HelpKey>Excel</HelpKey> basın: hər mal ayrıca sətirdə.</li>
          <li>Bir neçə şirkətinizin qaimələri varsa, lazım olanı yuxarıda seçin.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Qaimələri «Maliyyə» açıq olan əməkdaşlar görür. Ödənişə yazmağı və şirkət yoxlamağı ödəniş yaza bilənlər edir.</HelpCallout>
    </div>
  )
}
