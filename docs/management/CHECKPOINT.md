# Checkpoint — 13.12.2026
Источник: GitHub #128 и Draft #129, прочитанные при создании данного реестра.
- HEAD кандидата: `64950e856e56b9f8c3d47c5eba1c44e266e1807f` (подтвержден fetch PR).
- A: reported, SHA `3adef2c6ec04721ca76e70e7f091a4bd6233295a`, [RESULT](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7659251789).
- B: reported, [RESULT](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7662828698), 33/33 поведенческих файлов по отчету Codex. Самостоятельный запуск полного набора не подтвержден.
- Последний подтвержденный pickup: [B](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7662744767). Причина ожидания после A — со слов Codex, ожидание приемки. Причина отсутствия последующего pickup не установлена.
- Остаток: C–P, независимая приемка A/B, функциональный рубеж 6, этап 7, открытые остатки прежних этапов и очереди. См. [реестр](TASK_REGISTER.md) и [handoff](https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7658822781).
- Actions, live/HTTPS, физический Safari, полный security/history scan в этом проходе не проверялись.
- Следующее действие: независимая проверка A/B и решение по следующему безопасному срезу; сверить HEAD и новые комментарии перед действием.
- Управленческий реестр не меняет статус релиза: HOLD до независимой приемки и разрешения владельца.

При каждом содержательном изменении обновлять факты с ID, SHA, командами/exit, охватом, остатком и следующим действием. Не заменять первичные доказательства пересказом.

## Дополнение 13.12 — решение по H
HEAD PR #129 64950e856e56b9f8c3d47c5eba1c44e266e1807f подтвержден fetch_pr. Прочитаны новые комментарии #128, исходники market-source-controller.mjs и instrument-trades.mjs. H: статически подтвержден риск восстановления coverage после eviction; новый самостоятельный запуск пока не выполнен. Codex разрешено продолжить только H/P0: https://github.com/ypftctnbrb-maker/CRYPTOSCOPE/issues/128#issuecomment-7668259664. PICKUP ожидает подтверждения. A/B остаются reported. Превью не обновлено: нет принятого SHA функционального этапа, права/бюджет/доступ и механизм публикации не подтверждены в данном цикле. Поручена подготовка проверяемого пакета. Остаток C–P и этап 7 сохранен. Production не изменен.
