# CVD по сопоставимым источникам и Binance spot

Доработка первого этапа #128 в черновике #129. База `3b8463da19915db229ad7560b5d5478ce8534ab4`. Графики, выбор биржи и каталог используют прежние адаптеры. Binance добавлен только для CVD на проверенных соответствиях Bitcoin/BTCUSDT и Ethereum/ETHUSDT.

## Расчёт и охват

- Одна серия на валюту котировки и тип рынка. Сопоставимые потоки суммируются в своей серии. USD, USDT и другие валюты остаются раздельными. Сделки другого рынка и инструмента исключены. Покупки, продажи, общий денежный объём, доли и разница считаются из данных агрессора. Доли появляются при ненулевом объёме.
- В ряду Binance используются только закрытые UTC-минуты. Buy равен `takerBuyQuoteVolume`, Sell равен `totalQuoteVolume − Buy`. Ряды других доступных бирж в той же серии ограничены теми же границами. Ряды без Binance используют скользящее окно `[start,end)` с миллисекундными границами.
- Первичный показатель открывается при подтверждённом покрытии всех кандидатов серии. Частичные суммы подписаны отдельно. Явная нулевая выборка и отсутствие данных дают разные состояния. Сводка показывает число источников и сделок, а сведения по каждому источнику доступны через атрибут title.
- История Binance загружается максимум по 1000 минут за запрос. Минуты кэшируются в памяти до семи дней. При изменении окна или инструмента предыдущие запросы отменяются. На 429 и 451 новый запрос откладывается на том же хосте согласно существующему REST-контроллеру. Binance WS отсутствует.
- При явно включённом локальном архиве проверенные дневные строки пополняют пропуски, а REST покрывает остальные минуты. Отсутствие дня или нарушения целостности оставляют его на REST. При повторном чтении минуты архив и REST не складываются. Timestamp spot-архива с 2025 года переводится из микросекунд.
- Полнота по всем подключённым площадкам зависит от доступной истории каждой площадки. Отсутствующие данные уменьшают покрытие. Остальные биржи сохраняют свои существующие ограничения по историческим сделкам.

## Запущено

- RED на базе. Тест сопоставимых окон остановился на первом периоде с `partial` вместо `complete`, код 1. GREEN, 6 сценариев в `tests/behavior-binance-cvd.mjs`, код 0. Отдельный запуск 19 файлов `tests/behavior-*.mjs` и статический smoke прошли.
- Chromium 156, обычные профили 390 и 1920 px, сетевые ответы синтетические. Ряд USDT суммировал Binance и синтетический сопоставимый поток Bitfinex. Независимый ряд USD сохранил своё значение. Все восемь кнопок, числа и доли, переход BTC → ETH → DOGE, reload, 429/451, отсутствие горизонтального переполнения и отсутствие запросов Binance в штатном профиле прошли. Также прошли шесть сценариев старого Chromium-прогона по границам, неполному охвату и reload.
- Реальный Binance, HTTPS с обычным TLS, без сохранения исходных сделок. Для BTCUSDT и ETHUSDT отдельно сверена закрытая минута 2026-12-08 23:59 UTC. REST-свеча, Decimal по aggTrades и суточный ZIP после проверки официальной SHA-256 совпали по buy/sell. BTC: 804 агрегата и 2043 исполнения. ETH: 393 агрегата и 1074 исполнения. Все три хоста ответили с `Access-Control-Allow-Origin: *` на этих запросах.
- Реальный BTCUSDT, 10 080 непрерывных минут, все восемь окон прошли проверку JS против Decimal. Последняя закрытая граница 2026-12-09 10:31 UTC, отставание 28 секунд на момент замера. Реальные данные остальных площадок в этой проверке не охватывались.

## Прочитано

