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
          <strong>Şablonlar</strong> sekmesində yuxarıda axtarış sahəsi, <HelpKey>Word-dən yüklə</HelpKey> və{" "}
          <HelpKey>Yeni şablon</HelpKey> düymələri, altında isə kartlar: hazır şablonlar və sizin öz
          şablonlarınız, menecerin «Yeni müqavilə» pəncərəsində gördüyü qaydada, sonda isə <strong>Boş müqavilə</strong>.
          Hər kartda ad, <strong>Hazır</strong>, <strong>Sizin mətn</strong> və ya <strong>Öz şablonunuz</strong>{" "}
          nişanı, təsvir, müqavilə növü və bənd sayı, aşağıda isə <HelpKey>Dəyiş</HelpKey> və{" "}
          <HelpKey>Daha çox</HelpKey> düymələri görünür.
        </p>
        <p>
          <strong>Bəndlər kitabxanası</strong> sekmesində axtarış sahəsi, üç filtr (status, risk,
          kateqoriya), <HelpKey>Yeni bənd</HelpKey> və <HelpKey>AI ilə qaralama</HelpKey> düymələri,
          altında isə bənd siyahısı durur. Hər bənd sətrində başlıq, (varsa) kateqoriya, risk
          nişanı, status nişanı, versiya nişanı, təsdiqlə / istifadədən çıxar düyməsi, redaktə və sil düymələri
          olur.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Şablon">Adlı müqavilə planı — müqavilə növü, isteğe bağlı standart müddət (ay), bənd bloklarının siyahısı və dəyişənlər toplusunu birləşdirir.</HelpDef>
          <HelpDef term="Bənd (şablon daxilində)">Müqavilə mətninin bir bölməsi: başlıq və mətn. Hər müqavilədə fərqli olacaq yerə mətnə sahə qoyulur — o, lövhəcik kimi görünür. Bənd yalnız suala «bəli» və ya «xeyr» cavabında göstərilə bilər.</HelpDef>
          <HelpDef term="Sahə">Mətndə boşluq. Yaşıl sahəni CRM özü yazır — tərəflərin rekvizitlərini «Bizim rekvizitlər»dən və qarşı tərəfin kartından, nömrəni, tarixi, məbləği və müddəti müqavilənin özündən. Sarı sahə şablonun sualıdır: müqavilə yaradılanda menecerdən soruşulur (mətn, rəqəm, tarix və ya «bəli / xeyr»).</HelpDef>
          <HelpDef term="Sual">Menecerin «Yeni müqavilə» pəncərəsinin «Şərtlər» addımında özü yazdığı cavab: məsələn, hansı xidmət göstərilir və ya ödənişə neçə gün verilir. Hazır şablonların sualları artıq var — istənilən sualı dəyişmək və ya silmək olar.</HelpDef>
          <HelpDef term="Versiya">Hər yadda saxlama versiyanı artırır (v1, v2, …). Siyahıda sonuncu versiya göstərilir.</HelpDef>
          <HelpDef term="Kitabxana bəndi">Ayrı-ayrı, idarə olunan hüquqi paraqraf — risk səviyyəsi, status, kateqoriya, tətbiq olunan hüquq, sahib və əsas bəndlə əlaqəsi ilə.</HelpDef>
          <HelpDef term="Risk səviyyəsi">«Standart» (yaşıl), «Ehtiyat» (sarı) və ya «Yüksək risk» (qırmızı) — bəndin nə qədər standart olduğunu bildirir.</HelpDef>
          <HelpDef term="Status">«Qaralama», «Təsdiqlənib» və ya «İstifadədən çıxarılıb» — bəndin istifadəyə yararlılığını göstərir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Hazır şablonlar: dəyişmək, gizlətmək, qaytarmaq">
        <p>
          Siyahıda hazır şablonlar artıq var: xidmət, alğı-satqı, mal göndərmə, icarə, podrat, faizsiz borc və
          məxfilik haqqında saziş. Bunlar Azərbaycan dilində nümunə mətnlərdir, <strong>Hazır</strong> nişanı ilə
          göstərilir və «Yeni müqavilə» pəncərəsində hamıda var — heç nə qurmaq lazım deyil.
        </p>
        <HelpStep n={1}>
          <p>
            Mətni özünüzə uyğunlaşdırmaq üçün hazır şablonun kartında <HelpKey>Dəyiş</HelpKey> basın, mətni və
            sualları düzəldin və <HelpKey>Öz variantım kimi yadda saxla</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Siyahıda hazır şablonun yerində <strong>Sizin mətn</strong> nişanlı variantınız dayanır. İkinci nüsxə
            yaranmır: menecer «Yeni müqavilə» pəncərəsində bir şablon görür — sizinkini. Yadda saxlayana qədər heç nə
            dəyişmir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Şirkətinizə lazım olmayan şablonu götürün: <HelpKey>Daha çox</HelpKey> →{" "}
            <HelpKey>Siyahıdan gizlət</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Şablon aşağıdakı <strong>Gizlədilmiş şablonlar</strong> blokuna keçir və «Yeni müqavilə» pəncərəsindən
            çıxır. Ondan əvvəl yaradılmış müqavilələr olduğu kimi qalır. <HelpKey>Siyahıya qaytar</HelpKey> düyməsi
            onu geri qoyur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Öz variantınızdan imtina edirsiniz — <HelpKey>Daha çox</HelpKey> → <HelpKey>Hazır mətni qaytar</HelpKey>.
            CRM təsdiqi elə kartın özündə soruşur.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Variantınız silinir, yerində yenə hazır şablon dayanır. Variantınızdan artıq yaradılmış müqavilələr
            dəyişmir. Hazır mətni qaytarmaq və şablonu silmək administratorun işidir.
          </HelpCallout>
        </HelpStep>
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
            müqavilə kimi vərəq şəklində mətn, sağda — <strong>Suallar və sahələr</strong> və{" "}
            <strong>Menecer kimi yoxla</strong> rejimi.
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
            Sahə mətnə aydın adlı lövhəcik kimi düşür. Yaşıl lövhəcikləri CRM özü yazır, sarılar müqavilə yaradılanda
            menecerdən soruşulur.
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
            <strong>bəli / xeyr</strong> keçiricisi digər variantı açır; müqaviləyə menecerin cavabının seçdiyi düşür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>
            Sağda sualları yoxlayın. <strong>Müqavilə yaradılanda soruşulur</strong> bölməsi onları sadalayır və hər
            birinin mətndə harada durduğunu yazır; kursoru sualın üstünə gətirin — mətndəki yeri işıqlanır.{" "}
            <strong>Yoxlayın</strong> bloku mətndə olmayan sualı və heç kimin soruşmayacağı boşluğu göstərir —
            düzəldən düymələrlə.
          </p>
          <p>
            <HelpKey>Menecer kimi yoxla</HelpKey> basın və suallara cavab verin: müqavilənin mətni dərhal dolur.
            Hansısa cavab olmadan müqavilə yaradılmırsa, səhifə bunu menecerin görəcəyi sözlərlə deyir.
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
            Tərəflərin rekvizitlərini və imzalarını yazmaq lazım deyil: CRM onları müqavilənin sonunda özü əlavə edir —
            «Bizim rekvizitlər»dən və qarşı tərəfin kartından.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Öz Word müqavilənizdən şablon">
        <p>
          Şirkətin Word-də öz müqaviləsi varsa, onu yenidən yazmaq lazım deyil. «______» olan blank da, müştəri ilə artıq
          imzalanmış müqavilə də yarayır: nömrəni, tarixləri, hər iki tərəfin adını və direktorunu CRM özü sahəyə
          çevirəcək. <HelpKey>Şablonlar</HelpKey> vərəqində <HelpKey>Word-dən yüklə</HelpKey> düyməsini basın və ya yeni
          şablon səhifəsində .docx, .doc və ya PDF faylını (10 MB-a qədər) mətnin üstündəki çərçivəyə atın.
        </p>
        <HelpStep n={1}>
          <p>CRM fayldan yalnız mətni götürür: müqavilənin adı, nömrəsi və tarixi, tərəflərlə giriş və nömrələri ilə bəndlər.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Mətn Word-dəki kimi vərəq şəklində düşür. Tapılan yerlər lövhəciyə çevrilir: yaşılları CRM özü dolduracaq,
            sarıları menecerdən soruşacaq, qırıq xəttlilər sənəddəki kimi qalacaq. Siçanı lövhəciyin üstünə gətirin —
            ipucu dəyərin haradan gələcəyini deyəcək. Sağda üç addımlı <HelpKey>Word-dən</HelpKey> vərəqi açılır:{" "}
            <strong>Siz kimsiniz</strong>, <strong>Yoxlama</strong>, <strong>Saxla</strong>. İndi ediləcək addım narıncı
            haşiyədədir, hər bölmənin ipucu ilə <strong>i</strong> nişanı var.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Bu müqavilədə siz kimsiniz?</strong> Mətndə «Bizim rekvizitlər»dəki adınız, VÖEN-iniz və ya hesabınız
            varsa, CRM tərəfinizi özü tanıyacaq və nəyə görə tanıdığını deyəcək. Yoxdursa, özünüz seçin — məsələn,
            «İcraçı» və ya «Sifarişçi». Sizin tərəfin sahələrini CRM «Bizim rekvizitlər»dən, digər tərəfinkini
            qarşı tərəfin kartından dolduracaq.
          </p>
          <HelpCallout kind="tip" label="Rekvizitlər boşdur?">
            Administrator onları elə orada doldurar: <HelpKey>Rekvizitləri doldur</HelpKey> düyməsi onları yanda açır,
            yüklənmiş müqavilə isə səhifədə qalır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Hər yeri yoxlayın: nömrəni, tarixi, məbləği, müddəti, hər iki tərəfin adını və direktorunu CRM özü tapır, qalanı
            üçün qonşu sözlərdən adlanan menecerə sual təklif edir. Başqa sahə seçmək, sualı düzəltmək və ya mətni
            sənəddəki kimi saxlamaq olar. Yoxladınız — <HelpKey>Hər şey düzdür</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="tip" label="Müştəri ilə imzalanmış müqavilə">
            Fayl konkret müştəri ilə bağlanmış müqavilədirsə, CRM bunu deyəcək. Adları, direktorları, nömrəni və
            tarixləri o artıq sahəyə çevirib, mətndəki şərtləri isə yox: yalnız bu müştəri ilə razılaşdırılanları
            (xüsusi qiymət, endirim, ödəniş möhləti, müddətlər) mətndən özünüz çıxarın, əks halda onlar bütün yeni
            müqavilələrə düşəcək. Şablon ən yaxşı hüquqşünasın oxuduğu boş blankdan alınır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Şablonu yadda saxla</HelpKey> düyməsini basın. Ona qədər heç nə saxlanmır, faylın özünü CRM saxlamır.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Şablonun üstündə — «Sonra nə»: <HelpKey>Bu şablonla yeni müqavilə</HelpKey> yeni müqavilə pəncərəsini artıq bu
            şablonla açır, yanında — müştərinin rekvizitlərini haradan götürmək, qiymət əlavəsini, hesabı və aktı bir kliklə
            necə hazırlamaq və sizin rekvizitlərin harada olduğu.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip" label="Nə köçürülmür">
          Sondakı rekvizitlər və imzalar (CRM onları özü yazacaq), müqavilədən sonrakı əlavələr — qiymət protokolunu CRM hər
          müqaviləyə <HelpKey>Sənədləri hazırla</HelpKey> düyməsi ilə özü hazırlayır, — şəkillər, kolontitullar, qeydlər
          və istinadlar. İstənilən bölməni <HelpKey>Mətnə qaytar</HelpKey> düyməsi ilə qaytarmaq olar. Düzəlişlər qəbul
          edilir, cədvəllər sətirlərə çevrilir. Köhnə .doc və PDF faylından CRM yalnız mətni götürür: «______», bənd
          nömrələri və tərəflər tapılır, rənglə seçilmiş yerlər isə yox; səhifə bunu yuxarıda deyəcək. Skan edilmiş PDF
          (mətnsiz şəkil) oxunmur — Word-dən saxlanmış PDF və ya Word faylının özü lazımdır.
        </HelpCallout>
        <HelpCallout kind="tip" label="İki dildə müqavilə, üç tərəf, şablonun mətnini əvəz etmək">
          Müqavilə iki sütunda yazılıbsa (adətən iki dildə), CRM sol sütunu götürür və bunu yuxarıda yazır: orada sağ
          sütunu və ya <HelpKey>Hər iki sütunu birlikdə oxu</HelpKey> düyməsini seçmək olar. İkidən çox tərəf varsa
          (məsələn, zamin), CRM iki tərəfi özü doldurur, üçüncüsünün adını və nümayəndəsini isə hər müqavilədə menecerdən
          soruşur. Mövcud şablonun mətnini öz faylınızla əvəz etmək üçün siyahıda <HelpKey>Daha çox</HelpKey> →{" "}
          <HelpKey>Öz Word faylımla əvəz et</HelpKey> seçin: əvvəlki mətn saxlanılır və{" "}
          <HelpKey>Əvvəlki mətni qaytar</HelpKey> düyməsi ilə geri qayıdır.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: öz şablonunu dəyiş və ya sil">
        <HelpStep n={1}>
          <p>
            Şablonun kartında <HelpKey>Dəyiş</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Şablonun mətni, sualları və sahələri ilə həmin səhifə açılır. Əvvəl yaradılmış şablonlar olduğu kimi açılır —
            onların sahələri lövhəciyə çevrilir. Hazır şablonun surətində giriş hər tərəfi bir lövhəciklə adlandırır və
            səhifə bunu yazır: şablonu yadda saxlayın — yeni müqavilələrdə də belə olacaq.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Dəyişiklikləri edib <HelpKey>Şablonu yadda saxla</HelpKey> basın. Dəyişikliklər saxlanmayıbsa, düymənin
            yanında «yadda saxlanmamış dəyişikliklər var» nişanı durur və səhifədən yalnız sualdan sonra çıxmaq olur.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Şablon yeniləndi» bildirişi çıxır və siyahıdakı versiya bir vahid artır (məs.
            v1-dən v2-yə).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Öz şablonunuzu silmək üçün <HelpKey>Daha çox</HelpKey> → <HelpKey>Şablonu sil</HelpKey> basın və elə
            kartın özündə təsdiqləyin. Silmək administratorun işidir; qalanlar üçün{" "}
            <HelpKey>Siyahıdan gizlət</HelpKey> var.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kart aşağıya, «Gizlədilmiş» bloka keçir və «Yeni müqavilə» pəncərəsindən yox olur, sekme sayı azalır. Şablondan əvvəl yaradılmış
            müqavilələr qalır.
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
            səviyyəsi (Standart/Ehtiyat/Yüksək risk) və Status (Qaralama/Təsdiqlənib/İstifadədən çıxarılıb)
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
            Razısınızsa, aşağıdakı <HelpKey>Qaralama kimi yadda saxla</HelpKey> düyməsini basın.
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
