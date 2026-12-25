"use client"

/**
 * Social Monitoring — help article (Azerbaijani).
 * Video-script format. Yalnız Sosial Monitorinq səhifəsini əhatə edir:
 * hesab əlavə etmə/qoşma, sorğu (poll), qeydlər lentinin idarəsi (ton,
 * status, cavab), qeydi bilet/lid/tapşırığa çevirmə və FB/IG inbox qoşma.
 * Səhifə komponenti: src/app/(dashboard)/social-monitoring/page.tsx
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function SocialMonitoringHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="SMM mütəxəssisi, dəstək və ya satış komandasısınız"
        goal="Sosial şəbəkələrdə brendinizin qeydlərini bir lentdə toplamaq, tonunu qiymətləndirmək, cavab vermək və lazım olanı biletə, lidə və ya tapşırığa çevirmək"
      >
        Səhifə sol menyudakı <HelpKey>Sosial Monitorinq</HelpKey> bölməsindən açılır. Bütün hesablar,
        qeydlər və statistika yalnız sizin təşkilatınıza aiddir. Lent canlıdır — siz hesab qoşduqca,
        sorğu etdikcə və ya bir qeydi emal etdikcə yuxarıdakı statistika kartları və lent dərhal
        yenilənir.
      </HelpScenario>

      <HelpSection title="Panel: günə buradan başlayın">
        <p><HelpKey>Panel</HelpKey> əvvəlcə qərar gözləyən narazı yazını göstərir, sonra insanların nə düşündüyünü, harada və hansı günlər yazdığını. İstənilən rəqəmə basın: məhz həmin yazılar açılacaq.</p>
        <p>Sarı zolaq harada avtomatik axtarılmadığını deyir. Orada yazı görünməməsi heç nə yazılmayıb demək deyil.</p>
      </HelpSection>

      <HelpSection title="Tapıntılar: brendiniz haqqında yazılanlara necə baxmalı">
        <HelpStep n={1}>
          <p>Menyuda <HelpKey>Tapıntılar</HelpKey> bölməsini açın. Baxılmamış yazılar birinci görünür, narazılar ən yuxarıda. Üstündəki düymələrlə brendi, yazının yerini və rəyi seçin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Hər yazıda kimin, harada və nə vaxt yazdığı göstərilir, brendinizin adı mətndə rənglənir. <HelpKey>Paylaşımı aç</HelpKey> orijinalı yeni pəncərədə açır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Yazıda <HelpKey>Qərar ver</HelpKey> düyməsini basın: <HelpKey>Cavab hazırla</HelpKey>, <HelpKey>Tapşırıq ver</HelpKey> və ya <HelpKey>Dəstəyə ötür</HelpKey>. Heç nə lazım deyilsə, <HelpKey>Baxdım, heç nə lazım deyil</HelpKey>. Hüquqi iş, lid və «Bizim haqda deyil» <HelpKey>Daha çox</HelpKey> altındadır.</p>
          <HelpCallout kind="tip" label="Bilməyiniz vacibdir">CRM paylaşımın altına özü heç nə yazmır: AI mətni hazırlayır, siz kopyalayıb paylaşımın altında göndərirsiniz, sonra <HelpKey>Cavab yazdım</HelpKey> basırsınız.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Narazı yazı çoxdursa, <HelpKey>Bir-bir bax</HelpKey> onları növbə ilə göstərir. Qalanlarını <HelpKey>Narazı olmayanların hamısına baxdım</HelpKey> düyməsi bir dəfəyə bağlayır, narazılara toxunmur.</p>
        </HelpStep>
        <p>Tapşırıq, müraciət və ya lid yaratdığınız yazı iş bitənə qədər <strong>İşdədir</strong> bölməsində durur, sonra özü <strong>Baxılıb</strong> bölməsinə keçir.</p>
        <p><HelpKey>Əmin deyilik</HelpKey> bölməsində axtarış sizdən soruşur: bu yazı sizin brend haqqındadır? <HelpKey>Öz paylaşımlarınız</HelpKey> isə öz səhifələrinizin yazdıqlarını ayrıca saxlayır. Yazılar 30 gün saxlanılır.</p>
      </HelpSection>

      <HelpSection title="Brendlər: kimi, hansı sözlərlə və harada axtarırıq">
        <p><HelpKey>Brendlər</HelpKey> bölməsində brendi açın. Adın başqa yazılışlarını əlavə edin və ya silin, axtarılan yerləri seçin, sonra <HelpKey>Yadda saxla</HelpKey> basın: axtarış növbəti dəfə yeni sözlərlə gedəcək. <strong>Bunlar sizin haqda deyil</strong> siyahısındakı sözlər olan yeni yazılar göstərilmir.</p>
        <p><HelpKey>Dayandır</HelpKey> brendin bütün axtarışını bir dəfəyə saxlayır, tapılanlar yerində qalır. <HelpKey>İzləməyə başla</HelpKey> onu qaytarır. Dayandırılmış brendin sözlərini dəyişmək onu yandırmır.</p>
        <HelpCallout kind="tip" label="Bilməyiniz vacibdir">Paylaşımların altındakı şərhlərin axtarışı ödənişlidir. Siz özünüz yandırmayana qədər işləmir.</HelpCallout>
      </HelpSection>

      <HelpSection title="Hesabat: dövrün xülasəsi, PDF və həftəlik məktub">
        <p><HelpKey>Hesabat</HelpKey> bölməsində brendi və dövrü seçin: neçə yazı tapılıb, neçəsi narazıdır, harada yazıblar və nə qərar verilib. <HelpKey>PDF endir</HelpKey> bu vərəqi fayl kimi verir, <HelpKey>Excel endir</HelpKey> isə dövrün bütün yazılarını.</p>
        <p><HelpKey>Hər bazar ertəsi e-poçtla göndər</HelpKey> yandırılanda seçdiyiniz şəxslər bitən həftənin hesabatını alır. Yazı tapılmayan həftədə məktub getmir. Məktubun necə göründüyünə baxmaq üçün <HelpKey>Keçən həftəni mənə göndər</HelpKey> basın.</p>
      </HelpSection>

      <HelpSection title="Səhifədə nə var">
        <p>
          Başlıqda narıncı radio ikonası ilə <HelpKey>Sosial Monitorinq</HelpKey> adı və altında
          «Sosial şəbəkələrdə brend qeydlərini izləyin» izahı var. Sağ yuxarıda bir neçə düymə durur:{" "}
          <HelpKey>AI</HelpKey> (AI avtomatlaşdırma tənzimləmələrinə keçid), <HelpKey>Hamısını yenilə</HelpKey>{" "}
          (bütün hesabları bir dəfəyə sorğu edir), <HelpKey>Twitter-i qoş</HelpKey> və{" "}
          <HelpKey>Hesab əlavə et</HelpKey>. Bağlı Facebook/Instagram hesabı varsa, əlavə olaraq{" "}
          <HelpKey>Inbox-a əlavə et</HelpKey> və <HelpKey>Söhbətləri idxal et</HelpKey> düymələri də görünür.
        </p>
        <p>
          Aşağıda sırayla: (lazım olduqda) Facebook/Instagram birbaşa mesaj problemini bildirən sarı{" "}
          <strong>yenidən qoş</strong> banneri, onboarding addımları siyahısı, «Bilirsinizmi?» ipucu kartı,
          AI avtomatlaşdırmaya keçid kartı, beş statistika kartı, analitika paneli,{" "}
          və <strong>İzlənən hesablar</strong> bloku gəlir.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Hesab (handle)">İzlədiyiniz platforma profili və ya səhifə — platforma nişanı, adı və açar sözləri ilə.</HelpDef>
          <HelpDef term="Qeyd (mention)">Brendinizin və ya açar sözünüzün keçdiyi post/şərh — müəllif, mətn, ton, əhatə və cəlb göstəriciləri ilə lentdə bir kart kimi görünür.</HelpDef>
          <HelpDef term="Ton (sentiment)">Qeydin müsbət, neytral və ya mənfi qiymətləndirilməsi — baş barmaq yuxarı/aşağı və ya tire ikonası ilə göstərilir.</HelpDef>
          <HelpDef term="Status">Qeydin emal vəziyyəti: Yeni, Baxıldı, Cavab verildi, Nəzərə alınmadı və ya çevrilmiş (Bilet/Lid/Tapşırıq).</HelpDef>
          <HelpDef term="Açar sözlər (keywords)">Hesaba bağlı vergüllə ayrılmış sözlər; şərh və ya tag olunmuş post bunlardan birini ehtiva edirsə, qeyd onlarla işarələnir.</HelpDef>
          <HelpDef term="Sorğu (poll)">Platformadan yeni şərh və qeydləri çəkib lentə yükləyən əməliyyat.</HelpDef>
          <HelpDef term="Əhatə / Cəlb">Qeydin neçə nəfərə çatdığı (əhatə) və neçə reaksiya/şərh aldığı (cəlb) göstəriciləri.</HelpDef>
        </dl>
        <p>
          Beş statistika kartı bunlardır: <strong>Ümumi qeydlər</strong>, <strong>Yeni</strong>,{" "}
          <strong>Müsbət</strong>, <strong>Mənfi</strong> və <strong>Yaradılan biletlər</strong>.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: izləmək üçün hesab əlavə et">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Hesab əlavə et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Hesab əlavə et» başlıqlı pəncərə açılır. İçində <strong>Platforma</strong> açılan siyahısı
            var (X, Instagram, Facebook, Telegram, VK, YouTube, TikTok).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Platformanı seçin. <strong>X</strong>, <strong>Telegram</strong> və{" "}
            <strong>VK</strong> kimi açıq axtarış platformaları üçün <HelpKey>Hesab / səhifə *</HelpKey>{" "}
            sahəsinə @brend və ya səhifə adını yazın, istəsəniz <HelpKey>Əlavə açar sözlər (vergüllə)</HelpKey>{" "}
            sahəsini doldurun, sonra <HelpKey>Əlavə et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hesab adını yazana qədər <HelpKey>Əlavə et</HelpKey> düyməsi qeyri-aktiv qalır. Əlavə
            etdikdən sonra pəncərə bağlanır və hesab aşağıdakı <strong>İzlənən hesablar</strong> blokunda
            platforma nişanı ilə peyda olur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Facebook</strong>, <strong>Instagram</strong>, <strong>TikTok</strong> və{" "}
            <strong>YouTube</strong> seçsəniz, hesab adı sahəsi yerinə sarı izah qutusu və qoşulma düyməsi
            çıxır (məsələn <HelpKey>Facebook Səhifəni qoş</HelpKey>) — çünki bu platformalarda yalnız öz
            hesablarınızı, OAuth ilə daxil olaraq izləyə bilərsiniz.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Bu platformalar üçün adi <HelpKey>Əlavə et</HelpKey> düyməsi göstərilmir; yalnız sarı qeyd və
            qoşulma düyməsi olur. Düyməni bassanız müvafiq platformanın giriş səhifəsinə yönləndirilirsiniz.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: hesabı sorğula və açar sözlərini düzəlt">
        <HelpStep n={1}>
          <p>
            <strong>İzlənən hesablar</strong> blokunda hər hesab kiçik bir nişan kimi görünür: platforma
            etiketi, adı, açar söz düyməsi və silmə (✕) düyməsi. X/Facebook/Instagram kimi qoşulmuş
            hesablarda əlavə olaraq <HelpKey>İndi sorğu et</HelpKey> (↻) ikonası da olur.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Heç hesab yoxdursa, blokda «Hələ hesab yoxdur. Başlamaq üçün əlavə edin.» mətni durur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Bir hesabın yeni qeydlərini çəkmək üçün onun ↻ <HelpKey>İndi sorğu et</HelpKey> ikonasını
            basın. Bütün hesabları birdən sorğulamaq üçünsə yuxarıdakı <HelpKey>Hamısını yenilə</HelpKey>{" "}
            düyməsindən istifadə edin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sorğu gedərkən düymədəki ikona fırlanır və mətn «Sorğu…»-ya keçir. Bitdikdə neçə qeyd
            yükləndiyini bildirən bir bildiriş (alert) çıxır, sonra lent və statistika kartları yenilənir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Hesabın açar sözlərini dəyişmək üçün nişandakı açar söz düyməsini basın (açar söz yoxdursa{" "}
            <HelpKey>+ açar</HelpKey>, varsa <HelpKey>+ N açar</HelpKey> kimi görünür).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Açar sözləri redaktə et» pəncərəsi açılır; vergüllə ayrılmış açar sözləri daxil edib{" "}
            <HelpKey>Yadda saxla</HelpKey> basın. Altda izah var: bu sözlərdən biri şərh və ya tag olunmuş
            postda keçdikdə qeyd «matchedTerm» kimi işarələnir və analitikada görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Hesabı izləmədən silmək üçün nişanın sonundakı ✕ düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Bu hesabı izlənmədən silmək?» təsdiq sorğusu çıxır. Təsdiqlədikdən sonra hesab blokdan çıxır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: Facebook/Instagram birbaşa mesajlarını inbox-a qoş">
        <HelpStep n={1}>
          <p>
            Bağlı Facebook və ya Instagram hesabınız olduqda sağ yuxarıda <HelpKey>Inbox-a əlavə et</HelpKey>{" "}
            düyməsi görünür — basın ki, səhifələrinizin birbaşa mesajları omni-channel inbox-a düşsün.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Düymə işləyərkən ikona pulsasiya edir. Bitdikdə neçə səhifənin qoşulduğunu bildirən bildiriş
            çıxır. Bəzi səhifələrdə icazə çatışmırsa, qismən qoşulma barədə xəbərdarlıq verilir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Köhnə yazışmaları da gətirmək üçün <HelpKey>Söhbətləri idxal et</HelpKey> düyməsini basın — bu,
            mövcud Messenger və Instagram Direct söhbət tarixçəsini bir dəfəlik inbox-a yükləyir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            İdxal gedərkən ikona pulsasiya edir, sonra neçə söhbət və mesajın idxal olunduğunu bildirən
            bildiriş çıxır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Səhifələr qoşulub, amma Meta birbaşa mesajları çatdırmırsa, yuxarıda sarı{" "}
            <strong>«Facebook/Instagram birbaşa mesajları aktiv deyil»</strong> banneri çıxır — oradakı{" "}
            <HelpKey>Yenidən qoş</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Düymə sizi Facebook giriş axınına yönləndirir. Yenidən qoşulma uğurlu olduqda banner yox olur
            (tabı yenidən fokuslayanda status avtomatik yenilənir).
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Açar sözlər ən faydalı süzgəcdir: hesaba məhsul adlarını və kampaniya heşteqlərini əlavə edin —
          bu sözlərdən biri keçən qeydlər işarələnir və analitikada «Top açar sözlər»də görünür. AI ilə
          cavab layihələrini və viral xatırlatmaları avtomatlaşdırmaq üçün yuxarıdakı <HelpKey>AI</HelpKey>{" "}
          düyməsi və ya AI avtomatlaşdırma kartı ilə tənzimləmələrə keçin.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Facebook, Instagram, TikTok və YouTube üçün hesab adını əl ilə daxil edə bilməzsiniz — yalnız
          OAuth ilə daxil olub idarə etdiyiniz hesabları izləyə bilərsiniz. Tərtibatçı/test rejimində yalnız
          Meta App testerləri qoşula bilər; tam çıxışdan sonra istənilən istifadəçi öz Facebook-unu qoşa bilər.
          Hesabı ✕ ilə silmək onu izlənmədən çıxarır.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün hesablar, qeydlər və statistika təşkilatınızla məhdudlaşır — başqa təşkilatın məlumatlarını
          görmürsünüz. Hesab qoşmaq üçün OAuth icazələri yalnız sizin admin olduğunuz səhifələrə şamil olunur,
          birbaşa mesaj çatdırılması isə Meta-nın verdiyi mesaj icazələrindən asılıdır.
        </p>
      </HelpCallout>
    </div>
  )
}
