"use client"

/**
 * Məhsullar və Xidmətlər — kömək məqaləsi (Azərbaycan dili).
 *
 * /products kataloqunu əhatə edir: nə satırsınız və müştəri bunun üçün
 * necə ödəyir (bir dəfə / hər ay / hər il), qiymət nəyə görə hesablanır,
 * qiymət — bir rəqəm, miqdara görə və ya razılaşma ilə; necə ödənildiyinə
 * görə filtrli siyahı, Excel-dən idxal və anbar qalığı olan məhsulun
 * silinməməsi.
 */
import {
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ProductsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpSection title="Bu nə üçün vacibdir">
        <p>
          <strong>Məhsullar və Xidmətlər</strong> — nə satdığınızın və müştərinin bunun üçün necə
          ödədiyinin siyahısıdır. Kommersiya təklifinin sətirləri buradan götürülür: məhsulu
          seçirsiniz, o da qiyməti və vahidi ilə birlikdə təklifin lazımi blokuna özü düşür.
        </p>
        <p>
          Bölmə menyunun <strong>Satış</strong> qrupunda, kommersiya təkliflərinin yanındadır.
          Təşkilatınızda «Satış» modulu yoxdursa, bölmə <strong>Əsas</strong> qrupunda qalır.
        </p>
      </HelpSection>

      <HelpSection title="Məhsulda nə yazılır">
        <p>
          Hər məhsul üç əsas suala cavab verir: necə ödənilir, qiymət nəyə görə hesablanır və nə
          qədərdir. Qalanı istəyə görədir.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Ad">Mütləqdir — məhsulun və ya xidmətin adı.</HelpDef>
          <HelpDef term="Müştəri necə ödəyir">
            <strong>Bir dəfə</strong> (quraşdırma, sazlama, mal), <strong>Hər ay</strong> (abunə,
            xidmət) və ya <strong>Hər il</strong> (lisenziya, illik dəstək). Sətrin təklifin hansı
            blokunda duracağı bundan asılıdır.
          </HelpDef>
          <HelpDef term="Qiymət nəyə görə hesablanır">
            Bir söz: kamera, filial, istifadəçi, saat, ədəd — və ya öz sözünüz. Təklifdə miqdar bu
            vahidlə soruşulur.
          </HelpDef>
          <HelpDef term="Qiymət">
            ƏDV-siz. Üç üsul: <strong>Bir qiymət</strong>, <strong>Miqdardan asılıdır</strong> və
            ya <strong>Razılaşma ilə</strong>.
          </HelpDef>
          <HelpDef term="Təklifdə">
            Sətir təklifin yekununa daxildir və ya müştəriyə yekundan kənar əlavə seçim kimi
            göstərilir.
          </HelpDef>
          <HelpDef term="Sətrin altında">
            Təsvir — müştərinin təklifdə və PDF-də sətrin altında gördüyü mətn.
          </HelpDef>
          <HelpDef term="Əlavə">
            Artikul (SKU), vergüllə yazılan xüsusiyyətlər və teqlər, «Satılır» işarəsi.
          </HelpDef>
        </dl>
        <HelpCallout kind="tip">
          <p>
            <strong>Miqdara görə</strong> qiymət — pillələrin siyahısıdır: «1-dən», «6-dan»,
            «21-dən»… Bütün miqdar çatdığı pillənin qiyməti ilə gedir: «1-dən — 25» və «6-dan —
            20» pillələri olanda səkkiz vahid 8 × 20 edir, beşi 25-dən, üçü 20-dən deyil. Bu
            məbləği müştəri ağlında yoxlaya bilir.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Məhsul əlavə et və ya dəyiş">
        <HelpStep n={1}>
          <p>
            <HelpKey>Yeni məhsul</HelpKey> düyməsini basın — pəncərə yox, səhifə açılır. Adı
            yazın. <HelpKey>AI ilə doldur</HelpKey> düyməsi ada görə təsviri, müştərinin necə
            ödədiyini, vahidi, xüsusiyyətləri və teqləri təklif edir. Yalnız boş sahələri
            doldurur, qiymətə və artikula heç vaxt toxunmur. Düymə təşkilatınızda Da Vinci AI
            qoşulu olanda işləyir.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Müştəri necə ödəyir</strong> blokunda <HelpKey>Bir dəfə</HelpKey>,{" "}
            <HelpKey>Hər ay</HelpKey> və ya <HelpKey>Hər il</HelpKey> seçin. Yeni məhsulda bu
            mütləqdir.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Qiymət nəyə görə hesablanır</strong> blokunda hazır sözü basın (kamera, filial,
            istifadəçi, saat, ədəd) və ya öz sözünüzü yazın — bir söz.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Qiyməti ƏDV-siz yazın. <HelpKey>Bir qiymət</HelpKey> — ədəd və valyuta.{" "}
            <HelpKey>Miqdardan asılıdır</HelpKey> — pillələr: hansı miqdardan və vahidi neçəyə;{" "}
            <HelpKey>Pillə əlavə et</HelpKey> növbəti pilləni əlavə edir, ən çoxu səkkiz pillə
            olur, birincisi həmişə 1-dən başlayır. <HelpKey>Razılaşma ilə</HelpKey> — qiymət
            yoxdur: təklifdə sətir «razılaşma ilə» seçimi kimi durur və yekuna daxil olmur.
          </p>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Məhsul əlavə seçimdirsə,{" "}
            <HelpKey>Təklifdə əlavə seçim kimi — yekuna daxil deyil</HelpKey> işarəsini qoyun.{" "}
            <strong>Müştəri sətrin altında nə görəcək</strong> sahəsinə qısa təsvir yazın.
            Bükülmüş <HelpKey>Əlavə: artikul, xüsusiyyətlər, teqlər</HelpKey> blokunda artikul,
            xüsusiyyətlər, teqlər və «Satılır» işarəsi var.
          </p>
        </HelpStep>
        <HelpStep n={6}>
          <p>
            Sağda <strong>Təklifdə belə görünür</strong> kartı həmişə göz önündədir: sətir hansı
            blokda duracaq və neçəyə başa gələcək. Miqdarı − və + düymələri ilə dəyişin — məbləğ
            və qiymət pilləsi dərhal yenilənir. <HelpKey>Məhsul yarat</HelpKey> düyməsi ilə yadda
            saxlayın.
          </p>
        </HelpStep>
        <HelpStep n={7}>
          <p>
            Məhsulu sonra dəyişmək üçün sətirdəki qələmi basın (və ya məhsulu açıb{" "}
            <HelpKey>Redaktə et</HelpKey> basın) — eyni forma açılır. Sonda{" "}
            <HelpKey>Dəyişiklikləri saxla</HelpKey> basın.
          </p>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            Valyuta siyahıdan seçilir (AZN, USD, EUR, GBP, RUB, PLN və başqaları) və hər məhsulda
            öz valyutası qalır. Valyutalar arasında avtomatik çevirmə yoxdur, ona görə hesabı
            həqiqətən kəsdiyiniz valyutanı seçin.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Kataloq siyahısı">
        <p>
          Səhifənin yuxarısında dörd rəqəm var: <strong>Cəmi məhsul</strong>,{" "}
          <strong>Aktiv</strong>, <strong>Abunələr</strong> (hər ay və ya hər il ödənilənlər) və{" "}
          <strong>Ödəniş növü seçilməyib</strong>.
        </p>
        <HelpStep n={1}>
          <p>
            Rəqəmlərin altında müştərinin necə ödədiyinə görə filtr var: <HelpKey>Hamısı</HelpKey>,{" "}
            <HelpKey>Hər ay</HelpKey>, <HelpKey>Hər il</HelpKey>, <HelpKey>Bir dəfə</HelpKey>,{" "}
            <HelpKey>Seçilməyib</HelpKey>. Filtr düyməsi yalnız belə məhsullar olanda görünür və
            onların sayını göstərir.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Cədvəldə <strong>Məhsul</strong> (ad və təsvir), <strong>Necə ödənilir</strong>,{" "}
            <strong>Qiymət</strong>, <strong>Təklifdə</strong> və <strong>Status</strong> var.
            Qiymət müştərinin eşidəcəyi kimi yazılır: «150 AZN / filial», miqdardan asılı olanda
            «15–25 AZN / kamera ayda» və ya «razılaşma ilə». Qiyməti 0 olan məhsul «Pulsuz» kimi
            göstərilir.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Təklifdə</strong> sütununda «Yekuna daxil» və ya «Seçim, yekundan kənar»
            yazılır. Sətrin sonunda qələm redaktəni açır, zibil qutusu məhsulu silir. Sətrə
            basanda məhsulun səhifəsi açılır. Cədvəldə ada görə axtarış var.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Telefonda cədvəl kartlara çevrilir: ad, necə ödənildiyi və qiymət.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            Əvvəl yaradılmış məhsullar <strong>Seçilməyib</strong> qeydi ilə göstərilir. Heç nə
            pozulmayıb: təklifdə birdəfəlik sətir kimi gedirlər. Belə məhsulu açıb necə
            ödənildiyini seçin.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Excel-dən idxal">
        <HelpStep n={1}>
          <p>
            <HelpKey>Excel-dən idxal</HelpKey>, sonra <HelpKey>Fayl seç</HelpKey> basın: 5 MB və
            5000 sətrə qədər .xlsx və ya .csv faylı, birinci sətirdə sütun adları olsun.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Hər sütunun hansı sahəyə getdiyini yoxlayın: ad, kod (artikul), qiymət, valyuta,
            kateqoriya, qeyd, həmçinin <strong>Vahid (qiymət nəyə görədir)</strong> və{" "}
            <strong>Necə ödənilir (bir dəfə / ay / il)</strong>. Necə ödənildiyi sözlərdən
            anlaşılır: «aylıq», «ay», «illik», «il», «birdəfəlik», «monthly», «yearly», «once»,
            «ежемесячно», «разово».
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Yoxla</HelpKey> basın — neçə məhsulun əlavə olunacağı və hansı sətirlərin
            buraxılacağı görünür — sonra <HelpKey>İdxal et</HelpKey>. Kodu və ya adı kataloqda
            artıq olan məhsulla eyni olan məhsul ikinci dəfə əlavə olunmur.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            «Necə ödənilir» xanası boşdursa və ya oradakı söz anlaşılmırsa, məhsul{" "}
            <strong>Seçilməyib</strong> qeydi ilə əlavə olunur — necə ödənildiyini sonra onun
            səhifəsində seçin.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Məhsul səhifəsi">
        <p>
          Sətrə basanda bir məhsulun səhifəsi açılır: adı, qeydləri (necə ödənilir, aktivdirmi),{" "}
          <HelpKey>Redaktə et</HelpKey> və <HelpKey>Sil</HelpKey> düymələri, dörd fakt — qiymət,
          necə ödənilir, təklifdə, qiymət nəyə görə hesablanır — qiymət kartı (qiymət miqdardan
          asılıdırsa, şkala ilə) və təsvir, xüsusiyyətlər və teqlər olan kart. Onun öz kömək
          məqaləsi var — məhsulun adının yanındakı kömək düyməsi.
        </p>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          Kataloqu ondan təklif, sövdələşmə, müqavilə və ya hesab yığan hər kəs görür. Onu
          dəyişmək — məhsul əlavə etmək, redaktə etmək və silmək — susmaya görə administratorun
          işidir; təşkilat bunu «Parametrlər → Rollar və İcazələr» bölməsində genişləndirə bilər.
          Yalnız öz təşkilatınızın məhsullarını görürsünüz.
        </p>
        <p className="mt-2">
          Məhsulun hələ anbar qalığı varsa, silmə bloklanır: məhsul yerində qalır və ekranda bu
          mesaj çıxır:{" "}
          <em>
            «Hələ anbar qalığı olan məhsulu silmək olmaz. Əvvəlcə onun ehtiyatını silin və ya
            başqasına təyin edin.»
          </em>
        </p>
      </HelpCallout>
    </div>
  )
}
