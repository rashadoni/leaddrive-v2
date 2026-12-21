"use client"

/**
 * Deals (Satış boru xətti) — help article (Azerbaijani).
 * Köhnə paylaşılan "list-power" məqaləsindən ayrılıb — yalnız Sövdələşmələr
 * səhifəsinə (Kanban / Siyahı / Analitika + Da Vinci AI) fokuslanır.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function DealsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Satış meneceri"
        goal="Sövdələşmələri liddən bağlanmaya qədər bir səhifədə idarə et"
      >
        Səhifə açılanda <strong>Kanban</strong> görünüşü gəlir. Yuxarıda üç
        nişan var — <HelpKey>Analitika</HelpKey>, <HelpKey>Kanban</HelpKey>,{" "}
        <HelpKey>Siyahı</HelpKey> — və başlığın altında neçə sövdələşməniz
        olduğu yazılır. Bütün məbləğlər ₼ ilə göstərilir. Yalnız öz
        təşkilatınızın sövdələşmələrini görürsünüz.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Üst sətir görünüşü dəyişir, sağ tərəf isə hərəkəti idarə edir. Birdən
          çox boru xəttiniz varsa, sağda <strong>boru xətti seçici</strong>{" "}
          görünür (defolt olan ★ ilə işarələnir); Kanban və Siyahıda{" "}
          <strong>sıralama</strong> menyusu və narıncı <HelpKey>Yeni
          sövdələşmə</HelpKey> düyməsi də sağdadır.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Analitika">Sövdələşmələrin diaqram və göstəricilərlə icmalı.</HelpDef>
          <HelpDef term="Kanban">Mərhələ-sütunları; sövdələşmələri sürükləyib köçürün.</HelpDef>
          <HelpDef term="Siyahı">Cədvəl görünüşü — sahələri birbaşa redaktə edin, toplu əməliyyatlar.</HelpDef>
          <HelpDef term="Ehtimal">Sövdələşmənin bağlanma ehtimalı (%) — ≥70 yaşıl, ≥40 sarı.</HelpDef>
          <HelpDef term="Çəkili">Açıq sövdələrin öz ehtimalına vurulmuş cəmi.</HelpDef>
        </dl>
        <p>
          Nişanların altında <strong>Da Vinci</strong> AI düyməsi var: bütün
          boru xətti üzrə dil-əsaslı təhlil yaradır (boş boru xəttində passivdir).
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: yeni sövdələşmə yarat">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı narıncı <HelpKey>Yeni sövdələşmə</HelpKey> düyməsini
            basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sövdələşmə forması açılır — ad, dəyər, mərhələ, ehtimal, gözlənilən
            bağlanma və əlaqəli şirkət üçün sahələr.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Sahələri doldurub <HelpKey>Saxla</HelpKey> ilə təsdiqləyin. Şirkəti adı ilə axtarırsınız:
            yazmağa başlayın və sahənin altındakı siyahıdan seçin; belə şirkət yoxdursa — siyahının altında{" "}
            <HelpKey>«…» şirkətini yarat</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Forma bağlanır, yeni sövdələşmə dərhal cədvəldə / Kanban
            sütununda peyda olur, başlığın altındakı sayğac bir artır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: Kanbanda mərhələni dəyiş">
        <HelpStep n={1}>
          <p>
            <HelpKey>Kanban</HelpKey> nişanına keçin. Yuxarıda dörd kart var —{" "}
            <strong>Cəmi sövdələşmə</strong>, <strong>Huni dəyəri</strong>,{" "}
            <strong>Qazanıldı</strong> və <strong>İtirildi</strong> — onların
            altında isə mərhələ üzrə rəngli <strong>Huni / Çəkili</strong> zolaq
            var (boru xəttində dəyər olduqda).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər mərhələ üçün bir sütun; kartlarda ad, şirkət, məbləğ və ehtimal,
            durğun sövdələrdə isə «{"{gün}"}g durğunluq» nişanı görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Bir kartı tutub başqa sütuna <strong>sürükləyin</strong> —
            mərhələ dəyişəcək. Sürətli baxış üçün kartdakı tapşırıq sahəsindən
            o sövdəyə <HelpKey>Tapşırıq</HelpKey> da əlavə edə bilərsiniz.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kart yeni sütuna keçir; yuxarıdakı göstəricilər və zolaq yenilənir.
            Keçidə icazə yoxdursa, qırmızı banner səbəbi yazır və kart geri qayıdır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Bir kartın üstünə <strong>klikləyin</strong> ki, həmin sövdənin tam
            səhifəsinə keçəsiniz.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sövdələşmənin detal səhifəsi açılır (məlumat, əlaqə, təkliflər,
            tarixçə və s.).
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: axtar, süz və sırala">
        <HelpStep n={1}>
          <p>
            Kanban və ya Siyahıda axtarış xanasına yazın (<em>{"Sövdələşmə axtar…"}</em>).
            Axtarış ada, şirkətə və qeydlərə baxır.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Nəticələr canlı süzülür; xananın yanında <strong>tapılan / cəmi</strong>{" "}
            sayğacı çıxır (məs. 8 / 42).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Axtarışın altındakı <strong>mərhələ qabarcıqları</strong>ndan birinə
            basın. <HelpKey>Hamısı</HelpKey> filtri sıfırlayır; hər qabarcıqda o
            mərhələdəki sövdə sayı mötərizədə göstərilir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Seçilmiş qabarcıq tündləşir, yalnız həmin mərhələnin sövdələri qalır.
            Eyni qabarcığa təkrar basmaq filtri ləğv edir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Sağdakı <strong>sıralama</strong> menyusundan birini seçin: ən
            yenilər, ən köhnələr, məbləğ ↓/↑, ad A→Z, ehtimal ↓ və ya gözlənilən
            bağlanma ↑.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sövdələşmələr seçilmiş qaydaya görə dərhal yenidən sıralanır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: Siyahıda birbaşa redaktə et">
        <p>
          <HelpKey>Siyahı</HelpKey> görünüşü cədvəl verir: Ad, Şirkət,
          Sövdələşmə dəyəri, Status (mərhələ), Ehtimal və Gözlənilən bağlanma
          sütunları. Hüceyrələrin çoxu yerindəcə redaktə olunur.
        </p>
        <HelpStep n={1}>
          <p>
            Dəyər, ehtimal və ya tarix hüceyrəsinə basıb yeni dəyər yazın;
            adı dəyişmək üçün ada <strong>iki dəfə klikləyin</strong>, ada bir
            dəfə kliklə isə sövdə səhifəsi açılır. Mərhələni dəyişmək üçün
            Status hüceyrəsindəki rəngli nöqtəni basıb siyahıdan seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sahə redaktə rejiminə keçir; saxlananda dəyər yenilənir. Səhv dəyər
            (boş və ya rəqəm deyil) qırmızı bildiriş verir və sahə əvvəlki
            dəyərinə qayıdır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Sətir(lər) seçmək üçün sol kənardakı qutucuğu, hamısını seçmək üçün
            başlıqdakı qutucuğu işarələyin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yuxarıda <strong>toplu əməliyyatlar paneli</strong> açılır: «Mərhələyə
            köçür…», məsul şəxs seçimi və <HelpKey>Sil</HelpKey>. Başlıq
            qutucuğu seçimə görə üç vəziyyət göstərir — boş / qismən / hamısı.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Paneldən mərhələ seçin, məsul şəxs təyin edin və ya silin. Toplu
            silmə təsdiq pəncərəsi açır.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Əməliyyat bitəndə neçə sövdənin dəyişdiyini yazan toast çıxır, seçim
            təmizlənir, cədvəl yenilənir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Süzgəc dəstinizi saxlamaq üçün cədvəlin üstündəki{" "}
            <strong>saxlanmış görünüş</strong> zolağından istifadə edin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Cari axtarış, mərhələ filtri, sıralama və boru xətti bir görünüşə
            yığılır; bir kliklə yenidən tətbiq olunur.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: Siyahıda öz sütunlarınız">
        <HelpStep n={1}>
          <p>
            <HelpKey>Siyahı</HelpKey> tabında cədvəlin üstündə sağda <HelpKey>Sütunlar</HelpKey> düyməsini basın. Panel açılır: solda — cədvəlin indi göstərdikləri, sağda — əlavə etmək mümkün olanlar: standart sütunlar və şirkətin xüsusi sahələri.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Lazım olan sütunun yanında <HelpKey>Əlavə et</HelpKey> basın, oxlarla yerinə qoyun, artığını <HelpKey>Çıxar</HelpKey> düyməsi ilə götürün. Sövdələşmənin adı həmişə birincidir. Cədvəl dərhal dəyişir.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Cədvəlin üstündə «Sütunlar dəyişdi» sətri görünəcək. <HelpKey>Bu görünüşə saxla</HelpKey> və ya <HelpKey>Yeni görünüş kimi saxla</HelpKey> basın — əks halda səhifə yenilənəndə sütunlar əvvəlki kimi olacaq. «default» işarəli görünüş özü açılır.
          </p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Xüsusi sahələr birbaşa cədvəlin xanasında dəyişdirilir. Kilidli sahəni yalnız administrator dəyişir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: sövdələşmənin kodu və adı">
        <HelpStep n={1}>
          <p>
            Administrator «Satış» menyusunda <HelpKey>Sövdələşmənin kodu və adı</HelpKey> bölməsini açır. Solda kod: <HelpKey>Vermək</HelpKey>, prefiks (məsələn, AZE) və nömrədə neçə rəqəm. Sağda ad: <HelpKey>Özü yığılsın</HelpKey>, hissələr ardıcıllıqla — şirkət, kontakt, məsul, satış hunisi və ya istənilən öz sahə — və ayırıcı.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Yadda saxla</HelpKey> düyməsini basın. Hələ kodu olmayan sövdələşmələr onu yaradılma sırası ilə alacaq — ən köhnədən başlayaraq. Onların adları dəyişmir.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Yeni sövdələşmə formasında ad yazılmır: seçilmiş sahələrdən yığılır və dərhal görünür. <HelpKey>Əlavə qeyd</HelpKey> sahəsinə adın sonuna düşəcək sözləri yazmaq olar.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kod sövdələşmənin başlığında <HelpKey>Kopyala</HelpKey> düyməsi ilə durur. Siyahıda onu «Kod» sütunu kimi əlavə etmək olar, axtarış isə sövdələşməni kodun bir hissəsi ilə tapır — məsələn, «2291». Şirkət, kontakt, məsul, satış hunisi, qaydadakı öz sahə və ya əlavə qeyd dəyişəndə ad yenidən yığılır; məbləğ və mərhələ ona toxunmur.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: sövdələşmənin surəti, mərhələdə günlər və sahə izahları">
        <HelpStep n={1}>
          <p>
            Mərhələ zolağında cari mərhələnin yanında günlərin sayı görünür: «9 gün» — sövdələşmə bu mərhələdə nə qədərdir. Kursoru gətirin — hansı tarixdən və ümumilikdə nə qədər işdə olduğunu görəcəksiniz. Bağlanmış sövdələşmədə «77 günə» yazılır: yaradılmadan qələbəyə və ya uduzmağa qədər keçən vaxt.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Sövdələşmənin başlığındakı <HelpKey>Surət çıxar</HelpKey> düyməsi eyni müştəriyə təkrar satış və ya oxşar sövdələşmə üçündür. Panel nəyin keçəcəyini göstərir: şirkət və əlaqə, məbləğ, valyuta, satış hunisi, məhsullar, öz sahələriniz və etiketlər. <HelpKey>Surət yarat</HelpKey> düyməsini basın — yeni sövdələşmə dərhal açılacaq.
          </p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Surət hunisinin birinci mərhələsindən başlayır, məsul şəxs düyməni basandır, kodu özünündür. Hesablar, kommersiya təklifləri, müqavilələr, lent, tapşırıqlar və fayllar köhnə sövdələşmədə qalır. Rolunuzun dəyişə bilmədiyi sahə köçürülmür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Administrator öz sahəsi üçün <HelpKey>Bu sahə nə üçündür</HelpKey> sətrini yaza bilər (Parametrlər → Xüsusi sahələr). O, sahənin yanında ⓘ altında görünür. Sahə «Doldurmaq məsləhətdir» olub boş qalarsa, forma yadda saxlamadan əvvəl onu eyni sözlərlə adlandırır: <HelpKey>Doldur</HelpKey> və ya <HelpKey>Belə saxla</HelpKey>.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Sövdələşmə pəncərəsində nəyisə dəyişib onu çarpaz, Esc və ya «Ləğv et» ilə bağlasanız, pəncərə <HelpKey>Yadda saxlamadan bağlansın?</HelpKey> soruşacaq və nəyin dəyişdiyini sadalayacaq. Heç nə dəyişməmisinizsə — dərhal bağlanır.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: mərhələnin addımları, qruplaşdırma və sütun üzrə filtr">
        <HelpStep n={1}>
          <p>
            Mərhələ zolağının altında <HelpKey>«…» mərhələsində</HelpKey> bloku var: bu mərhələdə nə etməli, neçəsindən neçəsi edilib. Addımları administrator «Parametrlər → Satış mərhələləri» bölməsində yazır. Adi addımı özünüz işarələyin — məsələn, «Qərar verən şəxslə danışmaq». Sahəli addım sahə dolanda özü qeyd olunur; yanında <HelpKey>Doldur</HelpKey> düyməsi var. Sövdələşməni işarələnməmiş addımlarla da irəli keçirmək olar.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            «Siyahı» vərəqində <HelpKey>Qruplaşdır</HelpKey> seçin: mərhələ, məsul şəxs, şirkət, bağlanma ayı və ya «siyahı», «bəli/xeyr» tipli öz sahəniz üzrə. Qrupda sövdələşmələrin sayı və hər valyuta üzrə ayrıca məbləğ görünür; qrup klikləməklə yığılır.
          </p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Qruplar yüklənmiş səhifəni yox, bütün sövdələşmələri sayır: «Leyla» qrupunda onun bütün sövdələşmələri olacaq, 300 olsa belə.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Sütunun adına klikləyin — filtr açılacaq. Siyahıda dəyərlər sövdələşmə sayı ilə işarələnir, məbləğ və tarixdə — «başlanğıc / son», mətndə — «daxildir». Məsələn: «Region: Bakı, Gəncə» və ya «Sövdələşmə dəyəri: 5 000-dən». Aktiv filtrlər cədvəlin üstündə bir sıra durur, hər biri xaç işarəsi ilə götürülür.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Qruplaşdırma və filtrlər sütunlar kimi görünüşdə saxlanılır: <HelpKey>Bu görünüşə saxla</HelpKey>.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: Da Vinci AI təhlili">
        <HelpStep n={1}>
          <p>
            Nişanların altındakı <HelpKey>Da Vinci analitika</HelpKey> düyməsini
            basın (boru xəttində ən azı bir sövdə olmalıdır).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Aşağıda kart açılır və yüklənmə göstəricisi dönür, sonra boru
            xəttiniz üzrə mətn təhlili görünür. Şəbəkə xətası olarsa, kartda
            qırmızı xəbərdarlıq çıxır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Oxuduqdan sonra kartı sağ yuxarıdakı <HelpKey>×</HelpKey> ilə bağlayın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Təhlil kartı yığışır; sövdələşmə görünüşünüz olduğu kimi qalır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          <strong>Ehtimal</strong> və <strong>gözlənilən bağlanma</strong> ən
          təsirli sahələrdir: Kanbandakı <em>Çəkili</em> zolaq və Proqnoz
          səhifəsi onları oxuyur. Hər sövdədə bu ikisini dürüst saxlayın ki,
          proqnoz da dəqiq olsun.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Sürükləyib mərhələni dəyişmək boru xəttinin keçid qaydalarına tabedir —
          bəzi keçidlər bloklana bilər və qırmızı banner səbəbi yazır. Belə
          halda kart avtomatik əvvəlki sütununa qayıdır; məcbur etməyin,
          tələbləri tamamlayın.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün sövdələşmələr təşkilatınızla məhdudlaşır — siz yalnız öz
          tenant-ınızın sövdələrini görür, redaktə edir və silirsiniz. Silmə
          əvvəlcə təsdiq pəncərəsi tələb edir; toplu silmə də seçilmiş sayı
          göstərən təsdiq verir.
        </p>
      </HelpCallout>
    </div>
  )
}
