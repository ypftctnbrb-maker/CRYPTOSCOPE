# Подготовка навыков Math и QA · #117

База PREVIEW v48 `a7e113c5355e9af6bc294ec83547d306a679d4c1` из Draft #116. Рабочая ветка `codex/issue-117-math-skills` поверх `codex/issue-115-chart-tools`. [Задача #117](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/117) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/117#issuecomment-7417250725).

## Установлено и проверено

- **25 навыков в проектной `.agents/skills`.** Восстановлены 11 ранее подготовленных навыков и четыре из #98. Девять проектных руководств восстановлены побайтово, шесть сторонних обновлены как локальные адаптации прежних навыков. Добавлены десять направлений, включая statsmodels, point-in-time, оценку бэктестов, обработку свечей, микроструктуру и защитное QA. Для всех есть `SKILL.md` с валидным frontmatter. 16 адаптаций содержат локальную проверочную памятку и закреплённые ссылки на просмотренные материалы. [Манифест с лицензиями, URL, SHA, версиями и хешами](skills-manifest.json) · [Проверка файлов](inventory-green.json)
- **Зафиксированы 112 файлов источников и 18 Python-скриптов.** Проверены точные коммиты, дерево с `SKILL.md` и references, лицензии, зависимости и структура скриптов. Исполняемые upstream-скрипты, плагины и установщики не входят в проектный набор. Хеши оригиналов и хеши установленных адаптаций записаны отдельно. [Статический аудит](source-audit.json)
- **Проверены зависимости.** Для офлайн-пробы statsmodels 0.14.6 и patsy 1.0.2 установлены в отдельный временный каталог из PyPI-колёс с проверкой SHA-256. Проверены версии девяти пакетов обязательной цепочки, а в ответах PyPI по конкретным версиям списки advisories пусты. Это охват PyPI, а не гарантия отсутствия уязвимостей. В существующем venv фактически импортированы Polars 1.36.1, SymPy 1.14.0 и TA-Lib 0.6.8. Node использовал fast-check 4.7.0 и decimal.js 10.6.0. [Цепочка версий](dependency-closure.json) · [PyPI](dependency-advisories.json) · [Колёса](wheels.json)

## Обнаружение и применение

