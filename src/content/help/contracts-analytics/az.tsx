"use client"

/**
 * Contract Analytics — help article (Azerbaijani).
 *
 * Köhnə birgə "contracts" məqaləsindən ayrılıb: yalnız
 * Müqavilələr → Analitika səhifəsini (/contracts/analytics) əhatə edir —
 * server hesablamaları, KPI kartları, tarix filtri, XLSX ixracı,
 * bitmə kohortları, növə görə bölgü, təsdiq hunisi və sapma riski.
 * Müqavilə reyestri / mərhələlər bura DAXİL DEYİL.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ContractsanalyticsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Müqavilə üzrə məsul, satış əməliyyatları və ya rəhbər rolundasınız"
        goal="Bütün müqavilələrin vəziyyətini bir baxışda görmək — neçəsi qüvvədədir, hansı məbləğə, imzaya qədər nə qədər vaxt keçir, nə uzadılır və hansı kənarlaşmalar açıqdır"
      >
        Səhifəyə <HelpKey>Müqavilələr</HelpKey> → <HelpKey>Analitika</HelpKey> yolu ilə çatırsınız.
        Bütün rəqəmlər <strong>serverdə</strong> hesablanır və yalnız sizin təşkilatınızın
        müqavilələrini əhatə edir — bu, sadəcə oxu üçün analitika lövhəsidir, burada müqavilə
        yaratmırsınız və ya redaktə etmirsiniz. Səhifə açılanda məlumat avtomatik yüklənir.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Başlıqda <HelpKey>Müqavilə Analitikası</HelpKey> adı (yanında diaqram ikonası), altında
          «Bütün müqavilələr üzrə: imzaya qədər nə qədər vaxt keçir, neçəsi uzadılır, nə vaxt bitirlər, razılaşdırma
          harada ləngiyir və standart bəndlərdən kənarlaşmalar» izahı var. Bunun altında bir tarix-filtri zolağı durur: <strong>Başlanğıc</strong>{" "}
          və <strong>Bitiş</strong> tarix sahələri, <HelpKey>Tətbiq et</HelpKey>, <HelpKey>Sıfırla</HelpKey>{" "}
          və <HelpKey>XLSX İxrac</HelpKey> düymələri, sağ tərəfdə isə son hesablanma vaxtı
          («Yaradılıb: …») göstərilir.
        </p>
        <p>
          Aşağıda altı KPI kartı bir sırada gəlir, sonra dörd diaqram kartı (iki-iki düzülür):{" "}
          <strong>Rüblər üzrə bitən müqavilələr</strong>, <strong>Müqavilə növünə görə</strong>,{" "}
          <strong>Statuslar üzrə müqavilələr</strong> və <strong>Standart bəndlərdən kənarlaşmalar</strong>. Məlumat yüklənərkən mərkəzdə
          fırlanan göstərici görünür; yüklənmə alınmasa qırmızı xəta zolağı çıxır.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Qüvvədə olan müqavilələr">Hazırda qüvvədə olan müqavilələrin sayı.</HelpDef>
          <HelpDef term="Ümumi məbləğ">Qüvvədə olan müqavilələrin məbləği — hər valyuta üzrə ayrıca: məzənnə yoxdur, valyutalar toplanmır.</HelpDef>
          <HelpDef term="Aylıq gəlir">Müqavilə məbləği onun aylarına bölünür — bu da hər valyuta üzrə ayrıca.</HelpDef>
          <HelpDef term="İmzaya qədər orta müddət">Müqavilənin yaradılışından imzasına qədər keçən orta gün sayı («Yaradılış → imza»); məlumat yoxdursa «—».</HelpDef>
          <HelpDef term="Uzadılma faizi">Uzadılmış müqavilələrin faizi; kartın altında uzadılmış/cəmi nisbəti (məs. 4/5), məlumat yoxdursa «Son status məlumatı yoxdur».</HelpDef>
          <HelpDef term="Standartdan kənarlaşmalar">Açıq kənarlaşmaların sayı; kartın altında «N 30 gündə bitir» göstəricisi (bu, müqavilələr haqqındadır).</HelpDef>
          <HelpDef term="Rüblər üzrə bitən müqavilələr">Növbəti 12 ayın hər rübündə neçə müqavilənin bitdiyi — sütunlu diaqram.</HelpDef>
          <HelpDef term="Müqavilə növünə görə">Qüvvədə olan müqavilələrin növə görə bölgüsü — üfüqi sütunlu mini-diaqram + altında cədvəl (Növ / Say / Dəyər).</HelpDef>
          <HelpDef term="Statuslar üzrə müqavilələr">Hər statusda neçə müqavilə olduğunu göstərən rəngli zolaqlar (Qaralama, Razılaşdırılır, Razılaşdırılıb, Qüvvədədir, Uzadılır, Uzadılıb, Bitib, Xitam verilib, Rədd edilib, Ləğv edilib).</HelpDef>
          <HelpDef term="Standart bəndlərdən kənarlaşmalar (kart)">Açıq kənarlaşmaların ağırlıq üzrə bölgüsü: Kritik, Xəbərdarlıq, Məlumat.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: lövhəni oxu və tarix aralığı ilə filtrlə">
        <HelpStep n={1}>
          <p>
            Səhifəni açın. Heç nə basmaq lazım deyil — məlumat avtomatik yüklənir və bütün təşkilatınız
            üzrə hesablanır.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Əvvəlcə mərkəzdə qısa müddət fırlanan yükləmə göstəricisi, sonra altı KPI kartı (Qüvvədə olan
            müqavilələr, Ümumi məbləğ, Aylıq gəlir, İmzaya qədər orta müddət, Uzadılma faizi, Standartdan kənarlaşmalar)
            və dörd diaqram kartı görünür. Müqavilələr bir neçə valyutadadırsa, kartların altında «Hər valyuta ayrıca
            sayılır: məzənnə yoxdur.» yazılır. Sağ yuxarıda «Yaradılıb: &lt;vaxt&gt;» yazısı çıxır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Metrikləri vaxt aralığına salmaq üçün <strong>Başlanğıc</strong> və/və ya{" "}
            <strong>Bitiş</strong> tarixini seçin, sonra <HelpKey>Tətbiq et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            <HelpKey>Tətbiq et</HelpKey> düyməsi qısa müddət fırlanan göstəriciyə keçir, sonra KPI
            kartları və diaqramlar seçilmiş aralığa görə yeni rəqəmlərlə yenilənir. «Yaradılıb»
            vaxtı da təzələnir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Filtri ləğv etmək üçün <HelpKey>Sıfırla</HelpKey> düyməsini (yanında dairəvi ox ikonası)
            basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər iki tarix sahəsi boşalır və lövhə yenidən bütün vaxt üzrə tam məlumata qayıdır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: diaqramları oxu">
        <HelpStep n={1}>
          <p>
            <strong>Rüblər üzrə bitən müqavilələr (növbəti 12 ay)</strong> kartına baxın — bu, gələcək rüblərdə
            neçə müqavilənin bitəcəyini göstərir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər sütun bir dövrü (rübü) təmsil edir; sütunun üstünə gəldikdə «Müqavilələr» izahı çıxır — onların sayı və hər valyuta üzrə məbləğ.
            Növbəti 12 ayda bitən müqavilə yoxdursa, kartın içində «Növbəti 12 ayda bitən müqavilə
            yoxdur.» mətni görünür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Müqavilə növünə görə (qüvvədə olan)</strong> kartına baxın — qüvvədə olan müqavilələrin növə görə
            bölgüsü.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Üfüqi sütunlu mini-diaqram, altında isə <strong>Növ</strong> / <strong>Say</strong> /{" "}
            <strong>Dəyər</strong> sütunlu cədvəl. Hər sətrin əvvəlində növün rənginə uyğun kiçik
            nöqtə durur. Belə müqavilə yoxdursa «Qüvvədə olan müqavilə yoxdur.» mətni göstərilir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Statuslar üzrə müqavilələr</strong> kartına baxın — müqavilələrin statuslar üzrə paylanması.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər status üçün rəngli nişan (Qaralama, Razılaşdırılır, Razılaşdırılıb, Qüvvədədir, Uzadılır,
            Uzadılıb, Bitib və s.), yanında ümumiyə nisbətini göstərən zolaq və sağda dəqiq say.
            Heç bir statusda müqavilə yoxdursa «Heç bir statusda müqavilə yoxdur.» mətni çıxır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            <strong>Standart bəndlərdən kənarlaşmalar</strong> kartına baxın — açıq kənarlaşmaların ağırlığı.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Üç sıra: <strong>Kritik</strong> (qırmızı), <strong>Xəbərdarlıq</strong> (narıncı) və{" "}
            <strong>Məlumat</strong> (mavi), hər birinin yanında nisbət zolağı və say; altında «Cəmi N
            açıq kənarlaşma» yazısı. Açıq kənarlaşma yoxdursa, yaşıl işarə ikonası ilə «Açıq kənarlaşma
            yoxdur.» göstərilir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: analitikanı XLSX kimi ixrac et">
        <HelpStep n={1}>
          <p>
            İstəsəniz əvvəlcə <strong>Başlanğıc</strong>/<strong>Bitiş</strong> tarixini təyin edin —
            ixrac filtrdəki həmin aralığı götürür.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Seçdiyiniz tarixlər sahələrdə qalır; ixrac düyməsi bu aralığı avtomatik öz ünvanına əlavə
            edir (filtr boşdursa bütün məlumat ixrac olunur).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>XLSX İxrac</HelpKey> düyməsini (yanında yükləmə ikonası) basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Brauzer Excel (.xlsx) faylının yüklənməsini başladır — diaqramlar yox, hesablanmış
            analitika rəqəmləri faylda olur. Vərəq adları, başlıqlar, müqavilə növləri və statuslar interfeysinizin
            dilindədir, məbləğlər hər valyuta üzrə ayrıcadır. Fayl cari tarix filtrini əks etdirir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          «—» işarəsi və ya «Son status məlumatı yoxdur» yazısı xəta deyil — sadəcə o metriki
          hesablamaq üçün kifayət qədər müqavilə tarixçəsi yoxdur (məsələn, hələ heç bir müqavilə
          uzadılmayıb və ya bitməyib). Müqavilələr həyat dövrünü keçdikcə bu rəqəmlər özü
          dolacaq.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Tarix filtri yalnız <strong>vaxta bağlı</strong> metriklərə təsir edir. Boş bir aralıq
          gözlədiyiniz rəqəmləri sıfıra endirə bilər — diaqram «boşdur» görünürsə, əvvəlcə{" "}
          <HelpKey>Sıfırla</HelpKey> ilə tam görünüşə qayıdın və məlumatın həqiqətən yoxluğunu yoxlayın.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün rəqəmlər təşkilatınızla məhdudlaşır və serverdə hesablanır — başqa təşkilatın
          müqavilələrini görmürsünüz, brauzerdə heç bir aralarası toplama aparılmır. İxrac edilən XLSX
          də yalnız öz təşkilatınızın məlumatını ehtiva edir.
        </p>
      </HelpCallout>
    </div>
  )
}
