# Приёмка каталога CRYPTOSCOPE PREVIEW v37

Пакет зафиксирован для коммита `971849510d83ffd3b7321fa763b3c7341e60fb21`
из [Draft PR #107](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/pull/107).
GitHub Actions не сохранил архив для этого коммита, поэтому в этой
ветке лежат части проверяемого архива. [Команды офлайн-проверки](OFFLINE.md)

## Получение через GitHub connector

1. Получите `docs/evidence/issue-104-v37/transfer.json` через
   `github_fetch_file` с `repository_full_name`
   `ypftctnbrb-maker/CRYPTOSCOPE` и известным SHA ветки с доказательствами
   из комментария RESULT. Манифест задаёт последовательность частей,
   размеры, контрольные суммы частей и итогового архива.
2. Для каждой записи сделайте запрос к тому же репозиторию и SHA с
   `path` равным `docs/evidence/issue-104-v37/` плюс поле `file`
   и `encoding` равным `base64`. Ответ содержит base64 в
   `structuredContent.content`. Декодируйте в файл с указанным именем.
   Проверьте поле `gitBlob` по идентификатору `sha` в ответе,
   затем SHA-256 сохранённых байтов.
3. В каталоге с `transfer.json` и `parts/` выполните команды ниже.
   Доступ к GitHub из терминала при таком способе не требуется.

```sh
jq -r '.parts[] | "\(.sha256)  \(.file)"' transfer.json | sha256sum -c -
cat parts/part-*.bin > cryptoscope-v37-offline.tar.gz
jq -r '"\(.sha256)  \(.archive)"' transfer.json | sha256sum -c -
tar xzf cryptoscope-v37-offline.tar.gz
cd package
sha256sum -c SHA256SUMS
```

Доступны отдельные файлы для чтения без получения бинарных частей.

- [Отчёт по споту на всех 1 000 активах](spot-coverage.json)
- [Журнал браузера на 320, 375, 390, 430 и 1920 px](bundled-driver-browser.log)
- [Манифест опубликованных объектов](preview-sha256.txt)
- [Повторная проверка HTTPS-байтов](https-recheck.log)
- [Lockfile браузерного драйвера](browser-driver-package-lock.json)

В исходном коммите каталог находится в `assets/market-cap-snapshot.json`,
`assets/venue-catalogue.json` и `assets/reviewed-spot-logo-assets.json`.
Тесты находятся в `tests/behavior-asset-catalogue.mjs` и
`tests/browser-asset-catalogue.cjs`. Эти пути можно запросить через
`github_fetch_file` с SHA исходного коммита.
