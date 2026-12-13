"use client"

/**
 * Loyalty till — help article (Azerbaijani). Owner 2026-12-07, mockup «Касса делает всё»: the cashier finds the
 * customer, types only the amount, a promo code if named, and part of the bill in points; the program works out
 * the rest. Words follow the screen (messages slice2.loyaltyTill / loyaltyPos).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function LoyaltyPosHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Siz mağazanın, salonun, kafenin kassiri və ya administratorusunuz" goal="Sadiqlik kartı ilə alışı yarım dəqiqəyə keçirmək: müştərini tapmaq, məbləği yazmaq — qalanını proqram hesablayacaq">
        Kassa menyuda <HelpKey>Sadiqlik proqramı</HelpKey> → <HelpKey>Loyallıq kassası</HelpKey> ilə açılır. Siz yalnız alış məbləğini, istəsəniz promokodu və müştərinin neçə xal xərclədiyini yazırsınız. Nə qədər ödəniləcəyini və neçə xal yazılacağını server proqramınızın qaydaları ilə hesablayır — kassir xalı əllə yazmır.
      </HelpScenario>

      <HelpSection title="Ekranda nə var">
        <dl className="rounded-md border p-3">
          <HelpDef term="Müştəri">Telefon, kart nömrəsi (kartdakı 8 işarə, boşluqla da olar: 7Q4K D2XA) və ya müştərinin kartındakı QR ilə axtarış. <HelpKey>QR-ı skan et</HelpKey> düyməsi kameranı açır. USB və ya Bluetooth QR skaner qoşulubsa, kartı sadəcə oxudun: sahəyə klikləmək lazım deyil, kompüterin dili də fərq etmir.</HelpDef>
          <HelpDef term="Müştəri kartı">Ad, xal balansı və onun pulla dəyəri, səviyyə və onun əmsalı, növbəti səviyyəyə nə qədər qaldığı və müştərinin sonuncu dəfə nə vaxt gəldiyi.</HelpDef>
          <HelpDef term="Alış">Alış məbləği, promokod, <HelpKey>Bir hissəsini xalla ödə</HelpKey> işarəsi və sağda yekun: ödəniləcək məbləğ və neçə xal yazılacaq.</HelpDef>
          <HelpDef term="Mükafat ver">Proqramın xal qiyməti olan mükafatları və müştərinin şəxsi kabinetdə sifariş edib hələ götürmədiyi mükafatlar.</HelpDef>
          <HelpDef term="Bu gün kassada">Bugünkü alışlar və verilmiş mükafatlar: hansı müştəri, məbləğ, xallar və kim keçirib. Ləğv edilmiş alışın üstündən xətt çəkilir.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Addım-addım: alış">
        <HelpStep n={1}>
          <p>Müştərinin telefonunu, kart nömrəsini yazın və ya QR-ı skan edin və <HelpKey>Tap</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Solda müştəri kartı, sağda alış forması. Müştərinin hələ kartı yoxdursa, amma o, CRM kontaktlarındadırsa, kart bu alışla açılacaq — ekranda «Yeni müştəri» yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Alış məbləği</HelpKey> sahəsini doldurun.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Sağda — <strong>Ödəniləcək</strong> və <strong>Yazılacaq</strong>: bu alış neçə xal verəcək, hansı qayda ilə və səviyyənin hansı əmsalı ilə.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Müştəri promokod desə, onu yazın və <HelpKey>Tətbiq et</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Endirim və kodun müddəti olan yaşıl sətir, yekunda isə mənfi ilə promokod sətri. Kod uyğun deyilsə (müddəti bitib, minimum məbləğ yığılmayıb, müştəri artıq istifadə edib), kassa səbəbini deyəcək və endirim olmayacaq.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Müştəri məbləğin bir hissəsini xalla ödəmək istəsə, <HelpKey>Bir hissəsini xalla ödə</HelpKey> işarəsini qoyun və neçə xal silinəcəyini yazın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bu xalların pulla dəyəri və ən çox neçə xal silmək olar. Xal çatmırsa, kassa onu ümumiyyətlə silmir və bunu deyir — səssizcə azaltmaq olmaz. Xal yalnız müştərinin pulla ödədiyi hissəyə görə yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p><HelpKey>Alışı keçir</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Xalsız alış dərhal keçirilir. Xalla ödənişdə müştərinin WhatsApp-ına altı rəqəmli kod gəlir: kodu soruşun, yazın və <HelpKey>Təsdiqlə və keçir</HelpKey> düyməsini basın. Kod 5 dəqiqə etibarlıdır; beş səhv cəhddən sonra yenisi lazımdır.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>Müştəri kodu ala bilmirsə (nömrə yoxdur, WhatsApp yoxdur), xalla ödənişi yalnız administrator keçirə bilər — <HelpKey>Kodsuz keçir</HelpKey> düyməsi ilə.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Bu düyməni kod sahəsinin altındakı <HelpKey>Müştəri kodu ala bilmir</HelpKey> keçidi açır. Alış administratorun adı ilə və kodun daxil edilmədiyi qeydi ilə yazılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={7}>
          <p>Hazırdır — <HelpKey>Növbəti müştəri</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">«Alış keçirildi»: nə qədər ödənilib, neçə xal silinib və yazılıb, yeni balans və müştəri növbəti səviyyəyə çatıbsa, yeni səviyyə. Alış «Bu gün kassada» siyahısında görünür.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Səhv etdiniz — ləğv edin">
        <p>
          Alışdan sonra 30 dəqiqə ərzində <HelpKey>Alışı ləğv et</HelpKey> düyməsi görünür. Kassir öz alışını, administrator isə istənilən alışı ləğv edir. Ödənişə gedən xallar geri qayıdır, yazılan xallar silinir, promokod yenidən boşalır. Müştəri yazılan xalları artıq xərcləyibsə, kassa imtina edəcək — onda balansı administrator iştirakçının səhifəsində düzəldir.
        </p>
      </HelpSection>

      <HelpSection title="Addım-addım: mükafat vermək">
        <HelpStep n={1}>
          <p>Müştərini tapın və <HelpKey>Mükafat ver</HelpKey> tabını açın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">Proqramın xal qiyməti olan mükafatları; xal çatmayanların yanında nə qədər çatmadığı yazılır. Yuxarıda — müştərinin şəxsi kabinetdə etdiyi sifarişlər: onların xalı artıq silinib, yalnız vermək qalıb.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Mükafatın yanında <HelpKey>Ver</HelpKey> düyməsini basın, müştərinin WhatsApp-ına gələn kodu yazın və <HelpKey>Təsdiqlə və ver</HelpKey> düyməsini basın.</p>
          <HelpCallout kind="see" label="Nə görəcəksiniz">«Verildi» — neçə xal silindi və nə qədər qaldı. Bir mükafatın kodu başqasına keçmir. Kodsuz yalnız administrator verir.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>«1 xal = …» məzənnəsini və kodla qorunmanı administrator <HelpKey>Loyallıq Konstruktoru</HelpKey> səhifəsində, «Kassada xalla ödəniş» və «Kartın qorunması» kartlarında qurur. Məzənnə təyin olunmayıbsa, kassada «Bir hissəsini xalla ödə» işarəsi yoxdur — xallar yalnız mükafatlara gedir.</p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>Bir karta işçilər sutkada beş dəfədən çox xal yaza bilməz — sonra yalnız administrator. Hər əməliyyat kassirin adı ilə yazılır. Telefonla axtarış yalnız müştəri telefonlarını görənlərdə işləyir; qalanları kart və ya QR ilə axtarır. Alışı «Satış», «Menecer» rolları və administrator keçirir; «Dəstək» kassanı yalnız görür.</p>
      </HelpCallout>
    </div>
  )
}
