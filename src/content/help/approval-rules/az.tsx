"use client"

/**
 * Approval Routing Rules — help article (Azerbaijani).
 * Yalnız «Müqavilələr» menyusundakı «Razılaşdırma qaydaları» səhifəsini əhatə edir
 * (qayda yaratma/redaktə, şərtlər, hərəkətlər — mərhələ əlavə/atla,
 * şablon əhatəsi, aktiv/qeyri-aktiv vəziyyət, qaydanın söndürülməsi).
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function approvalrulesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Əməliyyat administratoru və ya satış menecerisiniz"
        goal="Müqavilə atributlarına görə razılaşdırma zəncirinə avtomatik mərhələ əlavə edən və ya mövcud mərhələni buraxan qaydalar qurmaq"
      >
        Səhifəyə «Müqavilələr» bölməsinin menyusundan (bölmənin tam görünüşündə) çatırsınız:{" "}
        <HelpKey>Razılaşdırma qaydaları</HelpKey>. Sadə görünüşdə bu qaydalar tətbiq olunmur — razılaşdırma bir
        kliklə gedir, səhifə bunu özü yazır. Bütün qaydalar yalnız sizin təşkilatınız üçündür. Qaydalar müqavilə{" "}
        <strong>razılaşdırmaya göndərilən an</strong> yoxlanılır: şərtlərinə uyğun gələn hər qayda
        razılaşdırma zəncirinə avtomatik mərhələ əlavə edir və ya mövcud mərhələni buraxır. Qayda
        yaratmaq, redaktə etmək və ya söndürmək yalnız <strong>administratora</strong> və{" "}
        <strong>menecerə</strong> açıqdır — qalanlar siyahını yalnız oxuya bilir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Başlığın solunda <HelpKey>Müqavilələr</HelpKey> səhifəsinə qaytaran ox, yanında budaqlanma
          ikonası ilə <HelpKey>Razılaşdırma marşrutu qaydaları</HelpKey> adı, altında «Müqavilə
          atributlarına görə şərti mərhələ əlavəsi / atlanması» izahı durur. Yazı icazəniz varsa,
          sağda <HelpKey>Qayda Əlavə Et</HelpKey> düyməsi görünür. Altda qaydalar siyahısı gəlir —
          hələ heç biri yoxdursa, onun yerinə boş vəziyyət kartı çıxır.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Qayda">Adlı dəst: bir neçə şərt (nə vaxt işə düşsün) + bir neçə hərəkət (nə etsin) + uyğunluq məntiqi + aktiv/qeyri-aktiv vəziyyət.</HelpDef>
          <HelpDef term="Şərt">Müqavilədə nəyin yoxlandığı — Məbləğ, Müqavilə növü və ya Valyuta — müqayisə (bərabərdir, bərabər deyil, çoxdur, ən azı, azdır, ən çox, bunlardan biri) və dəyərlə.</HelpDef>
          <HelpDef term="Uyğunluq məntiqi">«Bütün şərtlər» (hamısı ödənməlidir) yoxsa «İstənilən şərt» (biri bəs edir).</HelpDef>
          <HelpDef term="Hərəkət">Qayda işə düşəndə baş verən: «Mərhələ əlavə et» (zəncirə razılaşdırma mərhələsi əlavə edir) və ya «Mərhələni burax» (mövcud mərhələni buraxır).</HelpDef>
          <HelpDef term="Şablon">Qaydanın yalnız bir şablonun müqavilələrinə, yoxsa bütün müqavilələrə tətbiq olunması.</HelpDef>
          <HelpDef term="Mövqe">«Mərhələ əlavə et» üçün yeni mərhələnin zəncirdə hansı yerə daxil ediləcəyi (boş = sona əlavə edilir).</HelpDef>
          <HelpDef term="İcraçı rolu">Əlavə edilən mərhələni kim razılaşdırır: Administrator, Menecer, Satış və ya Dəstək. Rol seçilməyibsə — menecer və ya administrator.</HelpDef>
        </dl>
        <p>
          Hər qayda kartında ad, yanında <strong>Aktiv</strong> / <strong>Qeyri-aktiv</strong> nişanı,
          sonra ya şablonun adı nişanı, ya da <strong>Bütün müqavilələr</strong> nişanı
          olur. Altında bir sətirdə xülasə var: <em>Uyğunluq məntiqi</em> (Bütün şərtlər / İstənilən
          şərt), şərtlərin sayı və hərəkətlərin sayı. Sağda isə düymələr durur: açıb-yığma oxu
          (şərtlərin və hərəkətlərin təfərrüatını göstərir), redaktə (dişli çarx ikonası) və qayda
          aktivdirsə qırmızı zibil qutusu ikonası (söndürmə). Redaktə və söndürmə düymələri yalnız yazı
          icazəniz olduqda görünür.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: yeni qayda yarat">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Qayda Əlavə Et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Qayda Yarat» başlıqlı pəncərə açılır. İçində ardıcıl olaraq <strong>Qayda adı *</strong>,{" "}
            <strong>Şablon (istəyə bağlı)</strong>, <strong>Uyğunluq məntiqi</strong>,{" "}
            <strong>Qayda aktivdir</strong> qeyd qutusu (standart olaraq işarələnmiş), bir{" "}
            <strong>Şərtlər</strong> bölməsi və bir <strong>Hərəkətlər *</strong> bölməsi var.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Qayda adı</strong> yazın — bu məcburi sahədir (məs. «Böyük müqavilələr üçün CFO
            razılığı»).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sahədə «məs. Böyük müqavilələr üçün CFO razılığı» göstərici mətni durur. Adı boş buraxıb
            yadda saxlamağa çalışsanız, pəncərənin altında qırmızı «Qayda adını daxil edin.»
            xəbərdarlığı çıxır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Şablon (istəyə bağlı)</strong> açılan siyahısından seçim edin: qaydanı yalnız bir
            müqavilə şablonuna bağlayın, yoxsa <HelpKey>Bütün müqavilələr</HelpKey> kimi
            saxlayın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Açılan siyahının ilk variantı «Bütün müqavilələr» olur; altında
            təşkilatınızın mövcud müqavilə şablonları sadalanır. (Heç şablon yoxdursa, yalnız
            «Bütün müqavilələr» görünür.)
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            <strong>Uyğunluq məntiqi</strong> seçin: <HelpKey>Bütün şərtlər</HelpKey> — qaydanın
            işə düşməsi üçün hər şərt ödənməlidir; <HelpKey>İstənilən şərt</HelpKey> — bir
            şərt kifayətdir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Açılan siyahıda iki variant var: «Bütün şərtlər» və «İstənilən şərt». Standart
            olaraq «Bütün şərtlər» seçilidir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            İstəyə bağlı olaraq şərt əlavə edin. <strong>Şərtlər</strong> bölməsində hər sətirdə üç
            element var: nəyin yoxlandığı (Məbləğ / Müqavilə növü / Valyuta),{" "}
            müqayisə siyahısı və dəyər. Yeni sətir
            üçün <HelpKey>Şərt əlavə et</HelpKey>, sətri silmək üçün yanındakı × düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Birinci siyahı «Məbləğ», «Müqavilə növü», «Valyuta» variantlarını verir.
            Müqayisə siyahısında «bərabərdir», «bərabər deyil», «çoxdur», «ən azı», «azdır», «ən çox» və
            «bunlardan biri» var. Müqavilə növü üçün dəyər növlərin sözlə yazılmış siyahısından seçilir.{" "}
            <HelpKey>bunlardan biri</HelpKey> seçiləndə dəyər sahəsinə vergüllə ayrılmış bir neçə dəyər yaza
            bilərsiniz (məsələn, «AZN, USD»). Boş dəyərli şərtlər yadda saxlanarkən nəzərə alınmır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>
            <strong>Hərəkətlər *</strong> bölməsində ən azı bir hərəkət qurun. Hər hərəkət üçün növ
            seçin — <HelpKey>Mərhələ əlavə et</HelpKey> və ya <HelpKey>Mərhələni burax</HelpKey> — və{" "}
            <strong>Mərhələ adı *</strong> yazın (məcburi). «Mərhələ əlavə et» seçiləndə əlavə olaraq{" "}
            <strong>Mövqeyə daxil et</strong> (rəqəm) və <strong>İcraçı rolu</strong> sahələri görünür.
            Yeni hərəkət üçün <HelpKey>Hərəkət əlavə et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər hərəkət çərçivə içində göstərilir. «Mərhələ əlavə et» seçəndə «Mövqeyə daxil et» («boş =
            sona əlavə et» göstəricisi ilə) və «İcraçı rolu» siyahısı (Administrator, Menecer, Satış, Dəstək;
            boş — «Menecer və ya administrator») görünür; «Mərhələni burax» seçəndə bu əlavə sahələr gizlənir. Birdən çox hərəkət
            varsa, hər çərçivənin sağında onu silmək üçün × düyməsi olur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={7}>
          <p>
            Altdakı <HelpKey>Qaydanı yadda saxla</HelpKey> düyməsini basın. (Fikrinizi dəyişsəniz —{" "}
            <HelpKey>Ləğv et</HelpKey> ilə bağlayın.)
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yadda saxlanarkən düymənin yanında fırlanan göstərici çıxır və düymə müvəqqəti deaktiv
            olur. Uğurla saxlanan kimi pəncərə bağlanır və yeni qayda siyahıda peyda olur. Hərəkətdə
            mərhələ adı boş qalıbsa, «Hər hərəkətin mərhələ adı olmalıdır.» xəbərdarlığı çıxır;
            server qəbul etmirsə, «Qayda saxlanılmadı. Yenidən cəhd edin.» mesajı görünür.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: qaydanı oxu, redaktə et və söndür">
        <HelpStep n={1}>
          <p>
            Qaydanın şərt və hərəkətlərini görmək üçün kartın sağındakı aşağı ox ikonasını basın
            (yenidən basanda yığılır).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kart açılır və iki blok göstərir: <strong>Şərtlər</strong> (uyğunluq məntiqi mötərizədə
            yazılır; hər şərt sözlə yazılmış sətirdir — nə yoxlanılır, müqayisə, dəyər) və{" "}
            <strong>Hərəkətlər</strong> (hər biri «Mərhələ əlavə et» yaxud «Mərhələni burax» nişanı, mərhələ
            adı, varsa «@ mövqe N» və mötərizədə icraçı rolu ilə). Şərt yoxdursa «Şərt yoxdur (qayda
            həmişə uyğun gəlir)» yazısı görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Qaydanı dəyişmək üçün kartdakı dişli çarx ikonalı (<HelpKey>Qaydanı Redaktə Et</HelpKey>) düyməni
            basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Qaydanı Redaktə Et» başlıqlı, mövcud ad, şablon, məntiq, vəziyyət, şərtlər və
            hərəkətlərlə əvvəlcədən doldurulmuş eyni forma açılır. Dəyişiklikləri edib{" "}
            <HelpKey>Qaydanı yadda saxla</HelpKey> ilə təsdiqləyin.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Qaydanı söndürmək üçün kartdakı qırmızı zibil qutusu ikonalı düyməni basın. (Bu düymə
            yalnız qayda aktiv olduqda görünür.)
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Qayda söndürülür: kartdakı nişan <strong>Aktiv</strong>-dən boz <strong>Qeyri-aktiv</strong>-ə
            keçir və qırmızı zibil qutusu ikonası kartdan yox olur. Qaydanın özü siyahıda qalır,
            sadəcə razılaşdırma zamanı işə düşmür. Yenidən işə salmaq üçün qaydanı redaktə edib{" "}
            <HelpKey>Qayda aktivdir</HelpKey> qeyd qutusunu işarələyin.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Şərtsiz qayda <strong>hər müqaviləyə</strong> tətbiq olunur — bunu səhifə «Şərt yoxdur (qayda
          həmişə uyğun gəlir)» kimi göstərir. Bütün müqavilələrə bir razılaşdırma mərhələsi əlavə etmək
          istəyirsinizsə, şərtləri boş buraxın və yalnız hərəkəti qurun. Şərtləri yalnız qaydanı
          müqavilənin məbləği, növü və ya valyutası ilə dəqiqləşdirmək istəyəndə əlavə edin.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Kartdakı qırmızı zibil qutusu düyməsi qaydanı <strong>silmir</strong>, onu{" "}
          <strong>söndürür</strong> (qeyri-aktiv edir) — qayda siyahıda qalır, sadəcə artıq işə
          düşmür. Hər hərəkətin mütləq mərhələ adı olmalıdır; boş mərhələ adı ilə qaydanı yadda saxlaya
          bilməyəcəksiniz. Unutmayın ki, qaydalar yalnız müqavilə{" "}
          <strong>razılaşdırmaya göndərilən an</strong> yoxlanılır — artıq prosesdə olan müqavilələrin
          zəncirini geriyə dəyişmir.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün qaydalar təşkilatınızla məhdudlaşır — yalnız öz təşkilatınızın qaydalarını və müqavilə
          şablonlarını görürsünüz. Qayda yaratmaq, redaktə etmək və söndürmək yalnız{" "}
          <strong>administratora</strong> və <strong>menecerə</strong>
          açıqdır; qalanlar üçün <HelpKey>Qayda Əlavə Et</HelpKey>, redaktə və
          söndürmə düymələri ümumiyyətlə göstərilmir.
        </p>
      </HelpCallout>
    </div>
  )
}
