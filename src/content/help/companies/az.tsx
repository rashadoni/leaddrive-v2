"use client"

/**
 * Companies — help article (Azerbaijani).
 * YALNIZ «Şirkətlər» siyahı səhifəsi haqqında: statuslar, kateqoriyalar,
 * axtarış/çeşidləmə, kütləvi əməliyyatlar, kartlar.
 *
 * Kart kliki şirkətin səhifəsini /companies/[id] açır (ayrı məqalə).
 * Əvvəlki tez-baxış pəncərəsi artıq yoxdur (2026-12-06).
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function CompaniesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="müştəri bazasını idarə edən satış və ya hesab meneceri"
        goal="müştəri şirkətlərini tapmaq, statusunu yeniləmək, kütləvi dəyişiklik etmək və şirkət detallarını açmaq"
      >
        Şirkətlər səhifəsi təşkilatınızın şirkətlərini hər dəfə bir kateqoriya üzrə göstərir:
        əvvəlcə «Müştərilər», qalanları axtarışın yanındakı kateqoriya siyahısındadır. Buradan yeni
        şirkət əlavə edə, mövcudlarını redaktə edə və ya silə bilərsiniz.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Yuxarıda başlıq cari görünən şirkət sayını mötərizədə göstərir (məs.{" "}
          <strong>Şirkətlər (12)</strong>), yanında turu yenidən oynatma və bu kömək düyməsi
          dayanır. Sağ küncdə <HelpKey>Əlavə et</HelpKey> düyməsi yeni şirkət formasını açır.
        </p>
        <p>
          Başlığın altında səhifə təsviri, sonra status üzrə filtr düymələri, axtarış+çeşidləmə
          sətri, seçilmiş şirkətlər üçün kütləvi əməliyyat paneli, saxlanmış görünüş çipləri və
          nəhayət şirkət kartlarının şəbəkəsi gəlir.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Status nişanı">
            Hər kartda redaktə oluna bilən nişan: <strong>Aktiv</strong>,{" "}
            <strong>Perspektiv</strong> və ya <strong>Qeyri-aktiv</strong>. Birbaşa kartdan dəyişə
            bilərsiniz.
          </HelpDef>
          <HelpDef term="Bal pili (HOT / WARM / COLD)">
            Lid balı 0-dan böyük olduqda kartın sağında görünür: ≥70 isti (HOT, yaşıl), ≥40 ilıq
            (WARM, sarı), aşağıda soyuq (COLD, mavi) və yanında rəqəm.
          </HelpDef>
          <HelpDef term="Kart metrikləri">
            İnsan ikonu kontakt sayını, yüksələn xətt ikonu sövdələşmə sayını göstərir; əgər SLA
            siyasəti təyin olunubsa «SLA: …» kimi görünür.
          </HelpDef>
          <HelpDef term="Kateqoriya">
            Şirkətin qrupu: <strong>Müştərilər</strong>, <strong>Tərəfdaşlar</strong>,{" "}
            <strong>Potensial</strong> və ya <strong>Qeyri-aktiv</strong>. Kateqoriya siyahısı
            axtarışın yanındadır, mötərizədə hər birində neçə şirkət olduğu yazılıb. Səhifə hər dəfə
            bir kateqoriyanı göstərir; şirkətin kateqoriyası kütləvi paneldə dəyişdirilir. Status
            nişanından ayrı sahədir.
          </HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: şirkət tapmaq və çeşidləmək">
        <HelpStep n={1}>
          <p>
            Status üzrə daraltmaq üçün filtr düymələrindən birini basın:{" "}
            <HelpKey>Hamısı</HelpKey>, <HelpKey>Aktiv</HelpKey>, <HelpKey>Perspektiv</HelpKey> və ya{" "}
            <HelpKey>Qeyri-aktiv</HelpKey>. Hər düymədə həmin statusdakı şirkət sayı mötərizədə yazılır.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Seçilmiş düymə dolu (default) görünür, qalanları haşiyəli qalır; kart şəbəkəsi yalnız o
            statusa uyğun şirkətləri göstərir və başlıqdakı say yenilənir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Ada görə axtarın: axtarış sahəsinə (lupa ikonlu,{" "}
            <HelpKey>Şirkət axtar…</HelpKey> mətnli) şirkət adını yazın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Siz yazdıqca şəbəkə dərhal süzülür — yalnız adında həmin mətn olan şirkətlər qalır,
            uyğunluq yoxdursa <strong>«Filtrə uyğun şirkət tapılmadı»</strong> yazısı görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Sağdakı çeşidləmə menyusundan sıranı seçin: <HelpKey>Ad A → Z</HelpKey>,{" "}
            <HelpKey>Ad Z → A</HelpKey>, <HelpKey>İsti → Soyuq</HelpKey>,{" "}
            <HelpKey>Soyuq → İsti</HelpKey>, <HelpKey>Bal ↓</HelpKey> və ya{" "}
            <HelpKey>Kontaktlar ↓</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kartlar dərhal yenidən sıralanır — məsələn «İsti → Soyuq» seçəndə HOT şirkətlər başa,
            «Kontaktlar ↓» seçəndə ən çox kontaktı olanlar başa keçir.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            Filtr, axtarış və çeşidləmə birlikdə işləyir: əvvəlcə statusu daraldıb, sonra ada görə
            axtarıb, nəticəni bala görə sıralaya bilərsiniz. Tez-tez istifadə etdiyiniz kombinasiyanı
            aşağıdakı saxlanmış görünüş çiplərinə yaza bilərsiniz.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: siyahı öz sütunlarınızla cədvəl kimi">
        <HelpStep n={1}>
          <p>
            Siyahının üstündə sağda <HelpKey>Kartlar</HelpKey> əvəzinə <HelpKey>Cədvəl</HelpKey> seçin. Əvvəlcə şirkətinizin yaratdığı sahələr, sonra status, şəhər, telefon, kontakt və sövdələşmə sayı gəlir. Brauzer seçiminizi yadda saxlayır.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Sütunlar</HelpKey> düyməsini basın: <HelpKey>Əlavə et</HelpKey> sütunu cədvələ qoyur, oxlar yerini dəyişir, <HelpKey>Çıxar</HelpKey> onu götürür. Administrator yeni sahəni elə burada yarada bilər.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Sütunun adına basın — şirkətlər ona görə çeşidlənir, bir də basın — tərsinə; boş olanlar həmişə sonda qalır. Yanındakı filtr işarəsi dəyərə görə seçir, cədvəlin üstündəki <HelpKey>Qruplaşdır</HelpKey> isə şirkətləri, məsələn, rayona və ya statusa görə yığır.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Sütunlar, filtr və sıra qalsın deyə cədvəlin üstündəki sarı sətirdə <HelpKey>Bu görünüşə saxla</HelpKey> və ya <HelpKey>Yeni görünüş kimi saxla</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Xüsusi sahələr elə xanada dəyişdirilir. Kilidli sahəni yalnız administrator dəyişir. Telefonda cədvəl əvəzinə kartlar görünür, hər birinin altında dörd dolu xüsusi sahəyə qədər.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: yeni şirkət əlavə etmək">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Əlavə et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Şirkət forması boş açılır — ad, sənaye, status, şəhər/ölkə, vebsayt, e-poçt, telefon və
            digər sahələri burada doldurursunuz.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sahələri doldurub formanı yadda saxlayın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Form bağlanır, siyahı avtomatik yenilənir və yeni şirkət kart kimi şəbəkədə görünür;
            başlıqdakı say bir vahid artır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: kartdan statusu redaktə etmək">
        <HelpStep n={1}>
          <p>
            Kartdakı status nişanına (<strong>Aktiv</strong> / <strong>Perspektiv</strong> /{" "}
            <strong>Qeyri-aktiv</strong>) klikləyin. Bu sahə birbaşa kartda dəyişdirilir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Nişan açılan seçimə çevrilir; yeni statusu seçəndə kart yerində yenilənir.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            Status nişanı kartın gövdəsindən ayrıdır. Nişana klikləmək statusu dəyişir; kartın qalan
            yerinə klikləmək isə <strong>şirkətin səhifəsini</strong> açır. Səhv yeri klikləsəniz
            «geri» oxu ilə qayıdın.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: kütləvi əməliyyatlar">
        <HelpStep n={1}>
          <p>
            Hər kartın sol yuxarı küncündəki onay qutusuna klikləyərək bir neçə şirkət seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Seçilən kart nazik haşiyə və yüngül fon ilə işarələnir; kütləvi əməliyyat paneli neçə
            şirkətin seçildiyini göstərir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Paneldə <HelpKey>Statusu təyin et…</HelpKey> menyusundan yeni status (Aktiv / Perspektiv /
            Qeyri-aktiv) və ya <HelpKey>Kateqoriyanı təyin et…</HelpKey> menyusundan kateqoriya
            (Müştəri / Tərəfdaş / Potensial / Qeyri-aktiv) seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Dəyişiklik bütün seçilən şirkətlərə tətbiq olunur, «{"{say}"} şirkət yeniləndi» bildirişi
            çıxır, seçim sıfırlanır və siyahı yenilənir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Seçilmişləri silmək üçün panelin sağındakı <HelpKey>Sil</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Təsdiq pəncərəsi neçə şirkətin siləcəyini soruşur («{"{say}"} şirkət»); təsdiqdən sonra
            onlar şəbəkədən çıxır və «{"{say}"} şirkət silindi» bildirişi görünür.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            Filtri və ya axtarışı dəyişəndə seçim avtomatik sıfırlanır — çünki seçilmiş şirkətlər
            artıq görünməyə bilər. Kütləvi silmə geri qaytarıla bilməz, ona görə təsdiqdən əvvəl
            sayı yoxlayın.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: şirkəti açmaq">
        <HelpStep n={1}>
          <p>Şirkətin kartına (onay qutusu, status nişanı və redaktə düymələrindən kənar yerə) klikləyin.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Şirkətin səhifəsi açılır: göstəricilər, rekvizitlər və tablar —{" "}
            <HelpKey>İcmal</HelpKey>, <HelpKey>Kontaktlar</HelpKey>, <HelpKey>Sövdələşmələr</HelpKey>,{" "}
            <HelpKey>Xronologiya</HelpKey>, <HelpKey>Zənglər</HelpKey> və başqaları.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Kontaktlar</HelpKey> tabında yeni adamı birbaşa bu şirkətdə yaratmaq üçün{" "}
            <HelpKey>Kontakt əlavə et</HelpKey>, CRM-də artıq olan adamı tapmaq üçün{" "}
            <HelpKey>Mövcud kontaktı bağla</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kontakt şirkətin siyahısında görünür. <HelpKey>Şirkətdən çıxar</HelpKey> onu şirkətdən
            ayırır — kontaktın özü CRM-də qalır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Sövdələşmələr</HelpKey> tabında <HelpKey>Yeni sövdələşmə</HelpKey> bu şirkət üçün
            sövdələşmə yaradır, <HelpKey>Xronologiya</HelpKey> tabında <HelpKey>Qeyd et</HelpKey> qeyd,
            zəng, e-poçt və ya görüşü yadda saxlayır.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>Şirkətin səhifəsinin öz kömək məqaləsi var — şirkət adının yanındakı kömək düyməsi.</p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: kartdan tez redaktə və ya silmə">
        <HelpStep n={1}>
          <p>
            Şirkətin səhifəsini açmadan tez redaktə və ya silmə üçün kartın aşağı-sağ küncündəki qələm
            (<HelpKey>Redaktə et</HelpKey>) və ya zibil qabı (<HelpKey>Sil</HelpKey>) ikonlarından
            istifadə edin. Bu düymələr adətən yarı-şəffafdır, kartın üzərinə gələndə tam görünür.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Qələm şirkət formasını redaktə rejimində açır; zibil qabı tək şirkət üçün təsdiq
            pəncərəsini açır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Siyahının üstündəki saxlanmış görünüş çipləri cari filtr + axtarış + çeşidləmə
          kombinasiyasını yadda saxlamağa imkan verir — eyni süzgəci hər dəfə yenidən qurmadan bir
          kliklə geri qaytarın.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bu səhifə yalnız öz təşkilatınızın şirkətlərini göstərir — başqa
          tenant-ların məlumatı heç vaxt görünmür. Status, kateqoriya, redaktə və silmə əməliyyatları
          serverdə təşkilatınızla məhdudlaşdırılır.
        </p>
      </HelpCallout>
    </div>
  )
}
