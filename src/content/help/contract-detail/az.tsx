"use client"

/**
 * Contract detail (record) page — help article (Azerbaijani).
 * Müqavilə kartının (bir müqavilənin) iş axınını əhatə edir:
 * başlıq + əməliyyat düymələri, statistika kartları, Detallar,
 * Razılaşma zənciri, Versiya tarixi + AI Redlayn, Elektron imza,
 * Kənarlaşmalar, Gəlirin tanınması, AI Analizi + Risk, Mərhələlər,
 * Sənədə bax / Düzəliş dialoqları. SİYAHI səhifəsi (contracts) bura
 * DAXİL DEYİL — o ayrı "contracts" məqaləsidir.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ContractDetailHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Satış, hüquq və ya maliyyə üzrə işçisiniz və konkret bir müqavilə ilə işləyirsiniz"
        goal="Bir müqavilə kartını açmaq, bütün bölmələri oxumaq və əsas əməliyyatları aparmaq: razılaşmaya göndərmək, imza üçün göndərmək, düzəliş etmək, mərhələ və risk izləmək"
      >
        Bu səhifəyə müqavilələr siyahısında bir sətrə klikləməklə (və ya birbaşa
        müqavilə linkindən) düşürsünüz. Yuxarı sol küncdə geriyə (<HelpKey>←</HelpKey>) düyməsi
        sizi siyahıya qaytarır. Bütün məlumat və əməliyyatlar yalnız sizin təşkilatınıza aiddir;
        bəzi panellər (Gəlirin tanınması, Hesab-faktura yaratma, Yenidən indeksləmə) yalnız
        <strong> admin / superadmin / menecer</strong> rollarına görünür.
      </HelpScenario>

      <HelpSection title="Kartın sadə görünüşü">
        <p>
          Sadə görünüşdə müqavilə kartı status zolağından (<strong>Qaralama → Razılaşdırılıb → İmzalanıb →
          Qüvvədədir</strong>), dörd rəqəmdən (<strong>Məbləğ</strong>, <strong>Müddət</strong>,{" "}
          <strong>İmzalar</strong>, <strong>Müştərinin borcu</strong>) və bir əsas düyməsi olan{" "}
          <strong>İndi nə etmək lazımdır</strong> blokundan ibarətdir. Aşağıda kliklə açılan dörd bölmə var:{" "}
          <strong>İmza</strong>, <strong>Sənədlər və pul</strong>, <strong>Mətn və versiyalar</strong>,{" "}
          <strong>Təfərrüat</strong>.
        </p>
        <HelpStep n={1}>
          <p>
            <strong>Bir kliklə razılaşdırma.</strong> Administrator qaralamada birbaşa{" "}
            <HelpKey>İmzaya göndər</HelpKey> basır: razılaşdırma onun adına yazılır və imzaya göndərmə pəncərəsi
            dərhal açılır. Menecer <HelpKey>Direktorun razılığını istə</HelpKey> basır.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Administrator bildiriş alır və kartda <HelpKey>Razılaşdır</HelpKey> və{" "}
            <HelpKey>Qeydlə geri qaytar</HelpKey> düymələrini görür. Qaytarılmış müqaviləni müəllif qaralamaya
            keçirir, düzəldir və yenidən göndərir.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip" label="Qalanı haradadır">
          Kənarlaşmalar, gəlirin tanınması, AI analizi, risk qiymətləndirməsi, mərhələlər və səviyyəli razılaşma
          zənciri sadə görünüşdə gizlidir. Tam görünüşü administrator müqavilələr siyahısındakı{" "}
          <HelpKey>Bölmənin görünüşü</HelpKey> düyməsi ilə yandırır. Aşağıda yazılanların hamısı tam görünüşə aiddir.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Səhifədə nə var">
        <p>
          Yuxarıda sənəd ikonası, müqavilənin başlığı, altında müqavilə nömrəsi və rəngli{" "}
          <strong>status nişanı</strong> (məs. <em>Qaralama</em>, <em>Təsdiqlənmə gözlənilir</em>,{" "}
          <em>Aktiv</em>) durur. Müqavilə qəbul edilmiş təklifdən avtomatik yaradılıbsa, nömrənin
          altında yaşıl «mənbəyə bax» çipi görünür. Sağ yuxarıda əməliyyat düymələri var: status
          uyğundursa <HelpKey>Razılaşmaya göndər</HelpKey>, redaktə üçün <HelpKey>Redaktoru aç</HelpKey>,{" "}
          <HelpKey>Sənədə bax</HelpKey> və üç nöqtəli (<HelpKey>⋯</HelpKey>) «Digər əməliyyatlar» menyusu.
        </p>
        <p>
          Başlığın altında dörd statistika kartı sıralanır: <strong>Aktiv günlər</strong>,{" "}
          <strong>Dəyər</strong>, <strong>Növ</strong> və <strong>Qalan günlər</strong>. Daha aşağıda
          bir-bir kartlar (panellər) gəlir: <strong>Detallar</strong>, varsa{" "}
          <strong>Razılaşma zənciri</strong>, <strong>Versiya Tarixi</strong>, iki+ versiya olduqda{" "}
          <strong>AI Redlayn</strong>, <strong>Elektron İmza</strong>, <strong>Kənarlaşmalar</strong>,
          (maliyyə istifadəçilərinə) <strong>Gəlirin tanınması</strong>, <strong>AI Analizi</strong>,{" "}
          <strong>Playbuk üzrə Risk Qiymətləndirməsi</strong>, (maliyyəyə){" "}
          <strong>AI Axtarış İndeksi</strong> və <strong>Mərhələlər</strong>.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Status nişanı">Müqavilənin mərhələsini göstərir (Qaralama, Təsdiqlənmə gözlənilir, Aktiv, Müddəti bitib və s.) — başlıqda və Detallar kartında təkrarlanır.</HelpDef>
          <HelpDef term="Razılaşma zənciri">Müqaviləni təsdiqdən keçirmək üçün mərhələlər — yalnız siz müqaviləni razılaşmaya göndərdikdən sonra peyda olur.</HelpDef>
          <HelpDef term="Versiya">Müqavilə mətninin saxlanmış bir anlıq surəti (nömrə, mənbə, tarix, məzmun heşi). Düzəliş və imza yeni versiya yaradır.</HelpDef>
          <HelpDef term="AI Redlayn">İki versiya arasında bənd səviyyəsində dəyişikliklərin AI ilə müqayisəsi (əlavə / silinmiş / dəyişdirilmiş).</HelpDef>
          <HelpDef term="Konvert (Elektron imza)">İmzalayanlara göndərilən imza paketi — hər imzalayanın öz statusu olur.</HelpDef>
          <HelpDef term="Kənarlaşma">Müqavilə bəndinin standartdan (playbukdan) sapması — kritik / xəbərdarlıq / məlumat səviyyəli bayraq.</HelpDef>
          <HelpDef term="İcra öhdəliyi (Gəlirin tanınması)">Müqavilə üzrə çatdırılacaq element və onun gəlirinin necə tanınması (müəyyən anda, bərabər, mərhələlərlə, istifadəyə görə).</HelpDef>
          <HelpDef term="Mərhələ">Müqavilənin son tarixli çatdırılma və ya ödəniş nöqtəsi — status və məsulu olan.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: müqaviləni razılaşmaya göndər">
        <HelpStep n={1}>
          <p>
            Müqavilə <strong>Qaralama</strong> statusundadırsa, sağ yuxarıda mavi{" "}
            <HelpKey>Razılaşmaya göndər</HelpKey> düyməsi görünür — onu basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Razılaşmaya göndər» başlıqlı pəncərə açılır. Yuxarıda «Razılaşma mərhələlərini əlavə
            edin. Hər mərhələ ardıcıl keçiriləcək» izahı, altında isə bir mərhələ bloku var. Mətndə
            hələ doldurulmamış <HelpKey>{"{{dəyişən}}"}</HelpKey> qalıbsa, düymə pəncərə yerinə qırmızı
            xəbərdarlıq göstərir və əvvəlcə həmin dəyişənləri doldurmağı tələb edir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Hər mərhələdə <strong>ad</strong> yazın (məs. «Menecer, Hüquqşünas, CFO»), istəsəniz{" "}
            <strong>SLA saat</strong> sahəsini doldurun, və <strong>rejim</strong> seçin:{" "}
            <HelpKey>Hamı təsdiqləməlidir</HelpKey>, <HelpKey>Biri kifayətdir</HelpKey> və ya{" "}
            <HelpKey>Kvorum</HelpKey>.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Kvorum» seçəndə yanında neçə təsdiqin kifayət etdiyini soruşan kiçik rəqəm sahəsi açılır
            (1-dən təsdiqləyənlərin sayına qədər). Mərhələ daxilində <HelpKey>Təsdiqdən əlavə et</HelpKey>{" "}
            ilə rol (məs. <em>admin / manager</em>) əlavə edə bilərsiniz.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Lazım olsa aşağıdakı <HelpKey>Mərhələ əlavə et</HelpKey> ilə daha çox mərhələ (5-ə qədər)
            əlavə edin, sonra alt sağda <HelpKey>Razılaşmaya göndər</HelpKey> düyməsi ilə təsdiqləyin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Düymə «Göndərilir…» yazısına keçir, pəncərə bağlanır və səhifədə yeni{" "}
            <strong>Razılaşma zənciri</strong> kartı peyda olur — hər mərhələ rejimi, SLA-sı və
            statusu (gözləyir / təsdiqlənib / rədd) ilə. Müqavilənin statusu da yenilənir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Siz təsdiqləyici rolundasınızsa və mərhələ növbədədirsə, həmin sətirdə yaşıl{" "}
            <HelpKey>Təsdiqlə</HelpKey> və qırmızı <HelpKey>Rədd et</HelpKey> düymələri görünür — uyğun
            olanını basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Qərardan sonra həmin sətrin statusu yenilənir; zəncir növbəti mərhələyə keçir. Növbəsi
            çatmamış mərhələdə düymələr görünmür — üzərinə gələndə «növbəsini gözləyir» izahı çıxır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: imza üçün göndər (elektron imza)">
        <HelpStep n={1}>
          <p>
            <strong>Elektron İmza</strong> kartında sağ yuxarıdakı <HelpKey>İmza üçün göndər</HelpKey>{" "}
            düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            İmzalayanların siyahısı ilə «İmza üçün göndər» pəncərəsi açılır. Müqavilədə qarşı tərəfin kontaktı
            göstərilibsə, onun adı, nömrəsi və e-poçtu artıq yazılıb — yoxlayın.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Hər imzalayan üçün <strong>ad</strong> və ikisindən ən azı birini yazın:{" "}
            <strong>mobil nömrə (WhatsApp)</strong> və ya <strong>e-poçt</strong>. Daha çox şəxs üçün{" "}
            <HelpKey>İmzalayan əlavə et</HelpKey> ilə sətir əlavə edin (10-a qədər). Öz mesajınızı istəsəniz əlavə edin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Nömrəsi olan imzalayan keçidi WhatsApp-da alır və imzanı həmin nömrəyə gələn altı rəqəmli kodla
            təsdiqləyir. Nömrəsi olmayan imzalayan e-poçtdakı keçidlə, kodsuz imzalayır. Nömrəni ölkə kodu ilə
            yazın: +994 50 …
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Alt sağdakı <HelpKey>İmza üçün göndər</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            <strong>İmza üçün göndərildi</strong> pəncərəsi açılır: hər imzalayana nəyin getdiyi görünür —
            «WhatsApp: göndərildi», «Məktub: göndərildi». <HelpKey>Linki kopyala</HelpKey> düyməsi keçidi özünüz
            çatdırmaq üçün ehtiyat yoldur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            İmzalayan imzalamayana qədər onun sətrində mesajın çatdırılıb-çatdırılmadığı və keçidi açıb-açmadığı
            görünür. <HelpKey>Xatırlat</HelpKey> keçidi yenidən göndərir (üç saatda bir dəfədən çox olmayaraq),{" "}
            <HelpKey>Nömrəni düzəlt</HelpKey> nömrəni və ya e-poçtu dəyişir və keçidi dərhal yeni ünvana göndərir.
          </p>
          <HelpCallout kind="tip" label="Vacibdir">
            Xatırlatmadan və ya nömrə düzəlişindən sonra əvvəlki keçid işləmir. Sistem özü də xatırladır: üç
            gündən sonra, üç dəfəyədək. WhatsApp «çatdırılmadı» yazırsa — nömrəni yoxlayın.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Hamı imzalayandan sonra konvertin altında <strong>İmza vərəqi</strong> görünür: kim, hansı üsulla,
            nə vaxt və hansı IP ünvanından imzalayıb, imza kodla təsdiqlənibmi və hansı nömrəyə, həmçinin
            imzalanmış mətnin izi (SHA-256). <HelpKey>İmzalanmış PDF</HelpKey> düyməsi imzalanmış mətni yükləyir,
            son səhifəsi imza vərəqidir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hər imzalayan öz nüsxəsini imza səhifəsində dərhal yükləyə bilər, hamı imzalayanda isə yekun PDF ona
            WhatsApp-da və e-poçtda gəlir. Hər imzalayanın yanında <strong>Sadə imza</strong> nişanı durur: kod
            sübutu gücləndirir, amma qanunla əl imzasına bərabər olan yalnız gücləndirilmiş elektron imzadır —
            ASAN İmza və ya SİMA.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Addım-addım: kağızda imzalanmış müqavilə">
        <HelpStep n={1}>
          <p>
            Müqaviləni kağızda, möhürlə imzalamısınız? <strong>Elektron İmza</strong> kartında{" "}
            <HelpKey>Kağızda imzalanıb</HelpKey> düyməsini basın. Düymə təsdiqlənmiş müqavilədə olur. Qaralamada —
            CRM-dən əvvəl imzalanmış müqavilədə — onu yalnız administrator görür: belə müqavilə təsdiqdən keçmir.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>İmzalanma tarixini</strong> göstərin və imzalanmış müqavilənin <strong>skanını</strong> yükləyin —
            PDF, JPG və ya PNG, 10 MB-a qədər. <HelpKey>İmzalanmış kimi qeyd et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Müqavilə «Aktiv» olacaq. Kartda «Kağızda imzalanıb · qeyd edən: …» sətri və{" "}
            <HelpKey>Skanı aç</HelpKey> düyməsi görünəcək. Uzatma xatırlatmaları bitmə tarixindən 90, 60, 30, 14 və 7
            gün əvvəl gələcək, ondan sonrakı gün isə müqavilə «Bitib» olacaq. Müqavilə elektron imzaya göndərilibsə,
            dəvət ləğv olunacaq və keçidlər işləməyəcək. Skanı müqavilənin fayllarından silmək olmaz.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Addım-addım: xitam ver, ləğv et, qaralamaya qaytar">
        <HelpStep n={1}>
          <p>
            Qüvvədə olan müqaviləyə <strong>xitam vermək</strong>: başlıqdakı <HelpKey>…</HelpKey> menyusu →{" "}
            <HelpKey>Müqaviləyə xitam ver</HelpKey>. Müqavilənin hansı gündən qüvvədə olmadığını, səbəbi, şərhi və
            varsa, xitam haqqında sazişin skanını göstərin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Bu gün və ya keçmiş tarix — müqavilə dərhal «Xitam verilib» olur. Gələcək tarix — həmin günədək «Aktiv»
            qalır, başlığın altında «… tarixindən xitam verilir» sətri və <HelpKey>Xitamı geri götür</HelpKey> düyməsi
            görünür; həmin gün status özü dəyişir. Uzatma xatırlatmaları dayanır, müqavilə «Xitam verilib» olanda
            müqavilə, protokol və ya akt üçün imza dəvətləri ləğv olunur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Hələ qüvvəyə minməmiş müqaviləni (qaralama, razılaşmada, təsdiqlənib) <strong>ləğv etmək</strong>:{" "}
            <HelpKey>…</HelpKey> menyusu → <HelpKey>Müqaviləni ləğv et</HelpKey>, səbəb məcburidir. Müqavilə «Ləğv
            edildi» olur, tamamlanmamış razılaşma bağlanır.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Rədd edilmiş</strong> müqavilə: başlıqdakı <HelpKey>Qaralamaya qaytar</HelpKey> düyməsi. Onu
            düzəldin və yenidən razılaşmaya göndərin — əvvəlki raund tarixçədə qalır.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            <strong>Nə olmaz</strong>: imzalanmış müqaviləni silmək (yalnız xitam vermək və ya ləğv etmək); təsdiqlənmiş
            müqavilənin məbləğini, müddətini və ya mətnini səssizcə dəyişmək — o, qaralamaya və razılaşmaya qayıdır;
            administrator olmadan imzalanmışın şərtlərini dəyişmək; eyni nömrəli iki müqavilə.
          </p>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Addım-addım: müqaviləni yenilə">
        <HelpStep n={1}>
          <p>
            Bitməyə 90 gün qalmış qüvvədə olan müqavilənin başlığı altında «… tarixində bitir — N gün qalıb» sətri və{" "}
            <HelpKey>Yenilə</HelpKey> düyməsi görünəcək; eyni düymə aktiv və bitmiş müqavilənin başlığında da var,
            xatırlatma məktubunda isə bu pəncərəni açan keçid var.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Tarixləri və məbləği yoxlayın — onlar artıq doldurulub: eyni uzunluqda növbəti müddət və əvvəlki məbləğ.{" "}
            <HelpKey>Yenilənmə qaralamasını yarat</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Eyni tərəflər, mətn və şərtlərlə, «köhnə nömrə/il» nömrəli yeni müqavilənin qaralaması açılacaq. O, adi
            qaydada razılaşdırılır və imzalanır. Köhnə müqavilə «Yenilənir» olacaq, yenisi «Aktiv» olanda isə —
            «Yeniləndi», və onun üzrə xatırlatmalar dayanacaq. Yenilənmə qaralamasını ləğv etsəniz və ya silsəniz, köhnə
            yenidən «Aktiv» olur. Bitmiş müqavilə yeniləndikdən sonra «Bitib» qalır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Yenilənmə xatırlatması müqaviləni yaradana gəlir — zəngə və poçta. Müəllif yoxdursa və ya artıq işləmirsə,
            administratorlara və menecerlərə.
          </p>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Avtomatik uzadılma: müqavilə özü uzadılır">
        <HelpStep n={1}>
          <p>
            Müqavilədə «tərəflərdən heç biri bitməsinə filan gün qalmış etiraz etməsə, filan müddətə uzadılır» yazılıbsa,
            bunu qeyd edin: «Yeni müqavilə» pəncərəsində «Şərtlər» addımında <HelpKey>Heç kim etiraz etməsə, müqavilə özü uzadılır</HelpKey>{" "}
            qeydi ilə, hazır müqavilədə isə <strong>Təfərrüat</strong> bölməsində{" "}
            <HelpKey>Avtomatik uzadılmanı aktiv et</HelpKey> düyməsi ilə. Neçə aya uzadıldığını və bitməsinə neçə gün
            qalmış imtina etmək mümkün olduğunu göstərin.
          </p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">
            Xidmət, təchizat və icarə üzrə hazır şablonlar belə bəndi mətnə özləri əlavə edir; qalan şablonlarda və öz
            mətninizdə onu özünüz yazmalısınız — qeyd yalnız şərti göstərir. Hazır şablonlardakı bənd nümunədir,
            imzalamazdan əvvəl oxuyun. İmzalanmış müqavilədə avtomatik uzadılmanı yalnız administrator aktiv edə və ya
            dəyişə bilər; razılaşdırılmış müqavilə bu zaman qaralamaya qayıdır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Bitmə tarixindən sonrakı gün belə müqavilə «Müddəti bitib» olmur: müddət özü irəli çəkilir, nömrə, mətn və
            imzalar olduğu kimi qalır, müqavilənin məbləğinə isə bir müddətin məbləği əlavə olunur — onu hesaba yazmaq
            olar. Kartda bir ay «… tarixində avtomatik uzadılıb» sətri görünür, siyahıda bitmə tarixinin yanında «özü
            uzadılacaq» yazılır.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Xatırlatmalar müqavilənin sonuna yox, <strong>imtina üçün son günə</strong> 30, 14 və 7 gün qalmış gəlir. Ona
            30 gün qalmış kart «İndi nə etmək lazımdır» blokunda soruşur: <HelpKey>Qoy uzadılsın</HelpKey> və ya{" "}
            <HelpKey>Uzadılmasın</HelpKey>.
          </p>
          <HelpCallout kind="tip" label="Vacib">
            <HelpKey>Uzadılmasın</HelpKey> yalnız CRM-də uzadılmanı söndürür — müqavilə öz tarixində bitəcək. CRM qarşı
            tərəfə heç nə göndərmir: imtina barədə müqavilədə yazılan müddətdə ona özünüz bildirməlisiniz. Fikrinizi
            dəyişsəniz — müqavilə qüvvədə olarkən <HelpKey>Yenidən aktiv et</HelpKey>.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Müqavilə üzrə pul">
        <HelpStep n={1}>
          <p>
            Sənəd zəncirinin üstündə <strong>Müqavilə üzrə pul</strong> bloku var: müqavilə məbləği, nə qədər hesab-faktura
            verilib (qaralamalar ayrıca), ödənilib, müştərinin borcu və onun nə qədəri gecikib, və nə qədər qalıb. Ləğv
            edilmiş və qaytarılmış hesab-fakturalar sayılmır; başqa valyutada olanlar ayrıca sətirdə göstərilir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Qiymət protokolu olmadan hesab-faktura bütün məbləğə yox, qalan hissəyə yazılır. Müqavilə tam hesablananda
            yeni hesab-faktura yaradılmır. Qaralama, razılaşmada, rədd edilmiş və ya ləğv edilmiş müqaviləyə hesab-faktura
            verilmir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Addım-addım: sənəd zənciri — protokol, hesab-faktura, akt">
        <HelpStep n={1}>
          <p>
            Kartın yuxarısında <strong>Sənəd zənciri</strong> durur: müqavilə → qiymət razılaşdırma protokolu →
            hesab-fakturalar → təhvil-təslim aktları. Çatışmayan halqa rənglə seçilir. <HelpKey>Protokol hazırla</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Əlavə № 1» açılır: sətirlər sövdələşmədən gəlir (endirimli qiymətlə), <HelpKey>Kataloqdan</HelpKey> və{" "}
            <HelpKey>Sətir</HelpKey> ilə əlavə olunur. Qiymətlər ƏDV-siz, ƏDV sənədə bir dəfə seçilir. Miqdar protokolda
            vacib deyil. Qiymətlər dəyişəndə <HelpKey>Yeni protokol</HelpKey> — növbəti Əlavə, əvvəlki tarixçədə qalır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Hesab-faktura yarat</HelpKey> basın — sətirlər və qiymətlər qüvvədə olan protokoldan gəlir, ƏDV üstünə.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Hesab-fakturada qiymət protokoldan fərqlidirsə, sarı xəbərdarlıq hər iki qiyməti göstərir. Qiyməti qaytarın və ya
            səbəbi yazın — səbəb hesab-fakturanın tarixçəsinə düşür.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Zəncirdə hesab-fakturanın yanında <HelpKey>Akt yarat</HelpKey> və ya hesab-fakturanın özündə{" "}
            <HelpKey>Təhvil-təslim aktı</HelpKey> basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Akt hesab-fakturanın sətirləri ilə açılır; qismən təhvil verilibsə, miqdarı azaldın. Mətn müqavilədən gəlir:
            tərəflər, nömrə, tarix. <HelpKey>PDF</HelpKey> hər iki tərəfin imza yeri ilə açılır. Qaralamanı{" "}
            <HelpKey>Ləğv et</HelpKey> ilə ləğv etmək olar — nömrəsi təkrar istifadə olunmur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Protokolun və ya aktın səhifəsində <strong>İmza</strong> bölməsində <HelpKey>İmzaya göndər</HelpKey> basın.
            Müqaviləni imzalayanlar artıq yazılıb.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sənədin mətni dondurulur, imzalayanlara link gedir — dəyişmək olmaz, yalnız{" "}
            <HelpKey>İmzadan geri çağır</HelpKey>. Hamı imzalayanda sənəd «İmzalanıb» olur, imza vərəqi və imzalanmış PDF
            görünür. İmtina edilərsə, sənəd yenidən qaralama olur.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: müqaviləyə düzəliş et (yeni versiya)">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıda üç nöqtəli <HelpKey>⋯</HelpKey> menyusunu açın və <HelpKey>Düzəliş</HelpKey>{" "}
            seçin. (Bu seçim yalnız uyğun statuslarda — qaralama, təsdiq gözləyən, aktiv, təsdiqlənmiş,
            imzalanmış — görünür.)
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Müqaviləyə düzəliş et» pəncərəsi açılır; mətn sahəsi cari sənədlə doludur. Yuxarıda izah
            var: cari imzalanmış versiya tarixdə saxlanılır; düzəliş kanonik olması üçün sonradan təsdiq
            və yenidən imza tələb olunur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Düzəldilmiş sənəd</strong> mətnini redaktə edin; istəsəniz başlığı və ya bir sətirlik{" "}
            <strong>Dəyişiklik qeydi</strong> əlavə edin. Sonra <HelpKey>Yadda saxla</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yadda saxlandıqdan sonra pəncərə bağlanır və <strong>Versiya Tarixi</strong> kartında yeni
            versiya (mənbə: <em>amendment / düzəliş</em>) əlavə olunur. Mətn boş buraxılarsa yadda
            saxlama bloklanır və qırmızı xəbərdarlıq çıxır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: versiyaları müqayisə et və AI redlayn yarat">
        <HelpStep n={1}>
          <p>
            <strong>Versiya Tarixi</strong> kartında ən azı iki versiya varsa, aşağıda{" "}
            <HelpKey>Dən</HelpKey> və <HelpKey>A</HelpKey> açılan siyahıları görünür. İki müxtəlif versiya
            seçib <HelpKey>Müqayisə et</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Sətir-sətir fərq pəncərəsi açılır: silinənlər qırmızı «−», əlavələr yaşıl «+» kimi
            işarələnir. Sənəd çox böyükdürsə, «çox böyük» mesajı və əvəzində <HelpKey>PDF yüklə</HelpKey>{" "}
            təklifi göstərilir.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Daha dərin təhlil üçün <strong>AI Redlayn</strong> kartında iki versiya seçin (standart
            olaraq ən son ikisi seçilir) və <HelpKey>AI Redlayn Yarat</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Düymə «Yaradılır…» rejiminə keçir, sonra ümumi qiymətləndirmə və «Bənd dəyişiklikləri»
            siyahısı çıxır — hər biri əlavə / silinmiş / dəyişdirilmiş və ciddilik rəngi ilə. Fərq
            yoxdursa «maddi fərq aşkar edilmədi» mesajı görünür; altda model adı, dəyər və tarix qeyd olunur.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: AI analizi və playbuk üzrə risk">
        <HelpStep n={1}>
          <p>
            <strong>AI Analizi</strong> kartında <HelpKey>Bəndləri və öhdəlikləri çıxar</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Çıxarılır…» gözləmə vəziyyətindən sonra <strong>Bəndlər</strong> və{" "}
            <strong>Öhdəliklər</strong> siyahıları görünür — hər bənddə kateqoriya və risk nişanı, hər
            öhdəlikdə tərəf, son tarix və şərt. Üstdə model, vaxt və token məlumatı qeyd olunur.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Çıxarılma tamamlandıqdan sonra <strong>Playbuk üzrə Risk Qiymətləndirməsi</strong> kartında{" "}
            <HelpKey>Playbuk üzrə riski qiymətləndir</HelpKey> düyməsi aktivləşir — onu basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Başlıqda ümumi risk nişanı (aşağı / orta / yüksək) və bənd-bənd risk qiymətləri çıxır.
            Yeni kənarlaşma bayraqları yaranıbsa, onların sayı göstərilir və «yuxarıdakı Kənarlaşmalar
            panelini görün» ipucusu əlavə olunur. Düymə çıxarılma tamamlanmayınca söndürülü qalır.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Kənarlaşmalar</strong> kartında bayraqlanmış bəndlər siyahısında{" "}
            <HelpKey>Təsdiqlə</HelpKey> (qəbul et) və ya <HelpKey>Riski qəbul et</HelpKey> düymələrindən
            birini basın. <HelpKey>Yenidən skan et</HelpKey> bayraqları yeniləyir.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            «Riski qəbul et» basanda səbəb soruşan kiçik pəncərə açılır. Qərardan sonra bayrağın
            statusu (bayraqlandı → təsdiqləndi / qəbul edildi) dəyişir. Heç kənarlaşma yoxdursa
            «kənarlaşma aşkar edilmədi» mesajı göstərilir.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Addım-addım: mərhələ izlə (və sənədə bax)">
        <HelpStep n={1}>
          <p>
            <strong>Mərhələlər</strong> kartında <HelpKey>Mərhələ əlavə et</HelpKey> düyməsini basın, sonra{" "}
            <strong>Ad</strong> və <strong>Son tarix</strong> (məcburi), istəyə bağlı təsvir, status və
            məsul yazıb <HelpKey>Yadda saxla</HelpKey> ilə təsdiqləyin.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Yeni mərhələ kartda görünür; son tarixi keçmiş və tamamlanmamış mərhələ qırmızı «Vaxtı
            keçib» nişanı alır. Hər mərhələdə <HelpKey>Tamamlandı kimi işarələ</HelpKey>,{" "}
            <HelpKey>Redaktə et</HelpKey> və <HelpKey>Sil</HelpKey> düymələri var.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Müqavilə mətnini oxumaq üçün sağ yuxarıdakı <HelpKey>Sənədə bax</HelpKey> düyməsini basın.
          </p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">
            Tam mətn pəncərədə göstərilir; altda <HelpKey>PDF yüklə</HelpKey> düyməsi var. Mətn hələ
            yoxdursa «Bu müqavilənin hələ mətni yoxdur. Şablondan yaradın və ya fayl yükləyin» qeydi çıxır.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Maliyyə istifadəçiləri (admin / superadmin / menecer) əlavə olaraq{" "}
          <strong>Gəlirin tanınması</strong> panelini görür: orada <HelpKey>Öhdəlik əlavə et</HelpKey> ilə
          icra öhdəliyi (təsvir, tanınma metodu, dövr, lazımdırsa mərhələlər) yaradır,{" "}
          <HelpKey>Bölgüsü yenidən hesabla</HelpKey> ilə cədvəli yeniləyirsiniz. Eyni istifadəçilər ⋯
          menyusundan <HelpKey>Hesab-faktura yarat</HelpKey> və <strong>AI Axtarış İndeksi</strong>{" "}
          panelindən <HelpKey>AI Axtarışı üçün Yenidən İndekslə</HelpKey> əməliyyatlarına çıxış əldə edir.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          ⋯ menyusundakı <HelpKey>Müqaviləni sil</HelpKey> geri qaytarılmır və müqavilə ilə bağlı bütün
          məlumatı (versiyalar, konvertlər, mərhələlər) aparır. Müqaviləni sadəcə dayandırmaq
          istəyirsinizsə, silmək yerinə statusu redaktə edin və ya razılaşma/imza axınını ləğv edin.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Bütün müqavilə məlumatı təşkilatınızla məhdudlaşır — başqa təşkilatın müqaviləsini görmür və
          dəyişə bilmirsiniz. Razılaşma təsdiqi üçün yalnız uyğun rol və ya təyinatlı istifadəçilər
          təsdiq/rədd düymələrini görür; server hər qərarı yenidən yoxlayır. Gəlirin tanınması,
          Hesab-faktura yaratma və Yenidən indeksləmə yalnız admin / superadmin / menecer rollarına açıqdır.
        </p>
      </HelpCallout>
    </div>
  )
}
