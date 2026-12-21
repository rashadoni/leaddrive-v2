"use client"

/**
 * Contract Intake Forms — help article (Azerbaijani).
 * Yalnız «Müqavilələr» menyusundakı «Müqavilə sorğu formaları» səhifəsini əhatə edir
 * (forma yaratma, suallar, müqavilə sahəsinə bağlama, standart razılaşdırma
 * mərhələləri, aktiv/qeyri-aktiv vəziyyət, deaktivasiya). Səhifədə yalnız
 * administrator redaktə düymələrini görür.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function IntakeFormsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Administrator və ya əməliyyat menecerisiniz"
        goal="İstifadəçilərin müqavilə sorğusu üçün dolduracağı formanı qurmaq — suallar, müqavilə sahələrinə bağlama və standart razılaşdırma mərhələləri ilə"
      >
        Səhifəyə «Müqavilələr» bölməsinin menyusundan (bölmənin tam görünüşündə) çatırsınız:{" "}
        <HelpKey>Sorğu formaları</HelpKey>. Sadə görünüşdə bu bənd menyuda gizlidir; səhifə ünvanı ilə
        yenə açılır. Bütün formalar yalnız sizin təşkilatınız üçündür. Forma yaratmaq, redaktə etmək və
        deaktiv etmək düymələri yalnız <strong>administratorda</strong>
        görünür — qalanlar siyahını oxuya bilir, lakin dəyişiklik düymələri olmur.
      </HelpScenario>

      <HelpSection title="Səhifədə nə var">
        <p>
          Yuxarıda <HelpKey>Müqavilələr</HelpKey> səhifəsinə qaytaran ox, sonra forma ikonu ilə{" "}
          <HelpKey>Müqavilə sorğu formaları</HelpKey> başlığı və altında «İstifadəçilərin müqavilə sorğusu
          göndərmək üçün doldurduğu formaları qurun. Hər sorğu avtomatik qaralama yaradır.» izahı var.
          Administratorsunuzsa, sağ yuxarıda <HelpKey>Yeni forma</HelpKey> düyməsi durur. Bunun
          altında mövcud formalar iki sütunlu kartlar şəklində sıralanır — heç forma yoxdursa, bunun
          yerinə boş vəziyyət kartı göstərilir. Yükləmə və ya saxlama xətası olarsa, yuxarıda qırmızı
          xəbərdarlıq zolağı çıxır.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Forma (sorğu forması)">İstifadəçilərin müqavilə sorğusu göndərmək üçün dolduracağı sual dəsti. Hər göndərilən sorğu müqavilə qaralaması yaradır.</HelpDef>
          <HelpDef term="Sual">Formadakı bir doldurma sahəsi — mətni (etiketi), növü, məcburi olub-olmaması var.</HelpDef>
          <HelpDef term="Müqavilə sahəsinə bağlama">Sualın cavabını birbaşa müqavilənin bir sahəsinə (Müqavilənin adı, Məbləğ, Valyuta, Qeydlər, Müqavilə növü) köçürmək üçün təyinat.</HelpDef>
          <HelpDef term="Standart müqavilə növü">Bu formadan yaranan müqaviləyə əvvəlcədən qoyulan növ (Xidmət müqaviləsi, NDA, Alğı-satqı, Mal göndərmə, İcarə və başqaları).</HelpDef>
          <HelpDef term="Standart razılaşdırma mərhələləri">Göndərilmiş müqavilənin avtomatik keçəcəyi razılaşdırma addımlarının siyahısı — hər mərhələnin adı, razılaşdıran rolu və saatla cavab müddəti olur.</HelpDef>
          <HelpDef term="Sorğu">Doldurulub göndərilmiş forma; kartda bu formaya gələn sorğuların sayı göstərilir.</HelpDef>
          <HelpDef term="Qeyri-aktiv">Deaktiv edilmiş forma — yeni sorğu qəbul etmir, lakin mövcud sorğular saxlanılır.</HelpDef>
        </dl>
        <p>
          Hər forma kartında ad, yanında varsa <strong>Qeyri-aktiv</strong> nişanı və müqavilə növü
          nişanı, varsa təsvir (bir sətir), bir sətirdə isə <strong>«N sual · M sorğu»</strong>{" "}
          xülasəsi olur. Administratorsunuzsa, sağda qələm ikonalı redaktə düyməsi və — yalnız forma aktivdirsə —
          qırmızı zibil qutusu ikonalı deaktivasiya düyməsi görünür. Qeyri-aktiv kart bir az soluq
          (yarı-şəffaf) göstərilir.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: yeni forma yarat">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Yeni forma</HelpKey> düyməsini basın. (Heç forma yoxdursa, boş
            vəziyyətdəki <HelpKey>İlk formanı yaradın</HelpKey> düyməsi də eyni pəncərəni açır.)
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Yeni forma» başlıqlı geniş pəncərə açılır. Yuxarıda əsas məlumat sahələri:{" "}
            <strong>Forma adı *</strong>, <strong>Təsvir (istəyə bağlı)</strong>,{" "}
            <strong>Standart müqavilə növü</strong> açılan siyahısı və <strong>Aktiv</strong> açarı
            (standart olaraq yandırılmış). Altda suallar və «Standart razılaşdırma mərhələləri» bölmələri gəlir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Forma adı</strong> yazın — bu yeganə məcburi sahədir (məs. «Xidmət müqaviləsi
            sorğusu»). İstəsəniz qısa <strong>Təsvir</strong> əlavə edin və{" "}
            <strong>Standart müqavilə növü</strong> seçin (boş buraxsanız «İstənilən növ» qalır).
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yazdıqca mətn sahələrdə görünür. Ad boşdursa, aşağıdakı <HelpKey>Yadda saxla</HelpKey> düyməsi
            qeyri-aktiv (basılmaz) qalır. Müqavilə növü açılan siyahısında <em>İstənilən növ</em> və
            sözlə yazılmış müqavilə növləri (Xidmət müqaviləsi, NDA, Alğı-satqı, Mal göndərmə, İcarə və başqaları) var.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Suallar bölməsində <HelpKey>Sual əlavə et</HelpKey> düyməsini basın. Hər sual
            üçün <strong>Sual mətni *</strong> yazın, <strong>Növ</strong> seçin (Qısa mətn, Uzun mətn,
            Rəqəm, Tarix, Siyahıdan seçim), istəsəniz <strong>Müqavilə sahəsinə bağla</strong> təyin edin və lazım
            olduqda <strong>Məcburi</strong> açarını yandırın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər sual ayrıca kartda görünür — solda tutma ikonu, içində mətn sahəsi, iki açılan siyahı və
            <strong>Məcburi</strong> açarı, sağda isə sualı silən qırmızı zibil qutusu ikonu. Növü{" "}
            <em>Siyahıdan seçim</em> qoysanız, əlavə <strong>Seçimlər (vergüllə ayrılmış)</strong> sahəsi peyda
            olur. Heç sual yoxdursa «Hələ sual yoxdur.» yazısı durur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            İstəyə bağlı olaraq <strong>Standart razılaşdırma mərhələləri</strong> əlavə edin:{" "}
            <HelpKey>Mərhələ əlavə et</HelpKey> basın, hər sətirdə mərhələnin adını yazın, razılaşdıran rolu
            (Administrator, Menecer, Satış və ya Dəstək) seçin və saatla <strong>cavab müddətini</strong> daxil edin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Bölmənin başında «İstəyə bağlıdır. Göstərilsə, göndərilmiş müqavilə avtomatik olaraq bu
            mərhələlərdən keçir. Şərti qaydalar da tətbiq olunur.» ipucu durur. Hər mərhələ nömrələnmiş
            sətir kimi əlavə olunur (1., 2., …): ad sahəsi, rol açılan siyahısı, «Cavab müddəti, saat»
            sahəsi (yalnız rəqəm) və silmə ikonu.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Aşağıdakı <HelpKey>Yadda saxla</HelpKey> düyməsini basın. (Fikrinizi dəyişsəniz —{" "}
            <HelpKey>Ləğv et</HelpKey> ilə bağlayın.)
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Saxlanarkən düymədə fırlanan yükləmə ikonu görünür. Uğurlu olduqda pəncərə bağlanır və yeni
            forma siyahıda peyda olur (başlanğıcda «0 sual · 0 sorğu» və ya doldurduğunuz sual sayı
            ilə). Xəta olsa, pəncərə açıq qalır və yuxarıda qırmızı xəbərdarlıq zolağı çıxır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: formanı redaktə et">
        <HelpStep n={1}>
          <p>
            Dəyişmək istədiyiniz forma kartında qələm ikonalı düyməni basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Formanı redaktə et» başlıqlı, mövcud ad, təsvir, müqavilə növü, vəziyyət, suallar və
            mərhələlərlə əvvəlcədən doldurulmuş eyni pəncərə açılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Lazımi sahələri dəyişin — sual əlavə edin və ya silin, sıralama ikonlu kartları yenidən
            düzün, sonra <HelpKey>Yadda saxla</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Dəyişikliklər saxlandıqdan sonra pəncərə bağlanır və kartdakı ad, nişanlar və{" "}
            «sual · sorğu» xülasəsi yenilənir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: formanı deaktiv et">
        <HelpStep n={1}>
          <p>
            Aktiv formanın kartında qırmızı zibil qutusu ikonalı düyməni basın. (Bu düymə yalnız forma
            aktiv olduqda görünür.)
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Forma deaktiv edilsin? Mövcud sorğular saxlanılır.» mətni ilə brauzer təsdiq
            pəncərəsi açılır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Təsdiqləyin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Forma <strong>Qeyri-aktiv</strong> nişanı alır, kart bir az solur və zibil qutusu düyməsi
            yox olur (deaktiv formanı kartdan deaktiv etmək olmaz). Sorğuların sayı dəyişməz qalır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Sualı müqavilə sahəsinə bağlamaq vacib məqamdır:{" "}
          <HelpKey>Müqavilə sahəsinə bağla</HelpKey> ilə cavab birbaşa müqavilənin sahəsinə (Müqavilənin adı,
          Məbləğ, Valyuta, Qeydlər, Müqavilə növü) köçür. Beləliklə forma göndəriləndə qaralama avtomatik dolur —
          əl ilə yenidən yazmağa ehtiyac qalmır. Bağlama lazım deyilsə, «Bağlama yoxdur» qalır və cavab
          sadəcə forma cavabı kimi saxlanır.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Kartdakı zibil qutusu düyməsi <strong>deaktivasiya</strong> edir, formanı tamamilə silmir —{" "}
          mövcud sorğular qorunur, sadəcə forma yeni sorğu qəbul etmir. <strong>Növ</strong>{" "}
          <em>Siyahıdan seçim</em> olan suallar üçün <strong>Seçimlər</strong> sahəsini doldurmağı unutmayın,
          əks halda istifadəçinin seçə biləcəyi variant olmaz.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Formaları yalnız <strong>administrator</strong> yarada, redaktə və
          deaktiv edə bilir — qalanlara bu düymələr ümumiyyətlə göstərilmir. Bütün formalar
          yalnız sizin təşkilatınıza aiddir; başqa təşkilatın formalarını görmürsünüz.
        </p>
      </HelpCallout>
    </div>
  )
}
