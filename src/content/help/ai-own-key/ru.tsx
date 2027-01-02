"use client"

/**
 * Свой ключ Gemini — справочная статья (русский). Только для администраторов:
 * открывается с экрана «Настройки → Ключи ИИ». Владелец 2026-11-23:
 * «лёгкая пошаговая инструкция без воды, как регистрировать ключ».
 * Шаги Google — по docs Google AI Studio (ключ и оплата), прочитаны 2026-11-23.
 */
import { HelpCallout, HelpDef, HelpKey, HelpLink, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function AiOwnKeyHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Администратор организации" goal="Платить Google за ИИ напрямую: подключить свой ключ Gemini">
        По умолчанию ИИ работает на ключе LeadDrive, и делать ничего не нужно. Свой ключ нужен, только если
        вы решили оплачивать Google сами. Понадобятся аккаунт Google компании и банковская карта.
      </HelpScenario>

      <HelpSection title="Что изменится">
        <dl className="rounded-md border p-3">
          <HelpDef term="Пойдёт на вашем ключе">Разговор ИИ в телефонных звонках и голосовой помощник. Счёт за них выставит Google — вам.</HelpDef>
          <HelpDef term="Останется на ключе LeadDrive">Озвучка голосом линии и распознавание речи в звонках — пока вы не подключите свой проект Google Cloud (ниже).</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Шаг за шагом">
        <HelpStep n={1}>
          <p>Откройте <HelpKey>aistudio.google.com/apikey</HelpKey> и войдите в аккаунт Google компании.</p>
          <HelpCallout kind="see" label="Что вы увидите">Страницу с ключами. Новому пользователю Google сам создаёт проект и первый ключ после согласия с условиями.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если ключа в списке нет, нажмите <HelpKey>Create API key</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Новый ключ в списке.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Включите оплату: в строке проекта, в столбце <HelpKey>Billing Tier</HelpKey>, нажмите <HelpKey>Set up billing</HelpKey>. Укажите страну и карту и внесите предоплату (от 5 долларов).</p>
          <HelpCallout kind="see" label="Что вы увидите">Проект перешёл с бесплатного уровня на платный. На бесплатном уровне лимиты малы — для звонков нужен платный.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Скопируйте ключ целиком.</p>
        </HelpStep>
        <HelpStep n={5}>
          <p>В CRM откройте <HelpKey>Настройки</HelpKey> → <HelpKey>Ключи ИИ</HelpKey>. На карточке Gemini нажмите <HelpKey>Поставить свой</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Поле «Ключ Gemini».</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>Вставьте ключ и нажмите <HelpKey>Проверить и сохранить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">В строке Gemini — «Ваш ключ» и его последние 4 знака. Если Google ключ не принял, CRM скажет об этом и ничего не сохранит.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Голос в звонках — на вашем проекте Google Cloud">
        <p>Им нужен не ключ-строка, а файл сервисного аккаунта из вашего проекта Google Cloud. Он ставится на той же странице под шагом «Говорит», плашка <HelpKey>Google Cloud</HelpKey>.</p>
        <HelpStep n={1}>
          <p>Откройте <HelpLink href="https://console.cloud.google.com/">console.cloud.google.com</HelpLink>, вверху выберите проект компании (или создайте новый) и включите в нём оплату.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Включите в проекте два API — на странице каждого кнопка <HelpKey>Enable</HelpKey>: <HelpLink href="https://console.cloud.google.com/apis/library/speech.googleapis.com">Cloud Speech-to-Text API</HelpLink> (распознавание речи) и <HelpLink href="https://console.cloud.google.com/apis/library/aiplatform.googleapis.com">Agent Platform API</HelpLink> (озвучка; прежнее название — Vertex AI API).</p>
        </HelpStep>
        <HelpStep n={3}>
          <p>Откройте <HelpLink href="https://console.cloud.google.com/iam-admin/serviceaccounts">IAM &amp; Admin → Service Accounts</HelpLink> и нажмите <HelpKey>Create service account</HelpKey>. На шаге с ролями дайте аккаунту две: <HelpKey>Cloud Speech Client</HelpKey> и <HelpKey>Agent Platform User</HelpKey> (прежнее название — Vertex AI User). Других ролей не давайте.</p>
        </HelpStep>
        <HelpStep n={4}>
          <p>В созданном аккаунте: <HelpKey>Keys</HelpKey> → <HelpKey>Add key</HelpKey> → <HelpKey>Create new key</HelpKey> → <HelpKey>JSON</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Браузер скачает файл .json. Это и есть ключ: храните его как пароль.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>В CRM у <HelpKey>Google Cloud</HelpKey> нажмите <HelpKey>Поставить свой</HelpKey>, откройте файл в текстовом редакторе, вставьте его содержимое целиком и нажмите <HelpKey>Проверить и сохранить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">В строке — «Ваш ключ» и название проекта. Если Google файл не принял, CRM скажет об этом и ничего не сохранит.</HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning" label="Важно">Озвучку голосом линии на ваш проект переключает LeadDrive — напишите нам, когда файл сохранён.</HelpCallout>
      </HelpSection>

      <HelpSection title="Звонки на линию заказов: ключ OpenRouter">
        <p>Один ключ OpenRouter оплачивает два шага звонка: «Слышит» и «Отвечает». Он нужен, только если у вас есть телефонная линия заказов.</p>
        <HelpStep n={1}><p>Откройте <HelpLink href="https://openrouter.ai/settings/keys">openrouter.ai/settings/keys</HelpLink>, войдите и создайте ключ. На счёте OpenRouter должны быть деньги.</p></HelpStep>
        <HelpStep n={2}><p>В CRM на странице <HelpKey>Ключи ИИ</HelpKey> у <HelpKey>OpenRouter</HelpKey> нажмите <HelpKey>Поставить свой</HelpKey>, вставьте ключ и нажмите <HelpKey>Проверить и сохранить</HelpKey>.</p></HelpStep>
        <HelpCallout kind="tip" label="Важно">Если деньги на счёте кончатся, звонок не оборвётся: он пройдёт на ключе LeadDrive.</HelpCallout>
      </HelpSection>

      <HelpSection title="Как проверить, что работает">
        <p>На карточке стоит зелёная пометка «Ваш ключ», последние знаки ключа и день проверки. Счёт за работу теперь выставляет вам сам сервис.</p>
      </HelpSection>

      <HelpSection title="Вернуть как было">
        <p>На карточке нажмите <HelpKey>Убрать свой ключ</HelpKey>. Сервис снова работает на ключе LeadDrive.</p>
      </HelpSection>

      <HelpCallout kind="warning" label="Важно">
        Если Google отклонит ваш ключ во время звонка (например, на счёте кончились деньги), звонок не оборвётся: он пройдёт на ключе LeadDrive и попадёт в расход на ключе LeadDrive.
      </HelpCallout>
      <HelpCallout kind="security" label="Безопасность">
        Ключ хранится зашифрованным. На экране видны только его последние 4 знака, и только администраторам.
      </HelpCallout>
    </div>
  )
}
