"use client"

/**
 * Planoqram — kömək (azərbaycanca).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection } from "@/components/help/help-content"

export default function MtmPlanogramsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz mağaza rəflərinə cavabdehsiniz" goal="Rəfin necə düzülməli olduğunu agentlərə göstərmək və fotolarla yoxlamaq">
        Rəfi bir dəfə düzürsünüz, agentlər onu ziyarət zamanı telefonda açır, siz isə onların fotosunu planoqramla yan-yana görürsünüz.
      </HelpScenario>

      <HelpSection title="Rəfi düzmək">
        <p><HelpKey>Yeni planoqram</HelpKey> düyməsini basın və ad verin. <HelpKey>Şöbə və ya brend</HelpKey> xanasına bunun hansı rəf olduğunu yazın: agent mağazada onu bu ada görə tapır. Soldakı məhsula klik onu rəfə qoyur; məhsulu siçanla istədiyiniz yerə çəkin. <HelpKey>Feysinq</HelpKey> — yan-yana neçə ədəd durduğudur. Dəyişikliklər özü yadda qalır.</p>
        <HelpCallout kind="tip">Məhsulun fotosunu ağ fonda, düz qarşıdan çəkin: fon özü silinir, eni yazanda hündürlüyü özü hesablanır.</HelpCallout>
      </HelpSection>

      <HelpSection title="Ölçülər və avtomatik düzülüş">
        <p>Hər rəfin hündürlüyü var: ondan hündür məhsul həmin rəfə qoyulmur. Məhsulun və rəfin dərinliyi yazılıbsa, dolu rəfə neçə ədəd lazım olduğu görünür.</p>
        <p><HelpKey>Avtomatik düz</HelpKey> hansı məhsulları götürməyi soruşur və nəticəni dərhal göstərir. <HelpKey>Əsas məhsul</HelpKey> işarəsi olanlar göz səviyyəsində durur və daha çox yer tutur. Xoşunuza gəlməsə, <HelpKey>Geri qaytar</HelpKey> basın.</p>
      </HelpSection>

      <HelpSection title="Mağazalara göndərmək">
        <p><HelpKey>Dərc et</HelpKey> mağazaları soruşur: bütöv kateqoriya və ya ayrıca mağaza. Həmin mağazalara təhkim edilmiş agentlərə bildiriş gedir, planoqram mağazadakı ziyarətdə <HelpKey>Planoqram</HelpKey> düyməsi ilə açılır.</p>
        <p>Sonra nəyisə dəyişsəniz, agentlər köhnəsini görür, siz yenidən <HelpKey>Dərc et</HelpKey> basana qədər.</p>
      </HelpSection>

      <HelpSection title="Agent telefonda nə edir">
        <p>Mağazada ziyarətə başlayır və <HelpKey>Planoqram</HelpKey> düyməsini basır. Sonra üç addım: rəfi olduğu kimi çəkir, şəkildəki kimi düzür, düzəldəndən sonra yenə çəkir.</p>
        <p>Mağazada olmayan məhsulun yanında <HelpKey>Yoxdur</HelpKey>, az olanın yanında <HelpKey>Azdır</HelpKey> basır; qalanı yerində sayılır. <HelpKey>Hazırdır</HelpKey> basanda fotolar və işarələr ofisə gedir. İnternet yoxdursa, sonra özü göndərilir.</p>
        <HelpCallout kind="tip">Düymə LeadDrive Route Field tətbiqinin 3.13.0 və daha yeni versiyasında var.</HelpCallout>
      </HelpSection>

      <HelpSection title="Fotonu yoxlamaq">
        <p><HelpKey>Yoxlama</HelpKey> bölməsində foto ilə planoqram yan-yana durur. Agentin işarələri artıq qoyulub; düz deyilsə, dəyişin. <HelpKey>Əvvəl</HelpKey> və <HelpKey>Sonra</HelpKey> fotoları agentin nəyi düzəltdiyini göstərir. Yerində olmayan məhsulu planoqramda basın: <HelpKey>Yoxdur</HelpKey>, <HelpKey>Azdır</HelpKey> və ya <HelpKey>Başqa məhsul</HelpKey>.</p>
        <p><HelpKey>Qəbul et</HelpKey> nəticəni yazır. <HelpKey>Düzəliş istə</HelpKey> agentə tapşırıq göndərir. Foto qaranlıqdırsa və ya rəf tam görünmürsə, o foto nəticələrə düşmür.</p>
        <HelpCallout kind="tip">Fotoda məhsulları tapmaq çətindirsə, <HelpKey>Planoqramı fotonun üstünə qoy</HelpKey> basın və dörd nöqtəni rəfin künclərinə çəkin.</HelpCallout>
      </HelpSection>

      <HelpSection title="Rəf payı">
        <p>Yoxlama zamanı <HelpKey>Rəf payını say</HelpKey> basın və fotoda rəqiblərin neçə feysinqi olduğunu, sizin planda olmayan neçə feysinqinizin durduğunu yazın. Planda olmayan məhsulunuz rəqibə yox, sizə sayılır. Saymaq məcburi deyil: saymasanız, pay nəticələrdə görünmür.</p>
      </HelpSection>

      <HelpSection title="Həftənin nəticəsi">
        <p><HelpKey>Nəticələr</HelpKey> hər mağazanın son yoxlanmış fotosunu götürür, ən zəif mağazadan başlayır və ən çox çatmayan məhsulları göstərir. <HelpKey>Tapşırıq ver</HelpKey> məhsul olmayan hər mağazanın agentinə tapşırıq göndərir.</p>
        <HelpCallout kind="warning">Faizi agentin və sizin qoyduğunuz işarələr verir: sistem fotodakı məhsulu özü tanımır.</HelpCallout>
      </HelpSection>
    </div>
  )
}