**Нативно не подтверждено.** На базе в дереве Git было 0 навыков. `codex app-server generate-json-schema` вернул 0, схема включает `skills/list`. CLI 0.172.0-alpha.2 до и после восстановления завершился с кодом 1 и `Read-only file system (os error 30)`, ещё до ответа на `initialize` / `skills/list`. В логе также есть предупреждение о PATH aliases. Оно не устанавливает точный путь основной ошибки. Для диагностики использовали только документированные команды и отдельные пути журнала и SQLite в рабочей среде. [База](native-base.json) · [После установки](native-installed.json) · [Исходное наблюдение #98](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/98#issuecomment-7226693911)

**Ручное применение.** Прочитанные `SKILL.md` и релевантные памятки применены к 24 навыкам в проверках с фиксированными входами. Навык дизайна прочитан при проверке границ изменения. [Перечень навыков и результатов](application.json)

- RED у намеренно неверной формулы CVD обнаружен Python-оракулом, exit 1. GREEN сверил 180 наборов с Decimal на 60 знаках и выполнил ещё 180 запусков свойства replay на fast-check. Проверены точный ноль, пропуск, повтор, конфликтующий дубликат, одинаковое время и перестановка. Фикстуры адаптеров подтвердили валюты OI, знак funding и различие отсутствия и нуля. [RED](market-red.log) · [GREEN](market-green.log)
- Polars сверил пять отсечек с независимым Python-фильтром. Исправление с поздним временем доступности не попало в прежний набор, null сохранён. SymPy сверил точный контрактный коэффициент `391/6750`. Statsmodels OLS совпал с NumPy на 53 обучающих наблюдениях после исключения трёх пересекающихся целевых окон. Изменения в 28 отложенных наблюдениях не изменили коэффициенты. Это синтетическая проверка утечки времени и вычислений. [Polars и SymPy](polars.log) · [Statsmodels](statsmodels.log)
- Chromium на 320, 390, 430 и 1920 px прошёл локальные REST/WS-фикстуры восьми прежних ТФ и 1М, отмены, истории и текущих свечей. Node smoke и выбранные регрессии прошли с кодом 0. Все 940 файлов публичной сборки совпали с базой побайтно. [Chromium](browser-regression.log) · [Node](regression.log) · [Сборка](packaging.log)

## Исключено

- Оригинал `quantskills/skill-quant-research` под GPL-3.0-only сохранён только отдельным пакетом для ознакомления в рабочей среде. Он не является исполняемой частью проекта и не входит в публичную сборку. Если понадобится распространение оригинала, его можно передавать отдельно с исходником и условиями GPL. Использование локального независимого навыка `quant-research-validation` проверено на синтетических данных.
- Оригинальные автоматизированные процедуры воспроизведения уязвимостей и исполнения upstream-команд из Trail of Bits оставлены за пределами набора. Первичный `patching-bugs` найден у Trail of Bits, установлена локальная версия для проверяемых исправлений корректности. Для differential и variant review сохранены сравнение изменений и проверка инвариантов своими фикстурами.
- Руководства с API-ключами и обязательной установкой внешних пакетов, торговое исполнение, смешивание рядов разных площадок, искусственное заполнение пропусков и дублирующее руководство walk-forward исключены. Artheras и agiprolabs применены как документация для офлайн-проверок. Все конкретные исключения отмечены в [application.json](application.json).

## Повторить проверки

Подставить путь к провизированному Math venv и установленные локальные каталоги. Для чистой среды колёса фиксируются [requirements-qa.txt](requirements-qa.txt), без глобальной установки. Скрипты в этой папке принадлежат CRYPTOSCOPE и используют только синтетические входы.

```bash
audit=docs/evidence/issue-117
baseline=$(mktemp -d)
git archive a7e113c5355e9af6bc294ec83547d306a679d4c1 | tar -xf - -C "$baseline"
python3 "$audit/validate-skills.py" "$baseline" "$audit/skills-manifest.json"
python3 "$audit/validate-skills.py" "$PWD" "$audit/skills-manifest.json"
python3 "$audit/native-discovery.py" "$PWD" "$(mktemp -d)"
export NODE_PATH=/path/to/reviewed-js/node_modules
scratch=$(mktemp -d)
node "$audit/market-fixtures.mjs" --prepare "$scratch/input.json"
python3 "$audit/cvd-oracle.py" < "$scratch/input.json" > "$scratch/expected.json"
node "$audit/market-fixtures.mjs" "$scratch/expected.json" --negative-control
node "$audit/market-fixtures.mjs" "$scratch/expected.json"
/path/to/math-venv/bin/python "$audit/timeseries-fixtures.py" availability
PYTHONPATH=/path/to/stats-deps PYTHONNOUSERSITE=1 python3 "$audit/timeseries-fixtures.py" regression
node tests/smoke.cjs
node --test tests/project-information.cjs tests/behavior-instrument-cvd.mjs tests/behavior-numeric-cvd.mjs tests/behavior-okx-market.mjs tests/behavior-candle-history.mjs
bash scripts/prepare-preview.sh "$scratch/local-preview" a7e113c5355e9af6bc294ec83547d306a679d4c1 --dashboard
PREVIEW_ROOT="$scratch/local-preview" NODE_PATH=/path/to/playwright/node_modules node tests/browser-candle-history.cjs
```

Ожидаемые коды 1 относятся к проверке инвентаря базового SHA, отрицательной пробе CVD и блокированному нативному обнаружению в текущей среде. Остальные перечисленные проверки вернули 0. В экспериментальных задачах использовано 0 рыночных и модельных API-запросов. Функциональная реализация и публикация не входили в этот этап.
