"use client"

/**
 * Product detail — kömək məqaləsi (Azərbaycan dili).
 * Bir məhsulun/xidmətin səhifəsini təsvir edir: /products/[id].
 * Əsas ssenari = məhsulu açmaq, necə satıldığına baxmaq (necə ödənilir,
 * qiymət nəyə görədir, qiymət neçədir, təklifdə necə duracaq), onu yeni
 * məhsulun forması ilə eyni formada dəyişmək və silmək. Kataloq siyahısı
 * bura daxil DEYİL.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ProductdetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Kataloq administratoru və ya satış rəhbərisiniz"
        goal="Bir məhsulu və ya xidməti açmaq, necə satıldığını və təklifdə necə duracağını yoxlamaq, onu dəyişmək və ya silmək"
      >
        Bu səhifəyə <HelpKey>Məhsullar və Xidmətlər</HelpKey> kataloqunda istənilən sətrə basaraq
        gəlirsiniz. Kataloq sətrindəki qələm bu səhifəni birbaşa redaktə rejimində açır. Səhifə
        təşkilatınızın bir məhsulunu göstərir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Yuxarıda — «geri» oxu, qutu ikonu və məhsulun <strong>adı</strong>. Adın altında iki
          qeyd var: necə ödənilir (<strong>Bir dəfə</strong>, <strong>Hər ay</strong>,{" "}
          <strong>Hər il</strong> və ya <strong>Seçilməyib</strong>) və <strong>Aktiv</strong> /{" "}
          <strong>Qeyri-aktiv</strong> vəziyyəti. Sağda — <HelpKey>Redaktə et</HelpKey> və{" "}
          <HelpKey>Sil</HelpKey> düymələri.
        </p>
        <p>
          Aşağıda məhsul haqqında dörd fakt var. Telefonda siyahı kimi, kompüterdə bir sırada dörd
          kart kimi görünür.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Qiymət">
            Bir qiymət («150 AZN»), qiymət miqdardan asılıdırsa aralıq («15–25 AZN») və ya
            «razılaşma ilə». 0 qiymət «Pulsuz» kimi göstərilir.
          </HelpDef>
          <HelpDef term="Necə ödənilir">
            Bir dəfə, hər ay və ya hər il — sətrin təklifin hansı blokunda duracağı bundan
            asılıdır.
          </HelpDef>
          <HelpDef term="Təklifdə">
            «Yekuna daxil» — sətir təklifin yekununda sayılır; «Seçim, yekundan kənar» — müştəri
            onu görür, amma yekuna daxil deyil.
          </HelpDef>
          <HelpDef term="Qiymət nəyə görə hesablanır">
            Vahid: kamera, filial, istifadəçi, saat, ədəd və ya öz sözünüz. Tire — vahid
            yazılmayıb.
          </HelpDef>
        </dl>
        <p>
          Faktların altında iki kart var. <strong>Qiymət</strong> kartı qiyməti bir sətirlə, miqdara
          görə qiymətdə isə şkala ilə göstərir: «1–5 × kamera — 25 AZN», «6–20 — 20 AZN», «21 və
          daha çox — 15 AZN». Onun aşağısında status və doldurulubsa artikul (SKU) var.{" "}
          <strong>Müştəri sətrin altında nə görəcək</strong> kartı təsviri, xüsusiyyətləri (hər
          biri yaşıl işarə ilə) və teqləri göstərir.
        </p>
        <p>
          Təşkilatda satınalma qoşuludursa və sizə maya dəyərini görməyə icazə verilibsə, aşağıda{" "}
          <strong>Satınalma</strong> kartı var: alış qiyməti, əsas təchizatçı və çatdırılma
          müddəti (günlə). Bu məhsulla yeni sövdələşmə sətri həmin qiyməti plan maya dəyəri kimi
          götürür.
        </p>
        <HelpCallout kind="tip">
          <p>
            <strong>Seçilməyib</strong> qeydli məhsulda faktların altında{" "}
            <HelpKey>Necə ödənildiyini seç</HelpKey> düyməsi olan zolaq durur. Belə məhsul bu sual
            yaranmazdan əvvəl yaradılıb. Heç nə pozulmayıb: necə ödənildiyini seçənə qədər
            təklifdə birdəfəlik sətir kimi gedir.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Addım-addım: məhsulu redaktə et">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Redaktə et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Kartların yerində forma açılır — yeni məhsuldakı ilə eyni. Solda sahələr, sağda{" "}
            <strong>Təklifdə belə görünür</strong> kartı.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Adı</strong> düzəldin, <strong>müştərinin necə ödədiyini</strong> seçin
            (<HelpKey>Bir dəfə</HelpKey>, <HelpKey>Hər ay</HelpKey>, <HelpKey>Hər il</HelpKey>) və{" "}
            <strong>qiymətin nəyə görə hesablandığını</strong> — hazır söz və ya öz sözünüz.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sağdakı kart sətrin təklifin hansı blokunda duracağını dərhal göstərir: «Bir dəfə»,
            «Hər ay», «Hər il» və ya «Müştərinin istəyi ilə».
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Qiyməti ƏDV-siz yazın: <HelpKey>Bir qiymət</HelpKey>,{" "}
            <HelpKey>Miqdardan asılıdır</HelpKey> və ya <HelpKey>Razılaşma ilə</HelpKey>. Valyuta
            da orada seçilir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Razılaşma ilə» seçiləndə qiymət sahəsi yox olur: qiymət çap olunmur, təklifdə isə
            sətir seçim kimi durur və yekuna daxil olmur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Lazım olsa, <HelpKey>Təklifdə əlavə seçim kimi — yekuna daxil deyil</HelpKey>{" "}
            işarəsini qoyun, <strong>Müştəri sətrin altında nə görəcək</strong> sahəsini düzəldin
            və <HelpKey>Əlavə: artikul, xüsusiyyətlər, teqlər</HelpKey> blokunu açın — orada
            artikul, vergüllə yazılan xüsusiyyətlər və teqlər, «Satılır» işarəsi var.
          </p>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Formanın aşağısındakı <HelpKey>Dəyişiklikləri saxla</HelpKey> düyməsini basın. Fikrinizi
            dəyişdinizsə — <HelpKey>Ləğv et</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Forma bağlanır və səhifə yeni dəyərləri göstərir. Yadda saxlamaq mümkün deyilsə,
            düymənin yanında səbəbi yazılır — məsələn, «Adı yazın.» və ya «Birinci pillə 1-dən
            başlayır.»
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: miqdardan asılı qiymət">
        <HelpStep n={1}>
          <p>
            Formada <HelpKey>Miqdardan asılıdır</HelpKey> seçin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Pillələr görünür: «1-dən — qiymət». Birinci pillə həmişə 1-dən başlayır, onun miqdarını
            dəyişmək olmur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Pillə əlavə et</HelpKey> basın və növbəti qiymətin hansı miqdardan
            işlədiyini yazın: «6-dan», «21-dən»… Ən çoxu səkkiz pillə olur. Artıq pilləni{" "}
            <HelpKey>Sil</HelpKey> götürür.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sağda kartın altında <strong>Miqdara görə qiymət</strong> şkalası görünür. Kartdakı
            miqdarı − və + düymələri ilə dəyişin — onun hansı qiymətlə gedəcəyi görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Qaydanı yadda saxlayın: bütün miqdar çatdığı pillənin qiyməti ilə gedir. «1-dən — 25»
            və «6-dan — 20» pillələri olanda səkkiz vahid 8 × 20 = 160 edir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Təklifdə menecer yalnız miqdarı yazır — qiymət özü qoyulur, sətrin altında isə daha
            neçə vahidin qiyməti aşağı salacağı yazılır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: məhsulu sil">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Sil</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Məhsulun adı yazılmış təsdiq pəncərəsi açılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Pəncərədə silməni təsdiqləyin (və ya imtina etmək üçün <HelpKey>Ləğv et</HelpKey>{" "}
            basın).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Silindikdən sonra <HelpKey>Məhsullar və Xidmətlər</HelpKey> siyahısına qayıdırsınız.
            Məhsulun hələ anbar qalığı varsa, o silinmir — bu mesaj çıxır: «Hələ anbar qalığı olan
            məhsulu silmək olmaz. Əvvəlcə onun ehtiyatını silin və ya başqasına təyin edin.»
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Kataloqdakı qiymətlər ƏDV-sizdir. ƏDV lazımdırsa, o, təklifin özündə «Üstünə ƏDV 18%
          əlavə et» işarəsi ilə əlavə olunur — hər blok üzrə ayrıca hesablanır.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Anbar qalığı olan məhsulu silmək olmaz. Onu satışdan çıxarmaq üçün{" "}
          <HelpKey>Redaktə et</HelpKey> basın, <HelpKey>Əlavə: artikul, xüsusiyyətlər, teqlər</HelpKey>{" "}
          blokunu açın və «Satılır» işarəsini götürün: qeyd və qalıqlar qalır, məhsul qeyri-aktiv
          olur.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Məhsul səhifəsini təklif, sövdələşmə, müqavilə və ya hesab yığan hər kəs görür. Məhsulu
          dəyişmək və silmək susmaya görə administratorun işidir; bunu «Parametrlər → Rollar və
          İcazələr» bölməsində genişləndirmək olar. Yalnız öz təşkilatınızın məhsullarını
          görürsünüz.
        </p>
      </HelpCallout>
    </div>
  )
}
