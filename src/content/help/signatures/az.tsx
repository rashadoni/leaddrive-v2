"use client"

/**
 * «İmzalar» — istənilən PDF-i imzaya göndərmək (Azərbaycan dili).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function SignaturesHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Sənəd göndərən və ya imzalayan əməkdaş" goal="PDF-i imzaya göndərmək və hər iki tərəfin imzası olan faylı almaq">
        Akt, razılaşma, ərizə — fayl necə varsa, elə də qalır. Qarşı tərəf proqram yükləmir: WhatsApp-dakı linki açır.
      </HelpScenario>

      <HelpSection title="Addım-addım: göndərmək">
        <HelpStep n={1}>
          <p><HelpKey>Sənəd göndər</HelpKey> basın və PDF seçin (10 MB-a, 100 səhifəyə qədər).</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sənədin səhifələri və sağda «Kim imzalayır» açılır. Heç kimə hələ heç nə getməyib.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>İmzalayan əlavə et</HelpKey> basın, adı və WhatsApp nömrəsini yazın. Özünüz də imzalayırsınızsa — <HelpKey>Mən də imzalayıram</HelpKey>.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Hər imzalayanın öz rəngi və nömrəsi var. Növbə yuxarıdan aşağıyadır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>İmza</HelpKey> seçin və səhifədə yerinə basın. Lazım olsa, <HelpKey>Tarix</HelpKey> və <HelpKey>Mətn sahəsi</HelpKey> də qoyun.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Yer rəngli çərçivə ilə görünür: sürüşdürmək, küncündən böyütmək və «×» ilə silmək olar.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>WhatsApp ilə göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Nəsə çatmırsa, səhifə həmin yeri özü göstərir. Göndəriləndə birinci şəxs linki alır; növbəti — o imzalayandan sonra.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="İmzalayan nə görür">
        <p>Sənədi oxuyur, öz yerinə toxunur, adını yazır və ya barmaqla imza çəkir, telefonuna gələn altı rəqəmli kodu yazır. Öz nüsxəsini dərhal yükləyir; hamı imzalayanda yekun PDF hər kəsə gedir.</p>
      </HelpSection>

      <HelpSection title="Siyahı və düymələr">
        <dl className="rounded-md border p-3">
          <HelpDef term="İmzala">növbə sizdədir — sənəd açılır, kod sizin telefonunuza gəlir.</HelpDef>
          <HelpDef term="Xatırlat">linki yenidən göndərir, üç saatda bir dəfə. Sistem özü də 3 gündən bir, 3 dəfəyədək xatırladır.</HelpDef>
          <HelpDef term="Nömrəni düzəlt">link çatmayıb: düzgün nömrəni yazın, link dərhal gedir, köhnəsi işləmir.</HelpDef>
          <HelpDef term="Geri götür">göndərilmiş linklər dayanır. Düzəldib yenidən göndərəndə hamı təzədən imzalayır.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Təkrar sənədlər və çox adam">
        <dl className="rounded-md border p-3">
          <HelpDef term="Şablon kimi saxla">fayl, imza yerləri və öz əməkdaşlarınız qalır. Növbəti dəfə <HelpKey>Şablonlar</HelpKey> açın, yalnız qarşı tərəfi yazın.</HelpDef>
          <HelpDef term="Hərəyə öz nüsxəsi">təlimat və qaydalar üçün: əməkdaşları seçin və ya siyahını Excel-dən yapışdırın, 100 nəfərə qədər. Hər kəs öz nüsxəsini imzalayır, siz kimin imzalamadığını bir sətirdə görürsünüz.</HelpDef>
          <HelpDef term="Bir neçə fayl">birlikdə seçsəniz, seçdiyiniz ardıcıllıqla bir PDF olur və bir dəfə imzalanır.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">İmzalı PDF-in sonuna imza vərəqi əlavə olunur: kim, nə vaxt, hansı nömrə və IP ünvan, faylın barmaq izi. Orijinal fayl dəyişmir.</HelpCallout>

      <HelpCallout kind="warning">Bu, kodla təsdiqlənən sadə elektron imzadır. Əmək müqaviləsi və notariat tələb edən sənədlər üçün uyğun deyil. Artıq rəqəmsal imzası olan PDF qəbul edilmir — üzərinə yazmaq o imzanı pozardı.</HelpCallout>

      <HelpCallout kind="security">Sənədi yalnız göndərən, imzalayan həmkarlar və administrator görür. Müqavilələr siyahıda yalnız müqavilələrə girişi olanlara göstərilir və öz kartlarında idarə olunur.</HelpCallout>
    </div>
  )
}
