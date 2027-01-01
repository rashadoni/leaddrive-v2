"use client"

/** «Rollar və giriş» — help article (ru): what a role is made of, how to change one and how to make your own. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function RolesHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы администратор организации" goal="Дать каждому сотруднику ровно то, что нужно для его работы">
        Страница открывается через <HelpKey>Настройки</HelpKey> → <HelpKey>Роли и разрешения</HelpKey>. У каждого человека одна роль.
      </HelpScenario>

      <HelpSection title="Что есть на странице">
        <p>Сверху плитки ролей: готовые и созданные вашей компанией, с числом людей. Нажмите роль, и ниже откроется всё, что ей можно. Рядом видно, каким станет меню этого человека.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Нет">раздела для этой роли нет.</HelpDef>
          <HelpDef term="Смотрит">только читает.</HelpDef>
          <HelpDef term="Меняет">добавляет и меняет, но не удаляет.</HelpDef>
          <HelpDef term="Всё">ещё и удаляет.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Изменить роль">
        <HelpStep n={1}>Нажмите плитку роли.</HelpStep>
        <HelpStep n={2}>В каждом разделе нажмите уровень. Кнопки вверху блока меняют его целиком.</HelpStep>
        <HelpStep n={3}>Ниже выберите, чьи записи видит роль: свои, своей команды или всей компании, и что скрыть: телефоны, почту, суммы сделок, VÖEN.</HelpStep>
        <HelpStep n={4}>Нажмите «Сохранить». До этого ничего не меняется, а «Вернуть как было» убирает нажатое.</HelpStep>
      </HelpSection>

      <HelpSection title="Создать свою роль">
        <HelpStep n={1}>Нажмите «Новая роль» и выберите образец: кассир, юрист, логист, аналитик, стажёр, чистый лист или любая готовая роль.</HelpStep>
        <HelpStep n={2}>Напишите название и нажмите «Создать роль».</HelpStep>
        <HelpStep n={3}>Поправьте уровни и нажмите «Кому дать эту роль». Человек выйдет из программы и войдёт заново.</HelpStep>
        <HelpCallout kind="warning">Роль администратора изменить нельзя, и настройки компании открыты только ей. Свою роль можно удалить, когда на ней никого нет.</HelpCallout>
        <HelpCallout kind="tip">Склад и бухгалтерия у кладовщика и бухгалтера настраиваются в «Бухгалтерия → Кто что делает». Раздел у одного человека можно скрыть в его карточке в «Пользователях».</HelpCallout>
      </HelpSection>
    </div>
  )
}
