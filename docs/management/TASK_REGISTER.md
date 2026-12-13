# Реестр поручений
Источник полного объема и критериев A–P: [исходное поручение](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) и [handoff](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7658822781). Не сокращать критерии исходных поручений. Статусы assigned/in-progress/blocked/reported/verified; reported не равно verified.

| ID | Содержание / критерий | Pickup / Result | Статус |
|---|---|---|---|
| A | Свежесть partial, границы окна, ноль/null | [pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7659177442) / [result](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7659251789) | verified (unit V8); integration open |
| B | Точная decimal арифметика, дедупликация, checkpoint | [pickup](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7662744767) / [result](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7662828698) | reported |
| C | Пункт C: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| D | Пункт D: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| E | Пункт E: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| F | Пункт F: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| G | Пункт G: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| H | Пункт H: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned; RED reproduced |
| I | Пункт I: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| J | Пункт J: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| K | Пункт K: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| L | Пункт L: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| M | Пункт M: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| N | Пункт N: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| O | Пункт O: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| P | Пункт P: полный RED/GREEN и ограничения в [исходнике](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7626051720) | Не подтвержден | assigned |
| Stage 7 | Новости, календарь, сигналы, ончейн; разрешенные источники и проверка | Не подтвержден | assigned |

## Существующая очередь
#128/#129 — основная разработка. #130, #104, #72, #65, #61, #60 — открытые задания по предыдущей сверке; точные остатки и статусы брать из [единого поручения](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7658822781) и актуальных комментариев каждого Issue. #72 не возобновлять без разрешения. Полная актуализация этих записей еще требуется. Новые Issue не создавать при действующей задаче. Для каждого поручения сохранять ID, SHA, критерий, pickup/result, доказательства, остаток, решение и время.


## Независимая проверка 13.12
Независимая проверка руководителя 13.12: на базе 74377d8373ccb41a5679ac9e8a304c2095274a32 и HEAD 64950e856e56b9f8c3d47c5eba1c44e266e1807f исполнены шесть тестов tests/behavior-market-source-controller.mjs (blob 6383ba5c2331ab177e2e968abe0756b50c635606) из GitHub в изолированном V8 runner с внедренными импортами, заменой node:assert/node:test и AbortController shim. RED 4 PASS / 2 FAIL (stale=partial и прежняя граница окна); GREEN 6 PASS / 0 FAIL. Дополнительный независимый сценарий A RED 2/4, GREEN 4/4: свежий ноль, просроченность, сброс границ, повторная загрузка. A принят в объеме синтетической проверки контроллера; полная интеграционная приемка остается открытой. B: два независимых сценария точной арифметики PASS: 1 USD и 2e-24 USD, полный B не принят. H: RED воспроизведен самостоятельно: 10 сделок, limit=8, после eviction 7 строк, coverage с 999990201; после пустого append с исходным coverage снова полный интервал [999990000,1000000000), по-прежнему 7 строк. Исправление H уже назначено #7668259664; нового задания нет. git ls-remote в локальном Node v22.16.0 завершился exit 128 (DNS github.com); полного checkout, Node suite, браузерных/live тестов не было. PREVIEW не обновлено: функциональный этап еще не принят целиком, разрешенный механизм публикации не подтвержден. Не считать V8 runner полноценным Node или браузерным прогоном.
Доказательства и решение: https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7668336887
