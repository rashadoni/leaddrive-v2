"use client"

/**
 * Contract Templates & Clauses — help article (Azerbaijani).
 * Video-ssenari formatına yenidən yazılıb: yalnız
 * /contracts/templates səhifəsini əhatə edir — iki sekme
 * (Şablonlar + Bəndlər kitabxanası), axtarış/filtrlər, şablon və
 * bənd redaktorları, AI bənd hazırlama köməkçisi, təsdiqlə/ləğv et
 * idarəçiliyi və silmə. Müqavilə YARATMA axını (Müqavilələr səhifəsi)
 * bura DAXİL DEYİL.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function contracttemplatesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Hüquq, satış əməliyyatları və ya administrator rolundasınız"
        goal="Təkrar istifadəli müqavilə şablonları qurmaq və əvvəlcədən təsdiqlənmiş hüquqi bəndlərin idarə olunan kitabxanasını saxlamaq"
      >
        Səhifə başlıqda <HelpKey>Şablonlar və bəndlər</HelpKey> adını, altında «Müqavilə
        şablonlarını və idarəolunan bəndlər kitabxanasını idarə edin» izahını daşıyır. Burada iki
        sekme var: <HelpKey>Şablonlar</HelpKey> və <HelpKey>Bəndlər kitabxanası</HelpKey>. Hər şey
        yalnız sizin təşkilatınız üçündür — başqa təşkilatın şablon və ya bəndlərini görmürsünüz.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Başlığın yanında sənəd ikonası, sağ yuxarıda isə bu kömək düyməsi durur. Onun altında iki
          sekme gəlir; hər sekmenin adının yanında, içində nə qədər element olduğunu göstərən kiçik
          say nişanı var (məsələn <HelpKey>Şablonlar 3</HelpKey>). Standart olaraq{" "}
          <strong>Şablonlar</strong> sekmesi açıq olur.
        </p>
        <p>
          <strong>Şablonlar</strong> sekmesində yuxarıda axtarış sahəsi və{" "}
          <HelpKey>Yeni şablon</HelpKey> düyməsi, altında isə şablon siyahısı var. Hər sətirdə ad,
          (varsa) təsvir, müqavilə növü, <strong>v{"{nömrə}"}</strong> versiya nişanı, bənd sayı və
          sağda redaktə (qələm) ilə sil (zibil qutusu) düymələri görünür.
        </p>
        <p>
          <strong>Bəndlər kitabxanası</strong> sekmesində axtarış sahəsi, üç filtr (status, risk,
          kateqoriya), <HelpKey>Yeni bənd</HelpKey> və <HelpKey>AI ilə qaralama</HelpKey> düymələri,
          altında isə bənd siyahısı durur. Hər bənd sətrində başlıq, (varsa) kateqoriya, risk
          nişanı, status nişanı, versiya nişanı, təsdiqlə/ləğv et düyməsi, redaktə və sil düymələri
          olur.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Şablon">Adlı müqavilə planı — müqavilə növü, isteğe bağlı standart müddət (ay), bənd bloklarının siyahısı və dəyişənlər toplusunu birləşdirir.</HelpDef>
          <HelpDef term="Bənd (şablon daxilində)">Müqavilə mətninin bir bölməsi: başlıq və mətn. Hər müqavilədə fərqli olacaq yerə mətnə sahə qoyulur — o, lövhəcik kimi görünür. Bənd yalnız suala «bəli» və ya «xeyr» cavabında göstərilə bilər.</HelpDef>
          <HelpDef term="Sahə">Mətndə boşluq. Yaşıl sahəni CRM özü doldurur — ayarlardan və VÖEN üzrə reyestrdən tərəflərin rekvizitləri, ustadan müqavilənin nömrəsi, tarixi, məbləği və müddəti. Sarı sahə şablonun sualıdır: usta onu menecerdən soruşacaq (mətn, rəqəm, tarix və ya «bəli / xeyr»).</HelpDef>
          <HelpDef term="Versiya">Hər yadda saxlama versiyanı artırır (v1, v2, …). Siyahıda sonuncu versiya göstərilir.</HelpDef>
          <HelpDef term="Kitabxana bəndi">Ayrı-ayrı, idarə olunan hüquqi paraqraf — risk səviyyəsi, status, kateqoriya, tətbiq olunan hüquq, sahib və əsas bəndlə əlaqəsi ilə.</HelpDef>
          <HelpDef term="Risk səviyyəsi">«Standart» (yaşıl), «Ehtiyat» (sarı) və ya «Yüksək risk» (qırmızı) — bəndin nə qədər standart olduğunu bildirir.</HelpDef>
          <HelpDef term="Status">«Qaralama», «Təsdiqlənib» və ya «Ləğv edilib» — bəndin istifadəyə yararlılığını göstərir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Hazır şablonlar">
        <p>
          Öz şablonlarınızın siyahısından aşağıda <strong>Hazır şablonlar</strong> bölməsi var: xidmət, alğı-satqı,
          mal göndərmə, icarə, podrat, faizsiz borc və məxfilik haqqında saziş. Bunlar Azərbaycan dilində nümunə
          mətnlərdir. Yeni müqavilə ustasında onlar hamıda var, heç nə qurmaq lazım deyil.
        </p>
        <p>
          Mətni özünüzə uyğunlaşdırmaq üçün <HelpKey>Öz şablonlarıma əlavə et</HelpKey> basın: surət yuxarıdakı
          siyahıda adi şablon kimi görünəcək və onu redaktə edə bilərsiniz. Hazır şablon olduğu kimi qalır.
        </p>
        <HelpCallout kind="tip" label="Vacib">
          Hazır mətnlər nümunədir, hüquqi məsləhət deyil. İmzalamazdan əvvəl müqaviləni oxuyun və lazım gələrsə
          hüquqşünasa göstərin.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: yeni şablon yarat">
        <HelpStep n={1}>
          <p>
            <HelpKey>Şablonlar</HelpKey> nişanında <HelpKey>Yeni şablon</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Ayrıca «Yeni şablon» səhifəsi açılır: yuxarıda ad, müqavilə növü, adi müddət və təsvir, solda — çap olunmuş
            müqavilə kimi vərəq şəklində mətn, sağda — şablonun sahələri və «Menecer necə görəcək» nişanı.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Mətni bəndlər üzrə yazın: bəndin başlığı və mətni. <HelpKey>+ Bənd</HelpKey> boş bənd əlavə edir,{" "}
            <HelpKey>Bəndlər kitabxanasından</HelpKey> — kitabxanadan təsdiqlənmiş bənd.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Bəndin üstünə basanda o seçilir və altında onun düymələri çıxır: <HelpKey>+ Sahə</HelpKey>,{" "}
            <strong>Göstər</strong>, ardıcıllıq oxları və səbət. Qalan bəndlərdə düymə yoxdur — onlar müqavilənin
            mətni kimi oxunur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Hər müqavilədə fərqli olacaq yerə kursoru qoyub bəndin altındakı <HelpKey>+ Sahə</HelpKey> düyməsini basın.
            Hazır sahəni — müqavilə, bizim şirkət və ya qarşı tərəf — ya da bu şablonun sualını seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sahə mətnə aydın adlı lövhəcik kimi düşür. Yaşıl lövhəcikləri CRM özü dolduracaq, sarıları usta menecerdən
            soruşacaq.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Öz sualınız lazımdırsa, həmin menyuda <HelpKey>+ Yeni sual…</HelpKey>: sualı menecerin oxuyacağı kimi yazın,
            cavabın növünü seçin və cavabsız müqavilə yaradılmırsa, bunu qeyd edin. Mətn üçün sahənin adını CRM özü
            latın hərfləri ilə verəcək.
          </p>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Həmişə lazım olmayan bəndi şərtlə göstərin: <strong>Göstər</strong> — «yalnız «…» — bəli olduqda» və ya
            «— xeyr olduqda». Bunun üçün əvvəlcə «bəli / xeyr» cavablı sual əlavə edin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Bir yerin iki mətn variantı varsa — «bəli» və «xeyr» üçün, giriş «xidməti biz göstəririk / bizə göstərirlər»
            və ya müddət «öz-özünə uzadılır / yox» kimi, — səhifə onları bir bənd kimi göstərir. Mətnin üstündə{" "}
            <strong>bəli / xeyr</strong> keçiricisi digər variantı açır; müqaviləyə ustanın cavabının seçdiyi düşür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>
            Sağda sahələri yoxlayın. <strong>Yoxlayın</strong> bloku mətndə olmayan sualı və ustanın bilmədiyi boşluğu
            göstərir — düzəldən düymələrlə. <HelpKey>Menecer necə görəcək</HelpKey> nişanında nümunə cavablar yazın və
            müqavilənin necə çıxacağını oxuyun.
          </p>
        </HelpStep>
        <HelpStep n={7}>
          <p>
            <HelpKey>Şablonu yadda saxla</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Şablon yaradıldı». Şablonda müqaviləni yığmağa mane olan bir şey varsa, yadda saxlama keçməyəcək və CRM
            hansı bənddə nəyi düzəltmək lazım olduğunu sözlə deyəcək.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            Hər iki tərəfin rekvizitlərini yazmaq lazım deyil: usta onları müqavilənin sonunda özü əlavə edəcək.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Öz Word müqavilənizdən şablon">
        <p>
          Şirkətin Word-də öz müqaviləsi varsa, onu yenidən yazmaq lazım deyil. <HelpKey>Şablonlar</HelpKey> vərəqində{" "}
          <HelpKey>Word-dən yüklə</HelpKey> düyməsini basın və ya yeni şablon səhifəsində .docx faylını (10 MB-a qədər)
          mətnin üstündəki çərçivəyə atın.
        </p>
        <HelpStep n={1}>
          <p>CRM fayldan yalnız mətni götürür: müqavilənin adı, nömrəsi və tarixi, tərəflərlə giriş və nömrələri ilə bəndlər.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Mətn Word-dəki kimi vərəq şəklində düşür. Boş yerlər — «______», tarixli «« »», [ … ], rənglənmiş sözlər —
            lövhəciyə çevrilir. Sağda tapılan bütün yerlərlə <HelpKey>Word-dən</HelpKey> vərəqi açılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Bu müqavilədə siz kimsiniz?</strong> sualına cavab verin — məsələn, «İcraçı» və ya «Sifarişçi».
            Sizin tərəfin sahələrini CRM «Bizim rekvizitlər»dən, digər tərəfinkini kontragentin kartından dolduracaq.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Hər yeri yoxlayın: nömrəni, tarixi, məbləği, müddəti, tərəflərin adını və direktorunu CRM özü tanıyır, qalanı
            üçün qonşu sözlərdən adlanan usta sualı təklif edir. Başqa sahə seçmək, sualı düzəltmək və ya mətni sənəddəki
            kimi saxlamaq olar.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Şablonu yadda saxla</HelpKey> düyməsini basın. Ona qədər heç nə saxlanmır, faylın özünü CRM saxlamır.</p>
        </HelpStep>
        <HelpCallout kind="tip" label="Nə köçürülmür">
          Sondakı rekvizitlər və imzalar (usta onları özü yazacaq — <HelpKey>Mətnə qaytar</HelpKey> düyməsi ilə qaytarmaq olar),
          şəkillər, kolontitullar, qeydlər və istinadlar. Düzəlişlər qəbul edilir, cədvəllər sətirlərə çevrilir. .docx
          formatı lazımdır: köhnə .doc faylını Word-də açıb .docx kimi saxlayın.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: şablonu redaktə et və ya sil">
        <HelpStep n={1}>
          <p>
            Şablon sətrindəki qələm ikonalı düyməni basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Şablonun mətni, sahələri və sualları ilə həmin səhifə açılır. Əvvəl yaradılmış şablonlar olduğu kimi açılır —
            onların sahələri lövhəciyə çevrilir. Hazır şablonun surətində giriş hər tərəfi bir lövhəciklə adlandırır və
            səhifə bunu yazır: şablonu yadda saxlayın — yeni müqavilələrdə də belə olacaq.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Dəyişiklikləri edib <HelpKey>Saxla</HelpKey> ilə təsdiqləyin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Şablon yeniləndi» bildirişi çıxır və siyahıdakı versiya nişanı bir vahid artır (məs.
            v1-dən v2-yə).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Şablonu silmək üçün sətirdəki qırmızı zibil qutusu ikonasını basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «{"„"}{"{ad}"}{"“"} silinsin? Bu əməliyyatı geri qaytarmaq olmaz» mətnli təsdiq
            pəncərəsi açılır. Təsdiqlədikdən sonra «Şablon silindi» bildirişi çıxır, sətir siyahıdan
            yox olur və sekme sayı azalır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: bəndlər kitabxanasını idarə et">
        <HelpStep n={1}>
          <p>
            Yuxarıdakı <HelpKey>Bəndlər kitabxanası</HelpKey> sekmesinə keçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Axtarış sahəsi, «Bütün statuslar» və «Bütün risk səviyyələri» açılan filtrləri,
            (kitabxanada kateqoriyalı bənd varsa) «Bütün kateqoriyalar» filtri, sonra{" "}
            <HelpKey>Yeni bənd</HelpKey> və <HelpKey>AI ilə qaralama</HelpKey> düymələri görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Yeni bənd</HelpKey> düyməsini basın. Açılan pəncərədə{" "}
            <strong>Bəndin başlığı</strong> və <strong>Bəndin mətni</strong> (məcburi), həmçinin{" "}
            <strong>Kateqoriya</strong>, <strong>Risk səviyyəsi</strong>,{" "}
            <strong>Tətbiq edilən hüquq</strong>, <strong>Status</strong>, <strong>Sahib</strong> və{" "}
            <strong>Əsas bənd</strong> sahələri var.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Mətn sahəsinin üstündə «{"{{dəyişən}}"} markerləri istifadə edin» ipucusu durur. Risk
            səviyyəsi (Standart/Ehtiyat/Yüksək risk) və Status (Qaralama/Təsdiqlənib/Ləğv edilib)
            açılan siyahılardır. <strong>Sahib</strong> təşkilatınızın istifadəçilərindən, «Əsas
            bənd» isə mövcud kitabxana bəndlərindən seçilir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Doldurub <HelpKey>Saxla</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Başlıq və ya mətn boşdursa, müvafiq olaraq «Bəndin başlığı mütləqdir» / «Bəndin mətni
            mütləqdir» bildirişi çıxır. Uğurlu halda «Bənd yaradıldı» görünür və yeni bənd risk,
            status (yeni bənd <strong>Qaralama</strong> olur) və versiya nişanları ilə siyahıya
            əlavə olunur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Bir bəndi təsdiqləmək üçün sətirdəki yaşıl işarə (✓) düyməsini basın; təsdiqlənmiş bənddə
            isə bu düymə arxiv ikonasına çevrilir və onu <HelpKey>İstifadədən çıxar</HelpKey> edir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Uğurlu halda «Bənd təsdiqləndi» və ya «Bənd istifadədən çıxarıldı» bildirişi çıxır,
            sətirdəki status nişanı uyğun olaraq dəyişir. İcazəniz yoxdursa, server xəta mesajını
            qaytarır və status dəyişmir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Bəndi redaktə etmək üçün qələm, silmək üçün isə qırmızı zibil qutusu ikonasını basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Redaktə eyni, əvvəlcədən doldurulmuş formanı açır. Silmə «{"„"}{"{ad}"}{"“"}
            bəndi silinsin? Bu əməliyyatı geri qaytarmaq olmaz» təsdiqini göstərir; təsdiqlədikdən
            sonra «Bənd silindi» bildirişi çıxır.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            Status dəyişikliyi (təsdiqlə / istifadədən çıxar) serverdə administrator hüququna
            bağlıdır. İcazəniz olmasa, düymə görünsə də əməliyyat alınmır və ekranda xəta mesajı
            çıxır — bu, gözlənilən davranışdır, nasazlıq deyil.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: AI ilə bənd qaralaması hazırla">
        <HelpStep n={1}>
          <p>
            <HelpKey>Bəndlər kitabxanası</HelpKey> sekmesində <HelpKey>AI ilə qaralama</HelpKey>{" "}
            düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «AI Bənd Hazırlama Köməkçisi» başlıqlı pəncərə açılır. İçində böyük «Bəndi təsvir edin»
            mətn sahəsi (sağ altda <strong>0/2000</strong> sayğacı ilə) və isteğe bağlı{" "}
            <strong>Kateqoriya</strong> sahəsi var.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            İstədiyiniz bəndi sadə dillə yazın (məs. «Hadisə başına 1 milyon dollara qədər məsuliyyəti
            məhdudlaşdıran bənd»), sonra <HelpKey>Bəndi hazırla</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Təsvir boşdursa, «Zəhmət olmasa hazırlamaq istədiyiniz bəndi təsvir edin» bildirişi
            çıxır. Hazırlanan zaman düymə «Hazırlanır…» yazısına və fırlanan ikona keçir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Nəticəni nəzərdən keçirin: açılan paneldə <strong>başlıq</strong>, <strong>mətn</strong>,{" "}
            <strong>kateqoriya</strong> və <strong>risk səviyyəsi</strong> redaktə oluna bilər.
            Lazım gəlsə <HelpKey>Yenidən hazırla</HelpKey> ilə təkrar yaradın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hazırlanmış qaralama açıla-bağlana bilən paneldə görünür. Paneldəki sahələri sərbəst
            dəyişə bilərsiniz — bunlar saxlanılan bəndi təşkil edir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Razısınızsa, aşağıdakı <HelpKey>Qaralama kimi saxla</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Bənd qaralaması kitabxanaya əlavə edildi» bildirişi çıxır, pəncərə bağlanır və yeni
            bənd <strong>Qaralama</strong> statusunda siyahıya düşür. Onu adi qaydada redaktə edib
            sonradan təsdiqləyə bilərsiniz.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Axtarış və filtrlər birgə işləyir. <strong>Bəndlər kitabxanası</strong> sekmesində status,
          risk və kateqoriya filtrlərini birləşdirib, məsələn, yalnız «Təsdiqlənib» statuslu və
          «Standart» riskli bəndləri görə bilərsiniz. Kateqoriya filtri yalnız kitabxanada ən azı
          bir kateqoriyalı bənd olanda görünür.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün şablonlar və bəndlər təşkilatınıza bağlıdır — başqa təşkilat onları görmür və istifadə
          edə bilmir. Bəndin statusunu dəyişmək (təsdiqlə / istifadədən çıxar) administrator
          hüququ tələb edir; bu, təsdiqlənmiş hüquqi dilə kimin nəzarət etdiyini idarə altında
          saxlayır. <strong>Sahib</strong> və «Əsas bənd» seçimləri yalnız öz təşkilatınızın
          istifadəçi və bəndlərindən gəlir.
        </p>
      </HelpCallout>
    </div>
  )
}