[Binance Spot REST API](https://github.com/binance/binance-spot-api-docs/blob/master/rest-api.md), [доступные market-data endpoints](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md), [форматы и контрольные суммы Binance Public Data](https://github.com/binance/binance-public-data), [страница условий Binance](https://www.binance.com/en/terms). Лимиты запросов различаются по маршруту, TLS и CORS не подтверждают права на хранение или показ.

## Остаётся открытым

Право длительного хранения и публичного отображения Binance не подтверждено. Штатный профиль не запрашивает данные Binance. Режим проверки включается только в локальной копии на loopback или зарезервированном тестовом домене. Для локального доступа к реальным данным требуется разрешение на соответствующее использование. Отдельно остаётся непроверенной одновременная полнота реальных данных шести площадок. WebKit потребовал системных библиотек, поэтому результаты браузерной приёмки здесь относятся к Chromium.

## Воспроизведение

```sh
node --test tests/behavior-binance-cvd.mjs
PREVIEW_ROOT="$PWD" node docs/evidence/issue-128/browser-cvd-multisource.cjs
PREVIEW_ROOT="$PWD" node docs/evidence/issue-128/browser-cvd-windows.cjs
python docs/evidence/issue-128/verify-binance-spot.py BTCUSDT 1796774340000
python docs/evidence/issue-128/verify-binance-spot.py ETHUSDT 1796774340000
python docs/evidence/issue-128/verify-binance-spot.py --windows BTCUSDT
```

Два браузерных сценария перехватывают сеть. Последние три команды читают публичные маршруты Binance и выводят результаты сверки. Для явно разрешённого локального архива команда `verify-binance-spot.py --archive-day BTCUSDT YYYY-MM-DD` проверяет ZIP и пишет CSV-строки как JSON в stdout. Локальная страница с атрибутами `data-binance-cvd-review` и `data-binance-cvd-local-archive` ожидает их под именем `binance-cvd-archive/BTCUSDT-1m-YYYY-MM-DD.json`. Этого файла нет в артефакте.

## 23.12.2026 · owner-only direct spot data

Base `25f1366ce9124ac9729eb532332b1c433bd4b4e9`. This is a private, non-monetized research preview, not a public feed. The maintainer clarification on [Binance public-data #502](https://github.com/binance/binance-public-data/issues/502) (07.12, alplabin) distinguishes live REST/WS and archive, supports own-account collection/use subject to the [API Market Data Terms](https://www.binance.com/en/about-legal/terms-market-data). Official linked v1.0 terms (04.12) cover non-commercial research. Enable only the direct public spot REST endpoint in owner-only mode, no raw relay, persistent data storage, trading, public redistribution, or public-profile rights change. The revised [Vision archive terms](https://github.com/binance/binance-public-data/blob/master/TERMS_AND_CONDITIONS.md) (21.12, v1.1) are separate and do not authorize live API use. Archive not enabled; direct archive response lacked CORS permission. Store only bounded session data. Explicit 403/451 is terminal for the owner request, with no alternate host.

Live observations 23.12 UTC: `exchangeInfo?permissions=SPOT` returned 531 active native ASCII USDT spot markets with exact base/symbol match; `ticker/price` returned positive quotes for all 531. `klines?symbol=BTCUSDT&interval=1m&limit=5` returned HTTP 200 / Access-Control-Allow-Origin: *. Existing adapter + existing `windowCvd` confirmed closed UTC 5, 15, 30, 60, 240, 360, 1440 and 10080 minute windows (covered respectively 300000, 900000, 1800000, 3600000, 14400000, 21600000, 86400000 and 604800000 ms), only BTCUSDT was live-tested on all eight. Quote turnover fields, not price direction. Binance derivatives remain disabled (previous HTTP 451); Bybit spot probe HTTP 403; Bitfinex spot probe HTTP 200 without CORS allow-origin. OKX §9.4 and MEXC §17(e) restrict the proposed use; no new gates opened. No server raw-data paths. Other same-ticker native IDs remain separate unless previously verified cross-venue. No browser runtime acceptance claimed.

Targeted fixture check: `node --test tests/behavior-owner-cvd.mjs tests/behavior-owner-native-prices.mjs tests/behavior-binance-cvd.mjs tests/behavior-preview-market.mjs tests/behavior-cvd-progressive.mjs tests/behavior-asset-catalogue.mjs` — exit 0, 42 passed. `git diff --check` exit 0.
