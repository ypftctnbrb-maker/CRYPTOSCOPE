# #128 · Повторная приёмка CVD от 9 декабря

[Поручение владельца](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7541137395) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7541297647) · [Draft PR #129](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/pull/129)

База PR `b5da6ce921f5bd98849afd5e1f4fb7a942697921`. Исходный HEAD этапа `3d970a3c1380ca7f2584e8fd5a21bb5659db2b06`. Проверенное приложение `1d3a40a50ce926ce5ded135ac498872d888bb3e1`. Вторая фиксация содержит доказательства и сценарий RED.

## Какая сборка была доступна

Документированный публичный PREVIEW отдал `b5da6ce921f5bd98849afd5e1f4fb7a942697921` в `preview-sha.txt`. Загруженный JS совпал побайтово с этим коммитом. Его SHA-256 `f754dd95f882de2f34a78082adc8517f030cdb523bf9cd25c672403bc0518274`. Переданный 8 декабря ZIP содержал `ee3233672cf3403ec0086d0e6e9b55daeb3ea34d`. Обе доступные сборки предшествуют исходному HEAD этапа. Ссылка или SHA конкретной вкладки владельца в сообщении отсутствуют. [Документированный PREVIEW](https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site/preview-sha.txt)

## Дефект и исправление

На исходном HEAD в обычном профиле одна доступная сделка дала +3 USD во всех восьми окнах. Каждое окно имело частичное покрытие, а сумма отображалась в главном поле CVD. Красный сценарий проверил именно это поле. Кандидат оставляет там «—» и показывает «частичная сумма +3 USD» с числом сделок и границами в строке статуса. Равенство частичных сумм сохранено, потому что во все восемь окон попала одна сделка.

Кэш хранит исполнения раздельно по активу, типу рынка, площадке, инструменту, источнику, валюте и контрактным параметрам. Период применяется при чтении этих исполнений. Число сделок и границы теперь приходят в интерфейс из одного снимка расчёта. Начало включается, конец исключается. На восьми разных границах подтверждённые окна дали +2, +5, +8, +11, +14, +17, +20 и +23 USD. Обычный профиль после reload при пустой сети показывает «—» без частичной суммы. В отдельном тестовом профиле прежняя контрольная точка восстанавливает частичную сумму в подписи. Переподключение и смена актива проверены с отменой старых запросов. [Сценарий](browser-cvd-windows.cjs)

## История сделок без свечного приближения

| Источник | Документированные возможности и ограничение |
|---|---|
| Bitfinex | Публичный Trades REST принимает границы в мс и сортировку по MTS. Сумма берётся из подписанного количества сделки и цены. Реализация запрашивает максимум четыре страницы по 500. Перегруженная граница или исчерпание бюджета страниц оставляет окно частичным. [Trades REST](https://docs.bitfinex.com/reference/rest-public-trades) |
| OKX | Trades history документирует до трёх месяцев и пагинацию по tradeId или timestamp, с лимитом 20 запросов за две секунды на IP. Исполнения несут сторону и размер; для деривативов требуется спецификация контракта. Это кандидат на backfill после подтверждения прав и непрерывности страниц для нужных пар. [Trades history](https://www.okx.com/docs-v5/en/#rest-api-market-data-get-trades-history) |
| MEXC | Spot Aggregate Trades группирует исполнения одной заявки по цене и времени. `m` означает покупателя-мейкера, то есть продавца-агрессора. Документация показывает поля ID и временные границы, но пример содержит пустые ID. Надёжная дедупликация, порядок и полнота страниц для проекта требуют проверки. [Spot API](https://mexcdevelop.github.io/apidocs/spot_v3_en/#compressed-aggregate-trades-list) |
| Bybit | Recent Public Trades даёт сторону тейкера, время и ID. Для spot выборка ограничена 60 сделками, остальные категории допускают до 1 000. Этот метод не гарантирует недельный охват. [Recent Public Trades](https://bybit-exchange.github.io/docs/v5/market/recent-trade) |
| Hyperliquid | Документированный архив сделок S3 требует оплаты передачи запрашивающей стороной. Возможны пропуски. Для задачи с нулевым бюджетом проверенный бесплатный недельный поток отсутствует. [Historical data](https://hyperliquid.gitbook.io/hyperliquid-docs/historical-data) |

Публичная документация описывает поля и ограничения API. Права на приём, хранение и показ биржевых данных в проекте остаются UNKNOWN. Реальные рыночные запросы не использовались. Правила свечей и закрытый профиль сохраняют существующие условия. [Реестр прав](DATA-LICENSING.md)

## Повтор

```bash
bash scripts/prepare-preview.sh "$red" 3d970a3c1380ca7f2584e8fd5a21bb5659db2b06 --dashboard
CVD_BASELINE=1 PREVIEW_ROOT="$red" node docs/evidence/issue-128/browser-cvd-windows.cjs
bash scripts/prepare-preview.sh "$fixture" 1d3a40a50ce926ce5ded135ac498872d888bb3e1 --dashboard
export PREVIEW_ROOT="$fixture"
node docs/evidence/issue-128/browser-cvd-windows.cjs
BROWSER_ENGINE=webkit node docs/evidence/issue-128/browser-cvd-windows.cjs
node docs/evidence/issue-128/browser-cvd-switch.cjs
node docs/evidence/issue-128/browser-integration.cjs
node tests/browser-asset-catalogue.cjs
node tests/browser-asset-live-values.cjs
node --test --test-reporter=spec tests/behavior-*.mjs tests/behavior-*.cjs tests/project-information.cjs tests/smoke.cjs
python3 docs/evidence/issue-128/cvd-catalogue-oracle.py
```

Node 24.22.3, Chromium 156, WebKit 26.5. Браузерные сценарии полностью перехватывают рыночный транспорт. Код 1 на RED ожидаем. [Сводка](cvd-owner-recheck.json)
