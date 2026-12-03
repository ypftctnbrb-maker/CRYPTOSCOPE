# Офлайн-приёмка CRYPTOSCOPE PREVIEW v37

Объект проверки — `971849510d83ffd3b7321fa763b3c7341e60fb21` из Draft PR #107.
В `source/` лежит снимок файлов этого коммита. В `dashboard/` лежит
копия опубликованной сборки, включая страницу графики, `preview-sha.txt`
и исходный манифест опубликованных байтов. В `frozen/` лежат 84
публичных JSON-ответа, использованных при сборке. Путь к запросам
рынка OKX и журналам указан ниже. В пакете отсутствуют данные подписок,
заголовки авторизации и локальные настройки разработчика.

## Проверка и локальный запуск

На Linux требуются Node.js 24, Git, Bash, Python 3 и установленный
Chromium или Chrome. Проверено с Node.js 24.22.3 и Chromium 156.
Node.js, Git и Chromium поставляются отдельно. Пакет
содержит все необходимые данные и пакеты Playwright 1.62.1 и
playwright-core 1.62.1 из публичного npm, лицензии Apache-2.0 в
оригинальных tarball. Скрипт проверяет SHA-512 из lockfile и
извлекает tarball локально. Скрипты установки пакетов npm не запускаются.

```sh
sha256sum -c SHA256SUMS
(cd dashboard && sha256sum -c preview-sha256.txt)
cat dashboard/preview-sha.txt
node verify-spot.mjs > /tmp/cryptoscope-v37-spot-coverage.json
python3 -m http.server 4173 --bind 127.0.0.1 --directory dashboard
```

Откройте `http://127.0.0.1:4173/#catalogue`. Сохранённый каталог
функционирует без DNS. Источники текущих котировок, свечей и сделок
требуют сети. Для проверок сценариев с обновлениями используйте
браузерный тест с управляемыми ответами.

```sh
bash restore-source-git.sh
bash install-browser-driver.sh
root="$PWD"
screenshots=$(mktemp -d)
(
  cd source
  node tests/behavior-asset-catalogue.mjs
  node tests/behavior-logo-engine.mjs
  node --test tests/project-information.cjs tests/referral-ad-free-preview.cjs
  PREVIEW_ROOT="$root/dashboard" NODE_PATH="$root/browser-driver/node_modules" \
    EVIDENCE="$screenshots" PREVIEW_SCREENSHOTS="$screenshots" \
    CHROME_BIN=/usr/bin/chromium node tests/browser-asset-catalogue.cjs
)
```

`restore-source-git.sh` восстанавливает точный shallow HEAD из
зафиксированного дерева файлов и фактического объекта коммита. Git
нужен тесту, проверяющему упаковку из коммита. Скрипт не использует
удалённый репозиторий. Запускайте его до записи файлов в `source/`.
Если Chromium установлен в другом месте, задайте его путь в
`CHROME_BIN`. Браузерный тест открывает порт loopback автоматически.

Для побайтного воспроизведения входных данных, используемых каталогом:

```sh
root="$PWD"
replay=$(mktemp -d)
(cd source && node scripts/build-catalogue-batch.cjs \
  --inputs "$root/frozen" --icons "$root/logo-source" \
  --out "$replay" --at 2026-12-02T20:44:23Z --target 1000)
cmp source/assets/reviewed-spot-logo-assets.json "$replay/reviewed-spot-logo-assets.json"
cmp source/assets/market-cap-snapshot.json "$replay/market-cap-snapshot.json"
```

## Доказательства

- `evidence/spot-coverage.json` перечисляет все 1 000 ID. Для каждого
  есть хотя бы один активный спотовый инструмент, подтверждённый
  официальным ответом биржи и идентичностью из каталога. Исключений нет.
  Подтверждены 2 353 спотовых инструмента. У Bitcoin, Ethereum, Solana и
  Hive дополнительно связаны 17 бессрочных инструментов.
- `evidence/live-okx/` содержит четыре реальных ответа от 2 декабря
  для BAND-USDT и CELR-USDT. Остальные браузерные сценарии работают с
  управляемыми ответами; наличие live-данных для всех активов не проверялось.
- `evidence/screenshots/green-1920.png` и `green-390.png` показывают
  десктоп и мобильный экран одной сборки. Имена остальных файлов содержат
  ширину окна. Результаты тестов записаны в `evidence/offline-*.log` и
  `evidence/bundled-driver-browser.log`.
- `evidence/red-1000.log` фиксирует исходный тест на 500 активах.
  `evidence/https-recheck.log` фиксирует повторную проверку 251
  опубликованного HTTPS-объекта для v37. В локальном манифесте
  дополнительно проверяется `.nojekyll`, который хостинг не выдаёт.
