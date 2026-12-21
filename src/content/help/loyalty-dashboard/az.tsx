"use client"

/**
 * Loyalty dashboard — help article (Azerbaijani). Owner 2026-12-06, mockup
 * «Панель лояльности»: the first tab «Proqram necə gedir» (who came, who came back, sales
 * on cards, rewards, what to do now, what to check) and the second tab
 * «Xallar ətraflı» (the former dashboard: tiers, points, movements).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function LoyaltyDashboardHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz kafe, mağaza və ya salonun sahibi ya da idarəçisisiniz" goal="Bir dəqiqəyə anlamaq: insanlar kartla gəlirmi, qayıdırmı və bu gün nə etməli">
        Səhifə <HelpKey>Proqram necə gedir</HelpKey> vərəqində açılır. Yuxarıda bir cümlə var: dövrdə kartla neçə nəfər gəlib, onlardan neçəsi təkrar və neçə hədiyyə vermisiniz. Dövr <HelpKey>7 gün</HelpKey>, <HelpKey>30 gün</HelpKey>, <HelpKey>3 ay</HelpKey> düymələri ilə dəyişir.
      </HelpScenario>

      <HelpSection title="Rəqəmlər nə deməkdir">
        <dl className="rounded-md border p-3">
          <HelpDef term="Gəliş">Kassirin karta xal yazdığı gün. Bir gündə iki alış — bir gəliş. Ödənilmiş hesaba və ya qazanılmış sövdələşməyə görə xal gəliş sayılmır, ləğv edilmiş alış da.</HelpDef>
          <HelpDef term="Təkrar">Müştəri gəlib, ondan əvvəl başqa bir gündə artıq gəlişi olub.</HelpDef>
          <HelpDef term="Kartla satış">Müştərilərin kassada ödədiyi məbləğ — promokod və xalla ödənişdən sonra. Ləğv edilmiş alış sayılmır. Kassa məbləği 6 dekabr 2026-dan yadda saxlayır; əvvəl yalnız xalları saxlayırdı. Fərqli valyutalar toplanmır.</HelpDef>
          <HelpDef term="Orta çek">Kartla satış məbləğli alışların sayına bölünür.</HelpDef>
          <HelpDef term="Verilən hədiyyələr">Dövrdə kassada verilən hədiyyələr — verildiyi gün.</HelpDef>
          <HelpDef term="Yoxlayın">Bir sutkada beş və daha çox dəfə xal yazılan kart və müştəri kodu olmadan verilən hədiyyələr. Bu mütləq sui-istifadə deyil — amma baxmağa dəyər.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım">
        <HelpStep n={1}>
          <p>Yuxarıdakı cümləni və dörd plitəni oxuyun.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Üzvlər (neçəsi yeni, neçəsi kartı özü QR ilə alıb), kartla gələnlər (əvvəlki eyni dövrdə nə qədər idi), orta çeklə kartla satış, verilən hədiyyələr və onlara gedən xallar.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«İndi nə etməli» blokuna baxın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Müştəri kabinetindən kassada verilməyi gözləyən hədiyyələr («Kassanı aç» düyməsi), ən ucuz hədiyyəyə xal toplayan və 30 gündən çox gəlməyən müştərilər. Gözləyən heç nə yoxdursa — «Hazırda heç nə gözləmir».</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Sarı «Yoxlayın» çərçivəsi çıxıbsa — kartı açın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Müştərinin adı, bir sutkada ona neçə dəfə xal yazılıb və kim yazıb; «Kartı aç» düyməsi tam tarixçəsi olan üzv səhifəsinə aparır.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Aşağıda — qrafik və ən yaxşı müştərilər.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Günlər (həftə üçün) və ya həftələr üzrə sütunlar: yaşıl hissə — ilk dəfə gələnlər, göy — qayıdanlar. Sağda — dövrdə kim daha çox gəlib və nə qədər xərcləyib.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>Ən aşağıda — son hadisələr sözlə.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Alış və xal, verilən hədiyyə və necə təsdiqlənib (müştəri kodu və ya kodsuz — administrator), səbəbi ilə əl ilə xal, QR ilə qoşulma — və kim edib.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>Səviyyələr və xalların ətraflı məbləğləri «Xallar ətraflı» vərəqindədir.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Səviyyələr üzrə bölgü, toplanmış xallara görə ən yaxşılar, 30 gündə yazılan, çıxılan və müddəti bitən xallar, xal hərəkətləri lenti.</HelpCallout>
        </HelpStep>
        <HelpStep n={7}>
          <p>Kassada nə olub — «Kassa əməliyyatları» vərəqində: bu gün, 7 və ya 30 gün.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Hər alış — hansı müştəri, məbləğ, promokod, neçə xal çıxılıb və yazılıb, kim keçirib; verilən hədiyyələr. Ləğv edilmiş alışın üstündən xətt çəkilib, yanında — kim ləğv edib. Kassir öz alışını 30 dəqiqə ərzində ləğv edir, administrator — istənilən alışı həmin 30 dəqiqədə.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>«Kartla satış» plitəsi kassirin məbləğ yazdığı ilk alışdan hesablamağa başlayır. O vaxtadək elə yazır — «kassada ilk alışdan sonra hesablanacaq».</p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>Səhifə yalnız oxuyur və yalnız sizin şirkətin məlumatlarını göstərir. Buradan xalı dəyişmək olmaz: bunu kassa və üzv səhifəsi edir.</p>
      </HelpCallout>
    </div>
  )
}
