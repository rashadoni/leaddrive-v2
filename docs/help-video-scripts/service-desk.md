# Видеоуроки «Dəstək» (Service Desk): как переснять

Владелец 2026-12-27: «Сниму уроки по тикетам, жалобам, срокам и порталу на трёх языках». Шесть роликов, az / ru / en.

| Ролик | Экран | О чём |
|---|---|---|
| `tickets` | /tickets | кто ждёт дольше всех, обещанный срок, полки, полоса времени, «Götür», список и доска, новое обращение |
| `ticket-detail` | /tickets/… | путь обращения, переписка, кто занимается, Da Vinci, ответ, заметка коллегам, частые шаги, решено |
| `complaints` | /complaints, /complaints/new | полки по риску, три вопроса новой жалобы, решено или руководителю, таблица и Excel |
| `sla-policies` | /settings/sla-policies | плитки сроков с примером, что будет при опоздании, рабочие часы |
| `skill-routing` | /support/skill-routing, /support/agent-desktop | кому уйдёт обращение, кто что знает, очередь одной кнопкой, перерыв, рабочее место |
| `knowledge-base` | /knowledge-base, /settings/portal-users, /portal | публикация статьи, доступ клиенту, готовый ответ, одно поле, оценка лицами |

Сняты на новом виде (макет `docs/mockups/service-desk`): прежние тексты и дубли к этому экрану не подходят.

1. Стенд — готовая сборка из артефакта выкладки, своя база и Redis, `NODE_OPTIONS="--require ./scripts/help-video/service-desk-film-net.cjs"`:
   письма остаются на стенде, ответы ИИ написаны в этом файле.
2. Магазин выдуманный — `scripts/help-video/service-desk-film-seed.ts` (`FILM_LANG`, пароль `FILM_SEED_PASSWORD`, пишет только на
   `localhost`). Ролики жмут настоящие кнопки, поэтому перед каждым магазин пишется заново, а сервер перезапускается.
3. Сценарии — `video/scenarios/service-desk.mjs`. Репетиция без голоса — `TTS_ENGINE=rehearsal`.
4. Голос: ru и en — `narrate.mjs` (бесплатный), az — урок целиком: `narrate.mjs --lessons az …` → `gemini-voice.mjs` →
   `split-narration.py` → `narrate.mjs --take … az …`.
5. Вход в портал — пять раз в минуту на человека: два дубля `knowledge-base` подряд быстрее не снимать.
6. Экран раздела изменился — его ролик переснимается на всех трёх языках.
