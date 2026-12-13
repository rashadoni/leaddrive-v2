"use client"

/**
 * «Sorğular» — məzuniyyət, xərc, satınalma və başqa sorğular (Azərbaycan dili).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function RequestsHelpAz() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Nəsə istəyən əməkdaş və qərar verən rəhbər" goal="sorğunu göndərmək və qərarı bir yerdə, səbəbi ilə birlikdə görmək">
        Söhbətdə itən «olar?» əvəzinə: nə istənilir, kim baxır, nə qərar verildi.
      </HelpScenario>

      <HelpSection title="Addım-addım: istəmək">
        <HelpStep n={1}>
          <p><HelpKey>Yeni sorğu</HelpKey> basın və növü seçin: məzuniyyət, xərc, satınalma və ya sərbəst sorğu.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Yalnız bu növə lazım olan sahələr açılır.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sahələri doldurun. Xərcə çeki, satınalmaya təklifi əlavə edin — PDF və ya şəkil, 5 fayla qədər.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sağda «Kim təsdiqləyir»: CRM qərar verənləri növə və məbləğə görə özü tapır.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Göndər</HelpKey> basın.</p>
          <HelpCallout kind="see" label="Ekranda görəcəksiniz">Sorğunun öz səhifəsi: kim baxıb, kim gözlənilir, tarixçə. Qərar zəngə gəlir; sual verilsə, elə orada cavab yazırsınız.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Qərar vermək">
        <dl className="rounded-md border p-3">
          <HelpDef term="Təsdiqlə">sorğu növbəti şəxsə keçir; sonuncu sizsinizsə — bağlanır.</HelpDef>
          <HelpDef term="İmtina">səbəb mütləqdir: onu istəyən görür.</HelpDef>
          <HelpDef term="Sual ver">sorğu sizdə qalır, sual göndərənə gedir.</HelpDef>
          <HelpDef term="Geri götür">qərar verilməyibsə, göndərən sorğunu dayandırır.</HelpDef>
        </dl>
        <p className="mt-3">«Məndən gözləyir»in altında «Digər bölmələrdən» — sizin qərarınızı gözləyən müqavilələr, təchizatçı sifarişləri və ödənişlər. Qərar onların öz səhifəsində verilir. Təsdiqlənmiş sorğunu <HelpKey>PDF</HelpKey> kimi açmaq və ya <HelpKey>İmzaya göndər</HelpKey> ilə «İmzalar»a keçirmək olar.</p>
      </HelpSection>

      <HelpCallout kind="tip">Telegram-da əməkdaş botuna qoşulmusunuzsa, sorğu ora da gəlir: <HelpKey>Təsdiqlə</HelpKey>, <HelpKey>İmtina</HelpKey> və <HelpKey>Sual ver</HelpKey> düymələri ilə. Bir gün cavab yoxdursa, CRM xatırladır — üç dəfəyə qədər.</HelpCallout>

      <HelpSection title="Qaydalar (administrator)">
        <p><HelpKey>Sorğu növləri</HelpKey>: hər növdə hansı sahə soruşulur və kim, hansı məbləğdən yuxarı qərar verir. Öz növünüzü də yarada bilərsiniz. «Əməkdaşın rəhbəri» istifadəçi kartındakı «Rəhbəri» sahəsindən götürülür; boşdursa, administratorlar baxır.</p>
        <p className="mt-3">Təsdiqdən sonra xərc Maliyyədə ödəniş tapşırığının qaralaması, satınalma isə Təchizatda sorğu olur — bu bölmələr sizdə varsa. Növün səhifəsində söndürmək olar.</p>
      </HelpSection>

      <HelpCallout kind="warning">Öz sorğusuna heç kim özü qərar vermir. İş günləri Kadr uçotunda aparılan əməkdaş məzuniyyəti orada istəyir — qalıq və tabel oradadır. Təsdiq pul göndərmir.</HelpCallout>

      <HelpCallout kind="security">Sorğunu yalnız göndərən, qərar verənlər və administrator görür. Məzuniyyətdə olanda yerinizə baxan şəxsi «Mən olmayanda kim razılaşdırır»ndə seçin.</HelpCallout>
    </div>
  )
}
