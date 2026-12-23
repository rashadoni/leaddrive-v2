"use client"

/** «Материалы» (/inbox/materials) — help article, written with the page on 2026-12-23. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function InboxMaterialsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за переписку с клиентами" goal="Чтобы план, каталог или видео уходили клиенту одним нажатием, а не искались каждый раз заново">
        <HelpKey>Материалы</HelpKey> — файлы и ссылки, которые компания отправляет клиентам. Их берут сотрудники в переписке и правила автоответов.
      </HelpScenario>

      <HelpSection title="Как добавить файл (администратор)">
        <HelpStep n={1}><p>Нажмите <HelpKey>Добавить материал</HelpKey> или перетащите файл на плитку с плюсом. Подходят картинки, видео, PDF, Word, Excel, PowerPoint до 50 МБ. Слишком тяжёлую картинку CRM уменьшит сама.</p></HelpStep>
        <HelpStep n={2}><p>Видео больше 50 МБ выложите на YouTube и вставьте ссылку: клиент получит название и адрес.</p></HelpStep>
        <HelpStep n={3}><p>Напишите название — клиент видит его как имя файла, и фразу «Когда отправлять?» — по ней файл находят сотрудники.</p></HelpStep>
        <HelpStep n={4}><p>Проверьте «В какие каналы уходит» и нажмите <HelpKey>Сохранить</HelpKey>.</p></HelpStep>
        <HelpCallout kind="tip">Нужен новый каталог вместо старого — откройте материал и нажмите «Заменить файл»: правила, которые его отправляют, сразу возьмут новый.</HelpCallout>
      </HelpSection>

      <HelpSection title="Почему файл не уходит в канал">
        <dl className="rounded-md border p-3">
          <HelpDef term="WhatsApp">Картинка до 5 МБ, видео MP4 (H.264) до 16 МБ, документ до 100 МБ.</HelpDef>
          <HelpDef term="Instagram">Картинка до 8 МБ, видео и PDF до 25 МБ. Другие документы Instagram не принимает.</HelpDef>
          <HelpDef term="Messenger">Картинка до 8 МБ, остальное до 25 МБ.</HelpDef>
          <HelpDef term="Telegram">Картинка до 10 МБ, остальное до 50 МБ.</HelpDef>
          <HelpDef term="Ссылка">Уходит в любой канал: это обычный текст.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Как отправить клиенту">
        <HelpStep n={1}><p>В переписке нажмите <HelpKey>Материалы</HelpKey> под полем ответа и выберите файл. Можно взять несколько: каждый уйдёт отдельным сообщением, текст — с последним.</p></HelpStep>
        <HelpStep n={2}><p>В <HelpKey>Автоответах</HelpKey> откройте правило и добавьте до трёх файлов в «Файлы вместе с ответом»: они уйдут после текста.</p></HelpStep>
        <HelpStep n={3}><p>Чтобы файл отправлял ИИ, включите <HelpKey>ИИ отправляет файлы</HelpKey> в разделе <HelpKey>ИИ-агент</HelpKey>.</p></HelpStep>
        <HelpCallout kind="warning">Любой файл отсюда может уйти клиенту: не кладите внутренние цены и договоры. Если файл из автоответа не дошёл, в переписке это видно красным, и команда получает уведомление.</HelpCallout>
      </HelpSection>
    </div>
  )
}
