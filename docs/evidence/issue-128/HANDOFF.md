# CRYPTOSCOPE #128 · Рыночные данные

**База** `b5da6ce921f5bd98849afd5e1f4fb7a942697921`, PREVIEW v55 и Draft #127. **Проверенный код** `9032b37ca6dcccc69717fcd4dda549d452948eef`. В последующем коммите того же черновика содержатся материалы проверки. [Поручение](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128) · [Pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7440934928) · [Draft #129](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/pull/129)

## RED на опубликованной v55

- В Chromium при 390 и 1920 px прямой запрос капитализации BTC завершился сетевой ошибкой. Виджет показал `1,2035 трлн USD` со статусом «Устарело», цена при этом была свежей. Прямой HTTPS-запрос из среды с тем же Origin вернул свежий ответ CoinGecko. Сетевой ответ из среды и фактическое поведение браузера измерялись отдельно. [Браузерные наблюдения](baseline-cap-browser.jsonl)
- Пять идентификаторов каталога отличались от идентификаторов API CoinGecko. Для XRP, ATOM, APT, DGB и HIVE старый запрос не дал совпадающую запись. В сборке применена уже проверенная таблица соответствий из сборщика каталога.
- История DRIFT/USDT на 15 мин вернула код квоты Bybit `10006` в ответе HTTP 200. Старый адаптер распознал ошибку API, а общий сетевой слой не видел её как ограничение частоты. [HTTP наблюдения](routes.tsv.gz)
- В Chromium три введённых разрыва WebSocket после получения 12 свечей оставляли v55 на исходной серии. Проверенный код переключился на резерв и показал ровно две свечи с отдельным OHLCV. [Сценарий](browser-fallback.cjs) · [GREEN](verified-fallback.jsonl)
- Базовый браузерный тест показал смещение графика на 22,1875 px, когда сообщение об исчерпании глубины истории занимало дополнительную строку. В выполненном локальном повторе число свечей и дата начала остались на прежнем месте, а пояснение об исчерпанной глубине перенесено в подсказку статуса. Стили графика, сферы и темы не менялись.

## GREEN в точной локальной сборке

- В Chromium и WebKit при 390 и 1920 px локальный Worker получил свежую капитализацию BTC по реальному HTTPS. Возраст значения определён по времени источника. Браузерный тест намеренно воспроизвёл отказ прямого запроса. Цена, капитализация, их метки и позиция прокрутки сохранили геометрию. В проверке использован локально исполняемый Worker с перехватом запросов к тестовому origin. [Chromium](verified-worker-chromium.jsonl) · [WebKit](verified-worker-webkit.jsonl)
- В проверяемом пакете 936 объектов. Все байты Worker совпали с локальным манифестом. Браузеры проверили исходную v55 через действующий публичный HTTPS. У новой сборки публичной ссылки нет. Физический Safari в этой среде недоступен. [Байты пакета](exact-bytes.json)
- Сто синтетических отключений восстановили подписки. Тест контролировал, что общие сокеты закрываются, удаляются обработчики и отменяется heartbeat. Проверены разделение потребителей пакетного запроса, прерывание, повторное получение цены, ожидание квоты HTTP, коды Bybit `10006` и OKX `50011`, ограничение размера ответа и допустимых параметров. Реальные окна наблюдения WebSocket приведены отдельно. [Тесты транспорта](../../../tests/behavior-market-transport.mjs) · [Worker](../../../tests/behavior-preview-market.mjs)
- Для BTC на 5 мин прогон пагинации через Worker расширил непрерывный хвост закрытых свечей со 119 до 959 на обоих выбранных источниках. На месячном графике Bitfinex доступны 167 последовательных закрытых свечей. Этого достаточно для исходных настроек Bollinger Bands, RSI и MACD, а SMA 200, EMA 200 и ADX остаются без полного прогрева. Покрытие первой страницы всех активов указывает верхнюю оценку числа закрытых свечей и само по себе не доказывает непрерывность. [Прогрев с реальным HTTP](verified-warmup.jsonl)
- REST-кэш первой страницы хранит сериализованные данные, а повторные запросы котировок в одной вкладке используют общий короткоживущий результат пакетного HTTP. При трёх срывах WebSocket без актуального события адаптер переключается на проверенную резервную пару со сбросом свечной серии. Разрыв лимитами площадки возвращается в поток ожидания. Географические ограничения и квоты не обходятся. Спотовые OI и funding помечены как неприменимые.

