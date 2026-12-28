"use client"

/**
 * Quote detail / editor — kömək məqaləsi (Azərbaycan dili).
 * YALNIZ bir təklifin səhifəsini əhatə edir — /quotes/[id]: bloklar üzrə
 * sətirlər («Hər ay», «Hər il», «Bir dəfə», «Müştərinin istəyi ilə»),
 * bloka endirim, müqavilə müddəti, ƏDV, sınaq müddəti, müştəri üçün yekun,
 * müştəriyə keçidlə göndərmə, status keçidləri, PDF, versiyalar, silmə.
 * Təkliflər siyahısı bura daxil DEYİL.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function quotedetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Satış meneceri və ya rəhbərsiniz"
        goal="Bir təklifi yığmaq, müştəriyə göndərmək və «Qəbul edildi» və ya «Rədd edildi» statusuna çatdırmaq"
      >
        Bura təklifi siyahıdan açaraq və ya <HelpKey>Qaralama yarat</HelpKey> düyməsindən dərhal
        sonra gəlirsiniz. Təklif bloklarla durur: müştərinin hər ay, hər il və bir dəfə ödədiyi —
        ayrı-ayrı, yalnız təklif etdiyiniz isə ayrıca. <strong>Vacib:</strong> təklif son status
        alan kimi — qəbul edildi, rədd edildi və ya müddəti bitib — bloklanır; bundan sonra ona
        yalnız baxmaq, PDF-i açmaq, yeni versiya yaratmaq və ya onu silmək olar.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Sol yuxarıda — <HelpKey>Bütün təkliflər</HelpKey> düyməsi, təklifin nömrəsi,{" "}
          <strong>v2</strong> kimi versiya qeydi (birincidən sonrakı versiyalarda) və rəngli{" "}
          <strong>status nişanı</strong>: Qaralama / Göndərildi / Baxıldı / Qəbul edildi / Rədd
          edildi / Müddəti bitib. Təklif sövdələşməyə bağlıdırsa, aşağıda sövdələşmənin adı ilə{" "}
          <em>«Sövdələşməyə bağlıdır:»</em> sətri durur.
        </p>
        <p>
          Sağ yuxarıda düymələr var: qaralamada <HelpKey>Müştəriyə göndər</HelpKey>, hazırda icazə
          verilən status addımları (məsələn, <HelpKey>Müştəri razılaşdı</HelpKey>), sonra{" "}
          <HelpKey>PDF</HelpKey>, <HelpKey>Sil</HelpKey> və kömək düyməsi. Göndərilmiş təklifdə
          başlığın altında zolaq durur: necə və nə vaxt göndərilib, müştəri onu açıbmı, və{" "}
          <HelpKey>Yenidən göndər</HelpKey> düyməsi.
        </p>
        <p>
          Aşağıda müştəri bloku (təklif kimədir və PDF üçün müştəri adı), sonra təklifin özü: solda
          sətirləri olan bloklar və <strong>Sətir əlavə et</strong> sahəsi, sağda{" "}
          <strong>Müştəri üçün yekun</strong> və <strong>Müştəri razılaşanda</strong> kartları.
          Onların altında — <strong>Etibarlılıq tarixi</strong>, <strong>Qeydlər</strong> və{" "}
          <strong>Versiyalar</strong>.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Bloklar">
            <strong>Hər ay</strong>, <strong>Hər il</strong>, <strong>Bir dəfə</strong> — hər
            birinin başlığında sağda öz yekunu var. Blok yalnız içində sətir olanda görünür.
          </HelpDef>
          <HelpDef term="Müştərinin istəyi ilə">
            Seçimlər və «razılaşma ilə» sətirlər. Müştəri onları görür, amma yekuna daxil deyil.
          </HelpDef>
          <HelpDef term="Sətir">
            Ad, qiymət, − və + düymələri ilə miqdar, məbləğ. Sətrin altında —{" "}
            <strong>Təfərrüat</strong> və <strong>Sil</strong>.
          </HelpDef>
          <HelpDef term="Bloka endirim">
            «Bir dəfə» blokunda: Yox / Məbləğ / %. «Hər ay» və «Hər il» bloklarında: Yox / 5% /
            10% / 15% / öz faiziniz.
          </HelpDef>
          <HelpDef term="Müştəri üçün yekun">
            Hər blokun yekunu, müqavilə müddəti, müddət üçün məbləğ, ƏDV və sınaq müddəti
            işarələri.
          </HelpDef>
          <HelpDef term="Müştəri razılaşanda">
            CRM-in müqavilə qaralamasını yaradacağı məbləğ və təklifin tarixləri: yaradılıb,
            göndərilib, baxılıb, qəbul və ya rədd edilib.
          </HelpDef>
          <HelpDef term="Müştəri">
            Təklif kimə ünvanlanıb: şirkət, şəxs və ya sövdələşmə. Adını yazmağa başlayın — sahə üç
            siyahıda birdən axtarır. Şirkətin şəxsi — təklif şirkət üçündür, ona ünvanlanıb;
            şirkətsiz şəxs — fiziki şəxsdir. Sahənin altında kimin seçildiyi yazılıb.
          </HelpDef>
          <HelpDef term="Müştəri adı (PDF)">
            Sərbəst mətn. Doldurulubsa, PDF-də seçilmiş müştərinin yerinə o çap olunur.
          </HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: sətirləri yığ və yadda saxla">
        <HelpStep n={1}>
          <p>
            <strong>Sətir əlavə et</strong> sahəsinə klikləyin: kataloq təklifin öz blokları ilə
            açılır — «Hər ay», «Bir dəfə», «Müştərinin istəyi ilə». Yuxarıdakı düymələr bir bloku
            saxlayır; adı yazmağa başlasanız siyahı daralır («suni» yazsanız «Süni» tapılır). Bir
            məhsulun paketləri bir sətirdə düymələrlə durur — lazım olanı seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Məhsul öz blokuna özü düşür: abunə — «Hər ay», quraşdırma — «Bir dəfə», seçim və
            «razılaşma ilə» məhsul — «Müştərinin istəyi ilə». Qiymət, vahid və təsvir kataloqdan
            gəlir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Kataloqda olmayan sətir lazımdır? Adını yazın və{" "}
            <HelpKey>Öz sətrini əlavə et</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sətir «Bir dəfə» blokuna düşür və təfərrüatı dərhal açıq olur — qiyməti onların
            üstündəki <strong>Qiymət</strong> sahəsinə yazın.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Miqdarı − və + düymələri ilə qoyun və ya ədədi yazın. Abunələrdə miqdar tam ədəddir;
            birdəfəlik sətirlərdə kəsr də olar, məsələn 2.5 saat.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sətrin məbləği və blokun yekunu dərhal dəyişir. Qiyməti miqdara görə olan məhsulda
            qiyməti yazmaq lazım deyil: adın altında çatılan qiymət{" "}
            <em>«miqdara görə qiymət»</em> qeydi ilə və{" "}
            <em>«Daha 13 — və qiymət 15 AZN olacaq»</em> kimi ipucu durur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Sətri düzəltmək üçün altındakı <HelpKey>Təfərrüat</HelpKey> düyməsini basın: müştəri
            sətrin altında nə görəcək, müştəri necə ödəyir, qiymət nəyə görə hesablanır, sətrə
            endirim, artikul, həmçinin{" "}
            <HelpKey>Təklifdə əlavə seçim kimi — yekuna daxil deyil</HelpKey> və{" "}
            <HelpKey>Qiymət razılaşma ilə — qiymətsiz, seçim kimi</HelpKey> işarələri.{" "}
            <HelpKey>Sil</HelpKey> sətri silir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Müştəri necə ödəyir» dəyişsə, sətir başqa bloka keçir. Seçim və ya «razılaşma ilə»
            işarəsi olan sətir «Müştərinin istəyi ilə» blokuna keçir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Sağ yuxarıdakı <HelpKey>Yadda saxla</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            <em>«Təklif yadda saxlanıldı»</em> mesajı çıxır. Adı və ya qiyməti olmayan sətirlər
            yadda saxlananda atılır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: endirimlər, müqavilə müddəti, ƏDV və sınaq müddəti">
        <HelpStep n={1}>
          <p>
            Blokun sətirlərinin altında <strong>Bloka endirim</strong> seçin. «Bir dəfə» blokunda
            — <HelpKey>Yox</HelpKey>, <HelpKey>Məbləğ</HelpKey> və ya <HelpKey>%</HelpKey> və
            ədəd. «Hər ay» və «Hər il» bloklarında — <HelpKey>Yox</HelpKey>,{" "}
            <HelpKey>5%</HelpKey>, <HelpKey>10%</HelpKey>, <HelpKey>15%</HelpKey> və ya yanındakı
            sahədə öz faiziniz.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Düymələrin sağında <em>«endirim −16.00 AZN»</em> kimi qeyd görünür, başlıqdakı blok
            yekunu isə azalır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Təklifdə abunə varsa, <strong>Müştəri üçün yekun</strong> kartında{" "}
            <strong>Müqavilə müddəti</strong> seçin: <HelpKey>12 ay</HelpKey>,{" "}
            <HelpKey>24 ay</HelpKey>, <HelpKey>36 ay</HelpKey> və ya <HelpKey>Müddətsiz</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Düymələrin altında müddət üçün məbləğ durur: birdəfəlik hissə üstəgəl aylıq hissə ×
            ayların sayı (illik hissə isə × illərin sayı). Müddətsiz olanda o, ilk 12 ay üçün
            hesablanır və belə də yazılır: <em>«İlk 12 ay üçün»</em>
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Kataloqdakı qiymətlər ƏDV-sizdir. Yekunlar kartında «Kimə» sualının altında{" "}
            <HelpKey>Şirkət — ƏDV 18% üstə gəlir</HelpKey> və ya <HelpKey>Fiziki şəxs — ƏDV-siz</HelpKey>{" "}
            seçin. Müştərini seçəndə bu özü qoyulur.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Şirkət üçün hər bloka ƏDV əlavə olunur və məbləğ artır. Fiziki şəxs ƏDV ödəmir: məbləğ
            qiymətin özüdür və təklifdə <em>«ƏDV tətbiq edilmir»</em> yazılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Müştəriyə sınamaq imkanı vermək üçün <HelpKey>Sınaq müddəti pulsuz</HelpKey>{" "}
            işarəsini qoyun və günlərin sayını yazın — əvvəlcə 14 durur. İşarə təklifdə abunə
            olanda görünür.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sınaq müddəti məbləğlərə təsir etmir — PDF-də «İlk 14 gün pulsuzdur.» kimi sətirlə çap
            olunur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            <strong>Etibarlılıq tarixi</strong> və lazım olsa <strong>Qeydlər</strong> sahəsini
            doldurun, sonra <HelpKey>Yadda saxla</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            <strong>Müştəri razılaşanda</strong> kartı müqavilə qaralamasının yaradılacağı məbləği
            göstərir: birdəfəlik hissə və müddət üzrə abunə.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: müştəri və status keçidləri">
        <HelpStep n={1}>
          <p>
            Müştəri blokunda <HelpKey>Müştəri</HelpKey> sahəsində şirkəti, şəxsi və ya sövdələşməni
            tapın və ya <HelpKey>Müştəri adı (PDF)</HelpKey> sahəsinə ad yazın, sonra yadda saxlayın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yadda saxlandıqdan sonra başlıqda müştərinin adı, sövdələşmə seçilibsə həm də
            «Sövdələşməyə bağlıdır:» sətri görünür. «Müştəriyə göndər» pəncərəsi seçilmiş şəxsin
            e-poçtunu və nömrəsini özü qoyur. Müştəri adı doldurulubsa, PDF-də o çap olunur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Status düymələri sağ yuxarıdadır. Müştəri sizə özü cavab veribsə (telefonla,
            yazışmada) — <HelpKey>Müştəri razılaşdı</HelpKey> və ya{" "}
            <HelpKey>Müştəri imtina etdi</HelpKey> basın: təklif hələ göndərilməsə belə, bunu
            dərhal etmək olar. Müddət bitəndə <HelpKey>Müddəti bitmiş kimi işarələ</HelpKey> basın.
            «Göndərildi» və «Baxıldı» əl ilə qoyulmur: birincini{" "}
            <HelpKey>Müştəriyə göndər</HelpKey> düyməsi qoyur, ikincini — keçidi açan müştəri özü.
            Yadda saxlanmamış düzəlişlər basışla birlikdə gedir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            <em>«Təklif «…» kimi işarələndi»</em> mesajı çıxır, status nişanının rəngi dəyişir,{" "}
            <strong>Müştəri razılaşanda</strong> kartında isə bu addımın tarixi görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Təklifi qəbul edilmiş kimi işarələyəndə CRM təklifin məbləğinə müqavilə qaralaması
            yaradır. Müqavilənin müddəti təklifin müddətindən götürülür. Müqaviləyə dərhal
            qiymətlərlə 1 nömrəli əlavə düşür: abunə «Hər ay» bölməsində, qalanı «Bir dəfə»
            bölməsində; endirimlər artıq qiymətlərin içindədir, opsiyalar və «razılaşma ilə» sətirlər
            orada yoxdur.
          </p>
          <p>
            Müqavilə və əlavə imzalananda aylıq hesabı CRM özü yazır — qaralama kimi, abunənin
            başladığı gün. Təklifdə pulsuz dövr varsa, ilk hesab ondan sonra gəlir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Əvvəlcə CRM «Müştəri razılaşdı?» deyə soruşur. «Bəli»dən sonra səhifənin yuxarısında
            müqavilənin nömrəsi (məsələn 2026-014) və <HelpKey>Müqaviləyə bax</HelpKey> düyməsi
            olan yaşıl sətir qalır. Müqavilənin adı — məhsullar və müştəri. Belə müqavilənin hələ
            mətni yoxdur: müqavilə onu yazmağı özü təklif edəcək.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Təklifi rədd etmək üçün <HelpKey>Rədd edilmiş kimi işarələ</HelpKey> basın, qırmızı
            paneldə səbəbi yazın və <HelpKey>Rəddi təsdiqlə</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yuxarıda qırmızı panel açılır: «Rədd səbəbi (şifrələnir)» sahəsi və{" "}
            <HelpKey>Rəddi təsdiqlə</HelpKey> və <HelpKey>Ləğv et</HelpKey> düymələri. Səbəb boş
            olduqca təsdiq düyməsi aktiv deyil və yanında «Səbəb göstərilməlidir.» yazılır.
            Təsdiqdən sonra status «Rədd edildi» olur, səbəb isə ayrıca blokda göstərilir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: PDF, müştəriyə göndərmə, versiyalar və silmə">
        <HelpStep n={1}>
          <p>
            Müştəri üçün sənədi almaq üçün təklifi yadda saxlayın və <HelpKey>PDF</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            PDF yeni vərəqdə açılır. Orada hər blok öz cədvəli və öz yekunu ilə durur; seçimlər
            yekuna daxil olmadığı qeydi ilə ayrıca durur; qiyməti miqdara görə olan sətrin altında
            qiymət şkalası çap olunur. Aşağıda yan-yana «Bir dəfə», «Hər ay», «Hər il» məbləğləri
            və müddət seçilibsə, həmin müddət üçün məbləğ durur. Daha aşağıda sınaq müddəti və ƏDV
            haqqında sətirlər və «Qeyd» başlığı altında qeydləriniz var. Yalnız birdəfəlik
            sətirlərdən ibarət, seçimsiz təklif əvvəlki kimi çap olunur: bir cədvəl və bir yekun.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Təklifi müştəriyə göndərmək üçün onu yadda saxlayın və{" "}
            <HelpKey>Müştəriyə göndər</HelpKey> basın. Təklifin üstündə üç yollu panel açılır:{" "}
            <HelpKey>Məktubla</HelpKey> — «Təklifi aç» düyməsi olan məktub, işarələnibsə PDF ilə;{" "}
            <HelpKey>WhatsApp ilə</HelpKey> — hazır mesajla öz WhatsApp-ınız açılır, onu özünüz
            göndərirsiniz (nömrə ölkə kodu ilə); <HelpKey>Yalnız keçid</HelpKey> — keçid kopyalanır,
            onu istədiyiniz yolla göndərirsiniz.
          </p>
          <p>
            Keçidlə müştəri sistemə girmədən yalnız bu təklifi görür: bloklar, yekun və etibarlılıq
            müddəti. Elə oradaca PDF-i yükləyir, <strong>Təkliflə razıyam</strong> basır (səhifə adını və
            vəzifəsini soruşur), sual verir və ya imtina edir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Status «Göndərildi» olur, başlığın altında zolaq görünür: necə və nə vaxt göndərilib,
            müştəri təklifi neçə dəfə açıb. Müştəri keçidi açanda status özü «Baxıldı» olur.
            Açılış, sual, razılıq və imtina barədə sizə bildiriş gəlir, baş verənlərin hamısı isə{" "}
            <strong>Bu təkliflə nə baş verib</strong> blokunda yazılır. Müştərinin razılığı
            «Müştəri razılaşdı» düyməsi kimi müqavilə qaralaması yaradır. Müştəri üç gün cavab
            verməsə, CRM sizə bir dəfə xatırladır. Məktub getməyibsə, təklif göndərilmiş sayılmır
            və panel bunu deyir.
          </HelpCallout>
          <p>
            Təklif sövdələşməyə aiddirsə, göndərəndə <strong>sövdələşmə özü yenilənir</strong>: məhsullar,
            məbləğ (ƏDV-siz, aylıq xidmətlər 12 ay üçün), son tarix və mərhələ. Sövdələşmə seçilməyibsə,
            panel bu müştərinin açıq sövdələşmələrini təklif edir.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Artıq göndərilmiş təklifə toxunmadan ona yenidən baxmaq üçün{" "}
            <strong>Versiyalar</strong> blokunda <HelpKey>Yeni versiya</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Eyni nömrə və növbəti versiya ilə yeni qaralama açılır: sətirlər, bloklar, endirimlər,
            ƏDV və müddət kopyalanıb. Əvvəlki versiya olduğu kimi qalır. Versiya birdən çox
            olanda həmin blokda ikisini müqayisə etmək olur: nə əlavə edilib, nə silinib və nə
            dəyişib.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Təklifi silmək üçün sağ yuxarıdakı <HelpKey>Sil</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Təklifi sil» pəncərəsi sətirlərin də onunla birlikdə silinəcəyi xəbərdarlığı ilə
            açılır. Təsdiqdən sonra təkliflər siyahısına qayıdırsınız.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Status yalnız irəli gedir — qaralamaya qayıdış yoxdur. Statusu dəyişməzdən və{" "}
          <HelpKey>PDF</HelpKey> basmazdan əvvəl <HelpKey>Yadda saxla</HelpKey> basın: status
          dəyişikliyi və PDF yadda saxlananı götürür, ekrandakı yadda saxlanmamış düzəlişlər isə
          itir.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Silməni geri qaytarmaq olmur və o, təklifin <strong>bütün sətirlərini</strong> silir.
          Susmaya görə təklifləri yalnız administrator silə bilər. <strong>Qeydlər</strong> PDF-də
          çap olunur — müştərinin görməməli olduğunu ora yazmayın.
        </p>
      </HelpCallout>

      <HelpCallout kind="tip">
        <p><strong>Endirimin qiyməti.</strong> Alış qiymətlərini görən işçiyə «Bütün təklifə endirim» altında CRM deyir: bu endirimlə eyni qazancı saxlamaq üçün neçə faiz çox satmaq lazımdır və qazancdan nə qalır. Məhsulun alış qiyməti yazılmayıbsa, bu hesablanmır. Müştəri bunu nə səhifədə, nə PDF-də görmür.</p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Təklif, onun sətirləri və bağlı sövdələşmə yalnız sizin təşkilatınıza məxsusdur. Rədd
          səbəbi şifrələnmiş saxlanılır və PDF-ə düşmür. PDF təşkilatın parametrlərində seçilmiş
          müştərilərlə ünsiyyət dilində çap olunur; o seçilməyibsə — CRM-in sizdə açıq olduğu
          dildə.
        </p>
      </HelpCallout>
    </div>
  )
}
