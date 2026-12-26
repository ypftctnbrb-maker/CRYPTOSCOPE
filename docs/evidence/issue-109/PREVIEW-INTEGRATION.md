# Подключение готовой партии логотипов

Публикация партии из 281 логотипа разрешена только для отдельного
HTTPS PREVIEW. Зафиксированная база интеграции —
`b98026404a32398962890a800247811f59d2e770` из [Draft PR #110](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/pull/110).
[Решение владельца](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/109#issuecomment-7380625012)

В сборку вошли 95 прежних и 186 подготовленных логотипов. У 719 из
1 000 активов остаётся тикер. Сохраняются идентификаторы, сортировка,
рыночные данные и дизайн. Используется действующий рендерер сферы.
Разрешение на подключение этой партии не означает независимую
приёмку v37 или завершение всего этапа.

Для новых SVG копируются исходные геометрии из проверенной партии,
включая доступные монохромные эмблемы. В индекс записаны SHA-256
обоих файлов и атрибуция. Лицензия MIT входит в публикуемый набор.
Загрузка всех логотипов происходит локально с того же origin.
[Манифест партии](manifest.json)

```sh
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --integrate
python3 scripts/stage-logo-coverage.py --out docs/evidence/issue-109 --verify-integrated
node tests/behavior-asset-catalogue.mjs
node tests/behavior-logo-engine.mjs
node --test tests/project-information.cjs tests/referral-ad-free-preview.cjs
bash scripts/prepare-preview.sh /path/to/preview "$(git rev-parse HEAD)" --dashboard
PREVIEW_ROOT=/path/to/preview node tests/browser-asset-catalogue.cjs
```

RED на исходном индексе фиксирует 95 вместо 281. GREEN проверяет
все 1 000 идентификаторов, подтверждает точный набор из 281 и сверяет
SVG с сохранённым манифестом. Браузерный тест покрывает пять размеров
экрана, локальные значки, работу поиска и независимое отображение
тикеров при отсутствии графики. Данные об оставшихся активах
сохраняются в состоянии подготовки.