## Покрытие

| Наблюдение | Итог на 05.12.2026 UTC |
| --- | --- |
| История и объём | 21 174 HTTPS-запроса с 16:02:52 до 16:45:06. Хотя бы один браузерно доступный маршрут для 8 946 из 8 946 сочетаний 994 активов × 9 TF |
| Основная и резервная история | 4 626 из 4 626 сочетаний с прежним статусом «требуется транспорт» прошли через Worker. Проверены 5 643 из 5 643 прежних резервных сочетаний. На основном маршруте 8 945 из 8 946 с первого прогона. Для DRIFT/USDT 15 мин резерв сработал, прямой повтор также дал валидные свечи |
| Цена и капитализация | Успешные спотовые котировки и свежая капитализация для 994 из 994 в серии наблюдений. Для капитализации 850 из 994 в первом прогоне, ещё 104 в первом повторе и ещё 40 в заключительном |
| Фактические live-свечи | 971 из 994 за 90 секунд на соединение. Пятиминутный повтор на основных и подтверждённых резервных парах добавил пять активов. Всего 976 из 994. У 18 за окна измерения не было подтверждённого обновления. Дополнительная пятиминутная выборка дала 12 из 15 |
| CVD, OI и funding | CVD в нативных USD подтвердился у 15 спотовых активов из 994, для perp валидного USD CVD за выбранное окно нет. OI и funding получены для четырёх активов с подтверждённым perp-сопоставлением |
| Задержки | HTTP p95 от 382 до 525 мс по маршрутам, максимум 5 565 мс. До первой валидной live-свечи p50 1,736 с, p95 34,621 с |

История и объём проверяются по валидным OHLCV. Маршрут считается доступным для браузера, если ответ пришёл через same-origin Worker или прямой успешный ответ указал подходящий CORS origin. Эта колонка измеряет заголовки в среде. Реальные браузеры прогонялись отдельно на проверочной выборке. Резервная строка соответствует одному ранее подтверждённому нативному символу для сочетания актив × биржа × TF.

WebSocket засчитывает фактическую валидную свечу 5 мин из текущего или предыдущего интервала. Подтверждение подписки и исторический снимок Bitfinex сами по себе покрытия не добавляют. Повтор 23 рынков без события включил 25 маршрутов. Учитывается лучший проверенный результат за окна наблюдения. Время получения нельзя считать временем события источника там, где протокол его не присылает.

Покрытие CVD измерено для сделки с котировкой USD в окне 5 мин, по фактическим сделкам. CVD по USDT, USDC и другим котировкам не подменяет запрос USD. Для оценки цены актуального браузерного виджета отдельно измерены BTC и сетевая доступность каждого варианта. Покрытие `spot_price` в матрице фиксирует положительную цену из официальных пакетных снимков. Часть источников не сообщает метку времени последней котировки в этом методе.

[Агрегаты и задержки](summary.json) · [Активы и метрики](asset-metrics.tsv.gz) · [Источники наблюдений](asset-observations.tsv.gz) · [Активы и TF](tf-metrics.tsv.gz) · [Все маршруты v55](routes.tsv.gz) · [Повтор DRIFT/USDT](green-history-recheck.jsonl) · [Наблюдения WebSocket](live-observations.tsv.gz) · [Коды выхода](exit-codes.json)

## Воспроизведение

