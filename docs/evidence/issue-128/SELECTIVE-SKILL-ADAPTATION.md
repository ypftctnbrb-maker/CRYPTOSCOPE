# Выборочная адаптация навыков

Основание — решение владельца от 10 декабря и pickup на `c7cb256d2a6b27458bac3d92e6e2f16aeef52393`. Положения адаптированы по тексту решения. Исходный ZIP в рабочей среде для сравнения отсутствовал. [Решение](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7584681349) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7585793150)

| Требование | Локальные навыки |
| --- | --- |
| `exchange-api-matrix` | `market-data-normalization`, `cryptoscope-debugging` |
| `market-data-semantics` | `market-data-normalization`, `order-flow-analysis`, ранее проверенные `cryptoscope-math` и `market-replay-testing` |
| `cryptoscope-pr-discipline` | `cryptoscope-handoff`, ранее проверенные `patching-bugs` и `differential-review` |
| `mockup-parity` | `cryptoscope-browser-checks` для регрессий утверждённой графики |
| CoinGecko | `financial-data-validation` для существующего разрешённого бесплатного маршрута |

Новых каталогов и сторонних пакетов нет. Четыре кандидата Obra перекрываются локальными навыками диагностики, тестирования и ревью. Из `gh-fix-ci` учтён порядок чтения CI через установленный `gh`, без переноса скрипта или выполнения команд записи. Предметная проверка границ, TLS, прав и публикации включена в локальный handoff без общего пакета `security-best-practices`. Для Playwright переиспользован текущий тест и локальный драйвер, без обёртки с `npx`. Пакет CoinGecko охватывает и маршруты, требующие ключа. Локальное дополнение ограничено существующим бесплатным маршрутом и его условиями. Закреплённые версии, пофайловые хеши проверенных материалов и лицензии сохранены в JSON. [Obra MIT](https://github.com/obra/superpowers/tree/22f0b463e7a5e579904dd6211a520321035526f7) · [OpenAI Apache-2.0 для трёх кандидатов](https://github.com/openai/skills/tree/49f948faa9258a0c61caceaf225e179651397431/skills/.curated) · [CoinGecko MIT для кода навыка](https://github.com/coingecko/skills/tree/84fb359ffd4667aa2a772fe3725e03bc586b7592)

## Проверки

- `python docs/evidence/issue-128/verify-selective-skill-routing.py` на распакованных `AGENTS.md` и `.agents/skills` исходного коммита вернул 1 и 25 недостающих пунктов. Та же проверка в кандидате вернула 0 для шести файлов. Это проверка наличия договорённостей в инструкциях.
- `python docs/evidence/issue-117/validate-skills.py "$PWD" docs/evidence/issue-117/skills-manifest.json` вернул 0, 25 навыков, 56 файлов и 16 локальных ссылок. Новый процесс Codex CLI 0.175.0 увидел все 25, затем принял открытие потока и запуск с явно выбранным `cryptoscope-debugging`. Проба использовала локальный адрес без модельного сервера, поэтому подтверждает обнаружение и принятие вызова. Выполнение модели и использование токенов не измерялись.
- `python docs/evidence/issue-128/verify-skill-checkpoint.py` выполнен на базе и кандидате с кодом 0. Существующие локальные сценарии с навыком дали две попытки против трёх для 429, `1` против `0` по Decimal и один уникальный трейд ETH против двух трейдов прежнего BTC. Результаты на базе уже были такими же. Изменился размер выбранной инструкции диагностики. Замеры времени одной пробы сохранены без вывода об ускорении.
- `node --test tests/behavior-*.mjs tests/behavior-*.cjs tests/project-information.cjs` — 31 успешная проверка. `node tests/smoke.cjs` и `git diff --check` — exit 0. Проверки приложения используют существующие локальные сценарии. Новых live-запросов к биржам на checkpoint не было. Независимый эталон замороженного дизайна в задачу не входил.
- `CHROME_BIN=/usr/bin/chromium NODE_PATH=<provisioned-driver> node tests/browser-market-partial.cjs` — Chromium 156.0.8078.79, exit 0 на 360, 390, 768 и 1440 px. Сценарий проверил каталог, CVD, свечи и переполнение информационных страниц. Для loopback потребовалось разрешение среды после `listen EPERM` при первой попытке. Сверка с исходным макетом не выполнялась.
