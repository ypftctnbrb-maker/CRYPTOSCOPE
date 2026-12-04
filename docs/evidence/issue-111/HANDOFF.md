# История свечей · #111

База v43 `dcf3908c379daf8d4c9a479efcaaba4f346aa65b` из [Draft #110](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/pull/110). Ветка `codex/issue-111-history`, основание Draft PR `codex/issue-109-logo-coverage`. [Задача #111](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/111) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/111#issuecomment-7410187286).

## Что запущено

- [RED](live-red.jsonl) — 5 публичных REST-запросов через curl с HTTPS и теми же рынками и интервалами, которые выбирала база. Повторяющийся запрос 5m к одной паре выполнен один раз, а затем реальные ответы переданы в прежнюю агрегацию для каждого из восьми ТФ. На всех площадках в базе у 6h 0 закрытых свечей, у 1d и 1w 0 свечей. У 4h была лишь 1 закрытая свеча.
- [GREEN](live-green.jsonl) — 40 выборок по 8 ТФ и 5 активным спотовым контрактам, дополнительно по одной странице 5m на каждую площадку. Все запросы вернули HTTP 200 и ненулевую историю за запрошенный интервал. Следующая страница содержала 100–121 действительно более раннюю свечу на каждой площадке. [Первичная проверка](live-preliminary.jsonl) выявила начало недели Hyperliquid в четверг. График формирует недельный OHLCV из реальных дневных свечей этой площадки с понедельником 00:00 UTC. 6h на MEXC и Hyperliquid и 4h на Bitfinex используют 1h с проверкой полной последовательности.
- [Матрица](contract-matrix.tsv) содержит 8000 строк сопоставления. Каждый из 1000 активов имеет спотовую привязку в каталогах для восьми ТФ. 953 строки у первичной площадки используют агрегацию, для 7047 есть родной интервал. Поля описывают статическую привязку, возможные альтернативы и свежесть каталога. Это не проверка 8000 живых рынков.
- [Chromium c REST/WS-фикстурами](browser-history.log) проверил выбранный интервал, быстрые смены актива и ТФ, отмену запросов, закрытие потока, same-source backfill, прокрутку влево, HTTP 429 с `Retry-After: 180`, пропуск, дубликат, неправильный OHLCV и обновление текущей недельной свечи. Ошибок JS 0. Лог консоли сохраняет ожидаемые статусы фикстур 503 и 429. Скриншоты графика — [320](screens/weekly-320.png), [390](screens/weekly-390.png), [430](screens/weekly-430.png), [1920](screens/weekly-1920.png) px. [Регрессия каталога](browser-regression.log) охватывает 1000 активов, переключение тем, сферу, логотипы, CVD и существующий резервный источник.
- На опубликованной версии первым прогоном Chromium загрузил 120 реальных недельных свечей OKX BTC-USDT на ширине 390 px. По старому порту 8443 [OKX отправил уведомление 64010](okx-ws-8443-red.jsonl) с требованием перейти на порт 443. Подключение 443 [вернуло текущую недельную свечу](okx-ws-443-green.jsonl), TLS проверен. При повторных обрывах задержка нарастает и сбрасывается после валидных данных потока.
- В ветке прежние CSS, разметка интерфейса, сфера, темы, данные каталога и логотипы совпадают с базой. В HTML обновлён разрешённый WSS endpoint OKX на порту 443. Глубина видна в статусе, фактические интервалы, символ, источник, число свечей и пропуски доступны в атрибутах графика. История при восстановлении соединения пополняется с той же пары и биржи.

## Что прочитано

[Bybit REST](https://bybit-exchange.github.io/docs/v5/market/kline) · [Bybit WebSocket](https://bybit-exchange.github.io/docs/v5/websocket/public/kline) · [OKX](https://www.okx.com/docs-v5/en/) · [Bitfinex REST](https://docs.bitfinex.com/reference/rest-public-candles) · [Bitfinex WebSocket](https://docs.bitfinex.com/reference/ws-public-candles) · [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) · [MEXC Spot](https://mexcdevelop.github.io/apidocs/spot_v3_en/).

## Границы проверки

Из Origin PREVIEW REST-тесты получили заголовки CORS Bybit, OKX и Hyperliquid. В ответах Bitfinex и MEXC для проверенных пар разрешающего заголовка не было. При сетевом отказе REST Bitfinex пробует ограниченный снимок той же пары в WebSocket. Если REST недоступен и источник с историей не найден, интерфейс ждёт живую свечу и указывает ограничение глубины. История из другого источника с уже загруженной серией не объединяется. Тесты с фикстурами не подтверждают доступность WebSocket всех площадок на физическом устройстве. Физический Safari не проверялся.

## Воспроизведение

```bash
git worktree add --detach /tmp/cryptoscope-base-111 dcf3908c379daf8d4c9a479efcaaba4f346aa65b
node docs/evidence/issue-111/probe.mjs /tmp/cryptoscope-base-111 red
node docs/evidence/issue-111/probe.mjs "$PWD" green
node scripts/history-coverage.mjs | cmp - docs/evidence/issue-111/contract-matrix.tsv
node tests/smoke.cjs
node --test tests/behavior-*.mjs tests/project-information.cjs
bash scripts/prepare-preview.sh /tmp/cryptoscope-preview-111 "$(git rev-parse HEAD)" --dashboard
PREVIEW_ROOT=/tmp/cryptoscope-preview-111 CHROME_BIN=/usr/bin/chromium NODE_PATH=/path/to/playwright/node_modules node tests/browser-candle-history.cjs
PREVIEW_ROOT=/tmp/cryptoscope-preview-111 CHROME_BIN=/usr/bin/chromium NODE_PATH=/path/to/playwright/node_modules node tests/browser-asset-catalogue.cjs
```

В успешном прогоне эти проверки вышли с кодом 0. RED воспроизводит отсутствующие данные по полям `rows` и `historical` в журнале. Точный SHA сборки в `preview-sha.txt`, подтверждение публикации и ссылка на HEAD в Draft PR и комментарии к задаче.
