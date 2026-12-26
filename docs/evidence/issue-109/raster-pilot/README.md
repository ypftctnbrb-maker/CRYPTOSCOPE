# Проверенные растровые логотипы

База `6aa7120275fbb761543f044e1ddd74948386cbe3`. Партия добавляет
38 логотипов к 376 из PREVIEW v40. Для каталога используется
исходное изображение, повторно сохранённое как PNG без метаданных.
Для сферы подготовлена отдельная SVG-эмблема. Рендерер, анимация,
стили и данные каталога остались прежними. [Манифест](manifest.json)

57 PNG прошли декодирование и проверку формата. Из них для 56
получены варианты эмблем, 38 подтвердились визуально. Прочие
кандидаты остались с тикером, включая токенизированные акции,
для которых требуется проверить условия использования знаков
компаний. [Выбранные варианты](selections.json)

Проверка PNG допускает только IHDR, IDAT и IEND, до 128 px
на сторону. Контрольные суммы и размер распакованных строк
сверяются до сборки. Для эмблем использована автоматическая
трассировка прозрачной геометрии или контура по контрасту
исходных пикселей. VTracer 0.6.15, SHA-256 пакета для
CPython 3.12 Linux x86-64
`cd19743a8dc3a67e1284f5f227c1483197ec3988687c53b5a1b3c52912db2a9e`.
Контрольные суммы исходного PNG, локального PNG и SVG зафиксированы
в манифесте. Безопасность SVG проверена существующим валидатором.
[Smol](https://github.com/SmolDapp/tokenAssets/tree/47b5e2bb8121d9351a6be5bbdb4dbf14f04e1f6c) · [Balancer](https://github.com/balancer/tokenlists/tree/bbe8e85bd1e5e552e8a013eade26cea5d362bd1d)

Проверка исходного индекса вернула 376 вместо 414. Проверка формата
воспроизвела отсутствие обработки PNG. Новый тест отклоняет
избыточный поток распаковки, дополнительные блоки, усечённые
файлы и посторонние байты.
[RED индекса](coverage-red.log) · [RED формата](format-red.log)

```sh
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --verify-integrated
python3 tests/behavior-stage-logo-coverage.py
node tests/behavior-asset-catalogue.mjs
node --test tests/project-information.cjs tests/referral-ad-free-preview.cjs
PREVIEW_ROOT=/path/to/preview node tests/browser-asset-catalogue.cjs
```
