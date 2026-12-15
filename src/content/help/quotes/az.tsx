"use client"

/**
 * «Kommersiya təklifləri» bölməsi üzrə kömək (Azərbaycan dili): /quotes
 * siyahısı, «Yeni təklif» pəncərəsi, statuslar və bloklarla duran təklifin
 * yekununun necə hesablandığı — «Hər ay», «Hər il», «Bir dəfə» və yekundan
 * kənar seçimlər. Bir təklifin səhifəsi quote-detail məqaləsində təsvir
 * olunub.
 */
import {
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function QuotesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpSection title="Təklif nədir?">
        <p>
          <strong>Kommersiya təklifi</strong> — açıq sövdələşmə ilə imzalanmış müqavilə arasında
          müştəriyə göndərdiyiniz sənəddir. Orada <em>nə</em> satdığınız, <em>hansı qiymətə</em>,{" "}
          <em>müştərinin necə ödədiyi</em> — bir dəfə, hər ay və ya hər il — və qiymətin{" "}
          <em>hansı günədək</em> qüvvədə olduğu yazılır.
        </p>
        <p>
          Hər təklifin nömrəsi, versiyası və statusu var, onu sövdələşməyə bağlamaq olar. Təklifin
          sətirləri «Məhsullar və Xidmətlər» kataloqundan götürülür və ya əllə yazılır.
        </p>
      </HelpSection>

      <HelpSection title="Nə vaxt istifadə etməli">
        <ul className="list-disc pl-5 space-y-1">
          <li>Müştəri «bu neçəyə başa gələcək?» soruşdu — əllə yazılmış məktub yox, təklif göndərin.</li>
          <li>
            Abunəni birdəfəlik işlə birlikdə satırsınız (məsələn,{" "}
            <em>ayda 20-dən 8 kamera və iki filialda quraşdırma</em>) — təklif aylıq və birdəfəlik
            məbləğləri ayrı göstərir.
          </li>
          <li>Sövdələşmə son mərhələdədir və iş başlamazdan əvvəl məbləği olan sənəd lazımdır.</li>
        </ul>
      </HelpSection>

      <HelpSection title="Təklif necə yaradılır">
        <HelpStep n={1}>
          <p>
            Sağ yuxarıdakı <HelpKey>Yeni təklif</HelpKey> düyməsini basın.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Pəncərə yalnız təklifin kimin üçün olduğunu və necə adlandığını soruşur:{" "}
            <strong>Müştəri</strong> (şirkət, şəxs və ya sövdələşmə) — istəyə görə, <strong>Müştəri adı (PDF)</strong>,{" "}
            <strong>Təklifin nömrəsi</strong> (yazmaya bilərsiniz — CRM növbətini qoyacaq, məsələn
            KP-2026-001), <strong>Valyuta</strong> (siyahıdan; əvvəlcə «Ayarlar → Hesab-fakturalar»da
            seçilən valyuta durur),{" "}
            <strong>Etibarlılıq tarixi</strong> və <strong>Qeydlər</strong>.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Qaralama yarat</HelpKey> basın. Dərhal təklifin səhifəsi açılır — sətirlər
            orada əlavə olunur: kataloqdakı məhsul öz blokuna özü düşür — «Hər ay», «Hər il» və ya
            «Bir dəfə».
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Təklifin səhifəsində miqdarı, endirimləri, müqavilə müddətini və lazım olsa ƏDV-ni
            təyin edin, sonra <HelpKey>Yadda saxla</HelpKey> basın. Ətraflı — təklifin öz
            səhifəsindəki köməkdə.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Təkliflər siyahısı">
        <p>
          Siyahıda nömrə (versiya qeydi ilə, məsələn v2), müştəri, sövdələşmə, məhsullar,
          status, yekun, etibarlılıq tarixi və yaradılma tarixi var. Cədvəlin üstündəki{" "}
          <HelpKey>Sütunlar</HelpKey> düyməsi sütunları əlavə edir, çıxarır və yerini dəyişir;
          seçiminiz öz görünüşünüz kimi saxlanılır. Siyahının üstündə nömrə, müştəri, məhsul,
          sövdələşmə və qeydlər üzrə axtarış və status düymələri var: <HelpKey>Hamısı</HelpKey>,{" "}
          <HelpKey>Qaralama</HelpKey>, <HelpKey>Göndərildi</HelpKey>, <HelpKey>Baxıldı</HelpKey>,{" "}
          <HelpKey>Qəbul edildi</HelpKey>, <HelpKey>Rədd edildi</HelpKey>,{" "}
          <HelpKey>Müddəti bitib</HelpKey>. Sətrə basanda təklif açılır.
        </p>
        <HelpCallout kind="tip">
          <p>
            Təklifdə müqavilə müddəti seçilibsə, yekunun altında <strong>N ay üçün</strong>{" "}
            yazılır — yekun həmin müddət üçün hesablanıb. Abunəsi olan, müddəti seçilməyən
            təklifdə yekun ilk 12 ay üçün hesablanır.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Həyat dövrü (statuslar)">
        <p>
          Təklif statuslar üzrə yalnız irəli gedir — səhifəsində yalnız hazırda icazə verilən
          addımların düymələri göstərilir.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Qaralama">
            Hələ göndərilməyib. Sonra: <em>Göndərildi</em> və ya <em>Müddəti bitib</em>.
          </HelpDef>
          <HelpDef term="Göndərildi">
            Müştəriyə göndərmisiniz — məktubla, WhatsApp ilə və ya keçidlə. Sonra: <em>Baxıldı</em>,{" "}
            <em>Rədd edildi</em> və ya <em>Müddəti bitib</em>.
          </HelpDef>
          <HelpDef term="Baxıldı">
            Müştəri açıb. Sonra: <em>Qəbul edildi</em>, <em>Rədd edildi</em> və ya{" "}
            <em>Müddəti bitib</em>.
          </HelpDef>
          <HelpDef term="Qəbul edildi">
            Müştəri razılaşıb. Son statusdur: təklifi daha dəyişmək olmaz. Bu anda CRM təklifin
            məbləğinə müqavilə qaralaması yaradır — qiymətlərlə 1 nömrəli əlavə ilə, «Bir dəfə» və
            «Hər ay» bölmələrində.
          </HelpDef>
          <HelpDef term="Rədd edildi">
            Müştəri imtina edib. <em>Səbəb mütləqdir</em> (aşağıya baxın). Son statusdur.
          </HelpDef>
          <HelpDef term="Müddəti bitib">
            <strong>Etibarlılıq tarixi</strong> müştəri razılaşmazdan əvvəl keçib. Son statusdur.
          </HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Riyaziyyat: yekunlar necə hesablanır">
        <p>
          Təklif aylıq məbləği birdəfəlik məbləğlə heç vaxt toplamır: hər blokun öz yekunu var.
          Yekunlar səhifədə dərhal, miqdarı dəyişdikcə görünür və yadda saxlananda eyni qayda ilə
          yenidən hesablanır.
        </p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>
            <strong>Sətir</strong> = miqdar × qiymət − sətrə endirim. Qiyməti miqdara görə olan
            məhsulda qiymət çatılan pilləyə görə götürülür.
          </li>
          <li>
            <strong>Blok</strong> («Hər ay», «Hər il», «Bir dəfə») = sətirlərinin cəmi − bloka
            endirim, ƏDV qoşuludursa — üstəgəl ƏDV.
          </li>
          <li>
            <strong>Təklifin yekunu</strong> = «Bir dəfə» bloku + «Hər ay» bloku × müddətin
            aylarının sayı + «Hər il» bloku × müddətin illərinin sayı (natamam il tam il kimi
            sayılır). Müddət seçilməyibsə — ilk 12 ay hesablanır.
          </li>
          <li>
            <strong>Razılaşma ilə</strong> sətirlər və <strong>seçimlər</strong> («Müştərinin
            istəyi ilə») heç bir yekuna daxil deyil. Endirim blokun məbləğindən çox ola bilməz.
          </li>
        </ol>
        <HelpCallout kind="tip">
          <p>
            Nümunə: ayda 160 abunə, bir dəfə 150 quraşdırma, müddət 24 ay. Təklifin yekunu = 150 +
            160 × 24 = 3 990. Müqavilə qaralamasına da bu məbləğ yazılır.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="İmtina səbəbi">
        <HelpCallout kind="security" label="Təhlükəsizlik">
          <p>
            Təklifi rədd edilmiş kimi işarələyəndə rədd səbəbi sahəsi <strong>mütləqdir</strong>.
            Mətn təşkilatınızın açarı ilə şifrələnmiş saxlanılır və müştəri üçün PDF-ə düşmür.
          </p>
          <p className="mt-2">
            Bu, qəsdən belə edilib: imtina səbəblərində çox vaxt həssas təfərrüatlar olur —
            müştərinin büdcəsi, daxili maneələr, rəqibin adı.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Redaktə qaydaları">
        <HelpCallout kind="warning" label="Diqqət">
          <p>
            Təklif son status alan kimi (<em>Qəbul edildi</em>, <em>Rədd edildi</em>,{" "}
            <em>Müddəti bitib</em>) bloklanır: sətirlər, endirimlər, müddət, qeydlər və
            etibarlılıq tarixi daha dəyişmir, <strong>Yadda saxla</strong> düyməsi aktiv deyil.
          </p>
          <p className="mt-2">
            Belə təklifə yenidən baxmaq üçün onun səhifəsində <strong>Versiyalar</strong> blokunda{" "}
            <strong>Yeni versiya</strong> basın: eyni nömrə və eyni sətirlərlə yeni qaralama
            yaranır, əvvəlki versiya isə olduğu kimi qalır.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Növbəti addımlar">
        <HelpCallout kind="next" label="Növbəti addımlar">
          <p>Təklifin səhifəsində bunları edə bilərsiniz:</p>
          <ul className="list-disc pl-5 mt-2 space-y-0.5">
            <li>
              <strong>PDF</strong> — müştəri üçün sənədi açmaq: öz yekunu olan bloklar, seçimlər
              ayrıca, müddət və sınaq müddəti.
            </li>
            <li>
              <strong>Müştəriyə göndər</strong> — məktubla, WhatsApp ilə və ya keçidlə. Müştəri
              təklifi keçidlə, sistemə girmədən açır və təklif özü «Göndərildi»dən «Baxıldı»ya
              keçir; elə oradaca «Təkliflə razıyam» basır, sual verir və ya imtina edir.
            </li>
            <li>
              <strong>Müqavilə</strong> — təklif qəbul edilmiş kimi işarələnəndə CRM təklifin
              məbləğinə müqavilə qaralaması yaradır.
            </li>
          </ul>
        </HelpCallout>
      </HelpSection>
    </div>
  )
}
