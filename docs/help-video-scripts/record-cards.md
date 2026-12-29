# Видеоуроки карточек: КП, закупки, клиент: как переснять

Владелец 2026-12-28: карточки собраны заново (тёмная полоса «что сейчас и что нажать»), «пересними ролики отдельным черновиком».

| Ролик | Экран | О чём |
|---|---|---|
| `quotes` | /quotes, /quotes/… | кто открыл КП, вопрос клиента и ответ, товар из каталога, скидка, отправка, страница клиента |
| `procurement` | /procurement/requests, …/… | заявка в работе, предложения поставщиков, сравнение, выбор, заказ, приёмка |
| `procurement-orders` | /procurement/orders, …/… | решение руководителя, отправка поставщику, путь товара, новый срок, приёмка частями |
| `contact-card` | /contacts/… | главное дело клиента, разговор, ответ, оплата, сделка, задача, история |
| `demo-campaigns` | /campaigns, …/… | ролик демонстрации: итоги рассылки и цена клика |

1. Стенд — готовая сборка из артефакта выкладки, своя база и Redis, `NODE_OPTIONS="--require ./scripts/help-video/events-surveys-film-net.cjs"`:
   письма остаются в `FILM_DIR/letters`. Стенду нужны `RESEND_API_KEY` (любой), `EMAIL_FROM_ADDRESS`, `LEADDRIVE_RUNTIME_DIR` и
   `LEADDRIVE_LOG_DIR` вне `/tmp`: без них письмо с PDF не уходит и карточка говорит об этом в кадре.
2. Компания первых трёх выдуманная, «Nümunə Ofis», — `scripts/help-video/cards-film-seed.ts` (`FILM_LANG`, пароль
   `FILM_SEED_PASSWORD`, пишет только на `localhost`). `contact-card` — `events-surveys-film-seed.ts`, потом
   `person-cards-film-seed.ts`, обоим адрес стенда аргументом. `demo-campaigns` — `demo-campaign-film-seed.ts org`, `scripts/seeds/demo-journey-clips.mjs --slug=demo`, `demo-campaign-film-seed.ts letter`
   (своя организация `demo` на стенде). Ролики жмут настоящие кнопки: данные пишутся заново перед каждым дублем.
3. Сценарии — `video/scenarios/record-cards.mjs`; клиента — `person-cards.mjs`, демонстрации — `overrides.mjs`. Репетиция без
   голоса — `TTS_ENGINE=rehearsal`; `not on the screen` и `ran over its voice` в журнале — переснять.
4. Голос: ru и en — `narrate.mjs` (бесплатный), az — урок целиком, `narrate-help-videos.yml`.
5. Доски (`board-view`, `demo-boards`) эта переделка не задела: задача там открывается боковой панелью, а не карточкой `/tasks/…`.
6. Карточка изменилась — её ролик переснимается на всех трёх языках.
7. Мастера опубликованы под версией `20261229-record-cards`; закупки (`procurement`, `procurement-orders`) теперь и на ru, en.

**`procurement-suppliers`** (`/procurement/suppliers`, 2026-12-29) снимается иначе, в GitHub (`record-personnel-lessons.yml`), на торговой компании «Anbar»:
пример — `shelf-film-seed.mjs … buying`, сценарий — `video/scenarios/suppliers.mjs`. О своём поставщике отвечает само приложение, ответ реестра налоговой
о новом даёт сценарий: реестр стоит вне стенда. Окно «Təchizatçı əlavə et» изменилось — урок переснимается на трёх языках.

**`procurement-settings`** («Təsdiq limitləri», 2026-12-29) — там же, пример `shelf-film-seed.mjs … limits`, сценарий `video/scenarios/approval-limits.mjs`. Компания
начинает без правила, роль «Maliyyə» в ней пустая: предупреждение в кадре настоящее. Экран изменился — урок переснимается на трёх языках.
