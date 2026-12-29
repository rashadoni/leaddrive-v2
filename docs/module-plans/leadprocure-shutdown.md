# Leadprocure: как выключить и как вернуть

Решение владельца 2026-12-29: закупки живут в LeadDrive («Təchizat»), от Leadprocure отказываемся. Этот файл — порядок
выключения. **Сам Leadprocure работает, пока владелец отдельно не сказал «выключай».**

## Что есть

| Что | Где |
|---|---|
| Рабочий стенд | dev-бокс, Docker Compose `leadprocure-prod`, 7 контейнеров, папка `infra` чекаута Leadprocure |
| Стенд разработки | там же, проект `infra`: `leadprocure_postgres` и `leadprocure_minio` |
| Код | GitHub, репозиторий `leadprocure` |
| Резервная копия | `/home/rashad/backups/leadprocure-2026-12-29/` на dev-боксе: база, роли, файлы, настройки, `SHA256SUMS` |

В папке копии лежат секреты, права на неё только у владельца. Пробное восстановление базы 2026-12-29: число строк совпало во
всех 66 таблицах.

## Перед выключением

1. Спросить тех, кто входил в последний месяц: на 2026-12-29 это один человек, последний вход — 9 декабря.
2. Сделать свежую копию, если после 2026-12-29 кто-то работал:

```bash
B=/home/rashad/backups/leadprocure-$(date +%F); install -d -m 700 $B
docker compose -p leadprocure-prod ps
```

   Дальше — `pg_dump -Fc` базы, `pg_dumpall --roles-only`, архив тома файлов и `.env.prod`, как в копии от 2026-12-29, и
   `sha256sum * > SHA256SUMS`.
3. Данные в LeadDrive не переносятся: у трёх компаний там девять пробных заказов. Нужен список поставщиков — Excel и импорт в
   «Təchizatçılar».

## Выключить

```bash
docker compose -p leadprocure-prod stop
docker stop leadprocure_postgres leadprocure_minio
```

`stop`, а не `down -v`: тома с базой и файлами остаются. Освободится чуть больше гигабайта памяти. Потом:

- убрать адрес Leadprocure из Cloudflare или поставить с него переход на сайт LeadDrive;
- репозиторий на GitHub перевести в архив (Settings → Archive), не удалять;
- проверить, что остальные стенды бокса живы: `docker ps`.

## Вернуть

```bash
docker start leadprocure_postgres leadprocure_minio
docker compose -p leadprocure-prod start
```

Если томов уже нет: пустой Postgres 16, `roles.sql`, потом `pg_restore` из `leadprocure.dump`; файлы — из `minio.tar.gz`.
Запечатанные цены открываются только ключом из `env.prod` той же копии.

## Через три месяца

Никто не попросил вернуть — по слову владельца удалить тома и образы. Копия остаётся.