```bash
node --test tests/behavior-*.mjs tests/behavior-*.cjs tests/project-information.cjs tests/smoke.cjs
bash scripts/prepare-preview.sh "$static" "$sha" --dashboard
bash scripts/prepare-preview.sh "$worker" "$sha" --dashboard
node scripts/prepare-preview-worker.mjs "$worker" "$worker/server/index.mjs"
node docs/evidence/issue-128/verify-worker.mjs "$worker/server/index.mjs" "$sha"
PREVIEW_ROOT="$static" node tests/browser-asset-live-values.cjs
PREVIEW_ROOT="$static" node tests/browser-asset-catalogue.cjs
PREVIEW_ROOT="$static" node tests/browser-candle-history.cjs
PREVIEW_ROOT="$static" node tests/browser-chart-tools.cjs
node --use-env-proxy docs/evidence/issue-128/browser-worker.cjs "$worker/server/index.mjs" "$sha" chromium
node --use-env-proxy docs/evidence/issue-128/browser-worker.cjs "$worker/server/index.mjs" "$sha" webkit
node docs/evidence/issue-128/browser-fallback.cjs "$worker/server/index.mjs"
node --use-env-proxy docs/evidence/issue-128/warmup.mjs "$worker/server/index.mjs"
```

Для исторической проверки нужны доступ к тому же v55 Worker и официальным публичным источникам, `curl` и Node. Скрипты открывают новый файл и заканчивают его строкой `summary`. Матрица не строится из незавершённого сеанса. Автоматические измерения входят в бюджет только при соблюдении условий поставщиков для выполняющего оператора и указанной цели.

```bash
node docs/evidence/issue-128/history.mjs "$evidence/baseline-history.jsonl" baseline
BASELINE="$evidence/baseline-history.jsonl" node docs/evidence/issue-128/history.mjs "$evidence/green-history-recheck.jsonl" recheck
node --use-env-proxy docs/evidence/issue-128/live.mjs "$evidence/baseline-live.jsonl" 90 catalogue
node --use-env-proxy docs/evidence/issue-128/live.mjs "$evidence/green-sustained-live.jsonl" 300 sample
BASELINE_LIVE="$evidence/baseline-live.jsonl" node --use-env-proxy docs/evidence/issue-128/live.mjs "$evidence/green-retry-live.jsonl" 300 retry
node --use-env-proxy docs/evidence/issue-128/metrics.mjs "$evidence/baseline-metrics.jsonl"
node --use-env-proxy docs/evidence/issue-128/metrics.mjs "$evidence/baseline-cvd.jsonl" cvd
BASELINE_METRICS="$evidence/baseline-metrics.jsonl" node --use-env-proxy docs/evidence/issue-128/metrics.mjs "$evidence/green-retry-cap.jsonl" cap-retry
BASELINE_METRICS="$evidence/green-retry-cap.jsonl" node --use-env-proxy docs/evidence/issue-128/metrics.mjs "$evidence/green-final-cap.jsonl" cap-retry
python3 docs/evidence/issue-128/summarize.py "$evidence" docs/evidence/issue-128
```

Первый прогон CVD записал ошибку формы входа измерителя. Для матрицы он заменён отдельным успешным запуском `cvd` с исправленным входом. Окончательная проверка капитализации добавила пять уже проверенных соответствий ID. Повторный запуск текущих цен может дать другое покрытие исходных окон.

Проверка индекса страха и жадности на опубликованной v55 в Chromium и WebKit при 390 и 1920 px совпала с Alternative.me. На 05.12.2026 в 00:00 UTC значение составило 9 из 100, «Крайний страх», изменение +3 за сутки. [Браузерные наблюдения](published-fear-greed.jsonl) · [Поставщик индекса](https://alternative.me/crypto/fear-and-greed-index/)

## Условие публикации

Публичная PREVIEW v55 продолжает отвечать. Для распространения новой сборки требуется подтверждение применимых прав на показ данных третьим лицам, в частности письменное согласие из § 9.4 OKX. Для требования о нулевом бюджете проекта нужен подтверждаемый тариф и остаток квоты размещения. Дополнительный Origin, сделки с другим провайдером или настройка иной аудитории изменят условия утверждённого проекта. [Источники и ограничения](SOURCES.md)
