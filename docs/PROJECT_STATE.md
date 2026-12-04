## 2026-12-05 — геометрия мишени убитого игрока

По фото владельца в судейском интерфейсе и сообщению об OBS: линии и окружности прицела не совпадали по центру, широкие карточки обрезали внешнее кольцо. Причина в двух независимых CSS-градиентах с процентным позиционированием и SVG, привязанном к ширине карточки. Оба реальных рендера используют один квадратный SVG с общим центром, `center / contain`, без изменения карточек, игровых правил, других видов выхода и данных. Повтор игры использует тот же OBS-компонент. Добавлены браузерные регрессии на 360/390/1440 и OBS 1920/1366; На 302b487 CI/CodeQL/Gitleaks зелёные; пять новых UI-тестов дошли до успешной загрузки картинки, но XHR чтения SVG отклонён во всех пяти случаях. Проверка теперь читает встроенный data URL в Node или внешний ресурс через отдельный HTTP-клиент Playwright; геометрические проверки сохранены, рабочий CSS не менялся. CI, визуальная проверка и выкладка ожидаются.

## 2026-12-04 — Elo за голосование по вскрытиям на девятке

Коэффициент ×2 к обычному плюсу/минусу за голос красного в шерифа или вскрывшегося дона, когда оба выставлены на девятке; однократный базовый кредит за чёрного, общие лимиты, серии и попилы сохранены. #1347 смёржен в 8620fc11329c91e033bf5bb04bc14be6e96cb20c после CI/UI/CodeQL/Gitleaks. Владелец подтвердил пересчёт всей истории: версия `2026-12-elo-nine-reveal-v7` запускает штатный rebuild при обновлении, включая базы с уже завершённой v6; повторный запуск пропускается. История и сохранённый рейтинг используют общий расчёт, существующая дедупликация уведомлений не меняется.  #1348 смёржен в 9cd60205fb41abaafd227f122a919b9e2ecba50c после CI/UI/CodeQL/Gitleaks; подтверждение выкладки/маркера migration_history ожидается; production вручную не изменялся.

## 2026-12-04 — перенос начала по времени записи

Владелец согласовал: перенос первой игры сохраняет время, на которое игрок записывался (например, 21:00 из второй игры становится первой, а не 22:00); если точного совпадения нет, ближайшая игра не раньше прежнего времени. Публичный пост Telegram/VK — отдельный выбор, по умолчанию выключен; личные уведомления и синхронизация прежних анонсов сохраняются. В существующих строках регистрации храним исходные времена, чтобы повторный перенос не сдвигал их накопительно. Вне нового расписания: если ни одной подходящей игры нет, отказ без изменений; при частичном выходе — предупреждение, оставшиеся игры и исходные предпочтения сохраняются. Рассадку переносим только без коллизий, платные форматы не меняют число броней. При переносе даты сохраняются часы по МСК. Фактическая явка/игры/клубная оплата не меняются. Добавлены регрессии 20→21/19, округления и обратного переноса, совпадающих предпочтений, хвоста вне расписания, полного отказа без записи, даты, рассадки и повторов только личных уведомлений. Реальный редактор проверяется в preview на 360/390 с обеими позициями галочки. Проверка рассадки использует штатный ensurePrimaryEveningTable; запросы выбора игрока/организатора, совпавшие по времени с переносом, отклоняют старое расписание. Первый CI 03a6786 выявил TS2322 для отсутствующего целевого слота в рассадке; явный throw с 409 сохраняет отказ и сужает тип. На e16872e CI/CodeQL/Gitleaks и прежний UI зелёные; проверка артефактов выявила, что crm-evenings.spec.mjs не входил в полный testMatch или targeted-карту вечеров. Добавлен в оба режима с регрессией селектора. На 7158aa0 основной CI/CodeQL/Gitleaks зелёные; UI упал на отсутствующем в harness eveningsFooter. Добавлен реальный проп для сценария, не меняется production UI. Исправлена потеря времени брони при объединении выбранных часов: отдельный requested_starts_at на существующей строке рассадки; регрессия 20:00/21:00 → 21:00 → 20:00. Сверка с main сохраняет изменения Elo. На 0cd734b CI/CodeQL/Gitleaks зелёные; UI: 94 passed, 2 skipped, 1 failed в старом тесте списка событий. Причина — ожидаемая тестом хронология расходилась с действующим eventPriority: клубный вечер через 9 дней попадает в «Следом», ближайший новичковый остаётся в недельном списке и «Будущем». Исправлены точные проверки обеих вкладок, без изменения рабочего UI и без отключения тестов. На 0cd5baa основной CI/CodeQL/Gitleaks зелёные; мобильный сценарий дошёл до истории, где проверка ожидала «3800 ₽» вместо отформатированной суммы «3 800 ₽» с неразрывным пробелом. Проверка теперь требует правильную сумму с разделителем тысяч, production UI без изменений. #1346 смёржен в 22fe6cd7f6062d1303da5bac0249535940624241: CI/UI/CodeQL/Gitleaks зелёные на b7918e5, восемь кадров CRM и редактора 360/390 просмотрены. Production отдельно.

## 2026-12-04 — завершение открытых PR

#1329 смёржен в 1de089baba16a9b1595381c5b2d8f6519bb6ab10 после CI/UI/CodeQL/Gitleaks, ws 8.23.1 сохранён. #1337 (a288109) и #1342 (0664504) по отдельности прошли все обязательные проверки; 10 кадров аналитики 360/390 просмотрены. После #1345/#1329 совпадающие правки документации конфликтовали. Интеграционный merge commit в #1342 сохраняет обе исходные вершины и текущий main, без новых функций; #1342 и #1337 смёржены в 7254aa0d7c6cd97692f389bfcdfd995c35771271 после CI/UI/CodeQL/Gitleaks, мобильные кадры аналитики просмотрены; ранее открытых PR не осталось. #1337: ARIA-контракт вкладок аналитики, без изменения runtime. #1342: повторная проверка срока retry под guard в Telegram/VK, исключение повторного UPDATE исчерпанных notices, регрессии конкурентных drains и повторной очистки. Реальные сообщения не отправляли, production отдельно.

## 2026-12-04 — единый рабочий экран «Вечер»

Владелец согласовал: верхние вкладки «Маршрут / Вечер / Игры», внутри «Вечер» — «Участники / Оплата / Закрытие / Ещё». Факт явки имеет приоритет над ответом; пришедший без записи входит в текущий состав, ушедший остаётся посетившим, но не находится на месте. Не подменяем исторический RSVP и не бронируем автоматически игры только по факту присутствия. В клубном формате можно изменить ответ после прихода в ЛК/Telegram/VK/CRM; состояние записи при явке сохраняется в существующем учёте наград (400/500). Рейтинги/турниры, уровень доступа, фактические игры и оплата не меняются. В ЛК добавлен явный редактор ответа, синхронизированный с планом, без перезаписи несохранённого выбора; Telegram сохраняет явный ответ и план одной транзакцией. Добавлены регрессии фактического статуса, старых ссылок, сохранения начисления и самостоятельной правки, включая точный сценарий ручного прихода иногороднего и смены ответа с обеих сторон. После ответа ЛК обновляет план до разблокировки редактирования. 06623c9: UI/CodeQL/Gitleaks зелёные, 4/5 shards зелёные; выявлены пропуск отдельно назначенного судьи в счётчике сбора и некорректный параметр TypeScript селектора. Исправлены без изменения требований к явке или числу игровых мест; #1345 смёржен в 060906eac47ac19fc8b11d3522524d3b61abc33d: CI/UI/CodeQL/Gitleaks зелёные, восемь кадров 360/390 просмотрены. Выкладка отдельно. Причина отдельного отказа сохранения в реальном CRM не воспроизведена, production не трогали.

## 2026-12-04 — запись и явка клубного вечера

Владелец подтвердил: запись на игры — прогноз, не обязанность; обычный стол собирается из 10 игроков и судьи, оплата по фактически сыгранным играм. Иногородний профиль с подтверждённым уровнем имеет тот же доступ к записи; ограничения личных рассылок сохраняются. Ручное добавление до вечера не должно создавать факт явки. При фактическом приходе самостоятельная правка плана клубного вечера не меняет исторический ответ, явку и начисление за приход. #1343: единый раздел «Участники» с ответами, планом, явкой, уходом, исправлением и массовой сверкой; добавление игрока/гостя различает прогноз и приход; диагностика рассылки по раскрытию, закрытие ведёт к общему списку. Активный прогноз исключает явно отсутствующих/ушедших, пустой план после прихода не восстанавливается фоново. Добавлены серверные и мобильные регрессии. CI 13a914d: сборка, 4/5 shards, CodeQL/Gitleaks зелёные; одна регрессия обнаружила старые SQL-триггеры, которые после явки переписывают фактическую оплату прогнозом. Ограничены записи плановой цены не-клубными форматами (включая startup), тесты проверяют сохранение частичной оплаты при изменении/очистке плана и цены слота. Мобильные preview-тесты открывают новый раздел перед проверкой кнопки явки. ff82008: весь UI preview, сборка, CodeQL/Gitleaks и 4/5 серверных shards зелёные; единственный сбой в organizerEveningSlots — последний SELECT теста не выбирал amount_paid, при этом проверка сохранённых 100 ₽ после смены цены слота прошла. SELECT исправлен, утверждения не ослаблены. Просмотрено 8 кадров 360/390: нет горизонтальных обрезаний, но первоначально фильтры вытесняли список ниже первого экрана. Основные фильтры и «Все» оставлены сразу, остальные раскрываются с сохранением выбранного фильтра; сокращена повторная подпись. Добавлены unit и viewport регрессии. #1343 смёржен в b2ffeecdc8bff78db9a4aa727e12938f839db775 после всех обязательных проверок и визуального просмотра 360/390. Production пока не подтверждён. Реальные данные не менялись.

## 2026-12-04 — сверка явки гостей при закрытии

Обнаружено при реализации #1343: маршрут и состав уже включают гостей-лидов и их +N, а closeout читал только зарегистрированные аккаунты. Отдельная непересекающаяся правка: единая проекция участников для фактической явки и блокеров закрытия, финансовый расчёт по прежним зарегистрированным строкам отдельно, без новых начислений гостям. Регрессия: гость пришёл, +1 не сверён — закрытие блокируется до отдельной отметки. #1344 смёржен в b4dc55ec2aa07ae58f18335ff89284c535986931: все 5 групп тестов, CI/UI/CodeQL/Gitleaks зелёные; просмотрены кадры закрытия 360/390. Production не подтверждён.

## 2026-12-02 — надёжность серверной копии игры

#1340 смёржен в 45d97d0ca3ddb00aa913bcd7f096afd9de00621a, CI/UI/CodeQL/Gitleaks зелёные; просмотрены ключевые CRM скриншоты, предупреждения отсутствующих E2E mock остаются. Следующий пакет общего механизма сохранения для всех форматов: строгая проверка подтверждения revision и серверной копии (до записи в localStorage), конфликт остаётся заблокированным после ошибки загрузки/повторного сохранения, временная revision для явного takeover не присваивается до подтверждения, статус busy и действия очищаются при отключении writer. Правила игры, права, отправка ролей, CAS и данные production не меняются. Тесты/CI/UI ожидаются. Свежий production замер всё ещё недоступен.

Первый CI #1341: UI/CodeQL/Gitleaks зелёные; один старый тест LiveGameContinueGate ожидает предложение восстановления из фикстуры без revision, activePlayers и sessionKey. Серверный контракт уже требует revision и валидный session; тестовая фикстура приведена к нему, добавлены отрицательные варианты неполной и чужой копии. Строгая проверка не ослаблена. #1341 смёржен в 149c360f1c56a5529a1cb8f151a7b1ecd8f3c657 после всех обязательных проверок и визуального просмотра. Выкладка отдельно.

## 2026-12-02 — аудит фоновых расчётов CRM и диагностики

#1339 смёржен в b8767740dbddf2a326e4c322af56ec33a6a8356f: все проверки зелёные, ключевые скриншоты CRM/ЛК и восстановления публикаций просмотрены; тестовые предупреждения E2E route not mocked сохраняются. Production не подтверждён. Следующая связанная итерация: единый фоновой прогон на БД (включая startup), прекращение устаревшего прохода при инвалидации, повтор только неудачных экранов на следующей минуте без сдвига обычного окна обновления; диагностика прерванного HTTP запроса как 499 вместо ложного 200. Новые регрессии, CI/UI ожидаются. В AGENTS записан согласованный принцип крупных итераций и независимой работы во время проверок.

## 2026-12-02 — аудит производительности и надёжности, ограничение копии кеша

Свежий production замер не получен: диагностические URL недоступны из текущего режима; прежний 1389 ms не считается актуальным. Статический аудит appReadCache нашёл, что при отсутствующем/сжатом Content-Length полная копия JSON читалась до проверки 512 KiB, а ошибка копии могла отклонять успешный fetch. Патч: ограничение декодированных байтов и UTF-16 при чтении, неблокирующая отмена ветки tee, невалидные/оборванные ответы не кешируются, оригинальный ответ остаётся доступен потребителю. TTL, инвалидация, fresh-only и правила доставки/игр не меняются. Три регрессии (большой поток с открытым хвостом, UTF-8 граница, сбой потока с повтором). CI/UI и выпуск ожидаются. #1338 смёржен в 737cbf2c5dddd248f653172cf18c7a916a285763: 46 файлов / 199 тестов, 3 повтора исключены, CI 1:55, UI 1:30, CodeQL 2:50, Gitleaks 0:17.

Проверки первого head: все 5 Vitest shards зелёные; блокеры — новая high уязвимость ws GHSA-37g9-w4hg-h9qr и гонка ожидания перезагрузки очереди публикаций в E2E. Ожидание исправлено, повторный UI зелёный. npm runner подтвердил ws 8.23.1 с integrity, lockfile точечно обновлён; временный workflow удалён. Финальные проверки ожидаются.

## 2026-12-01 — замер точечного CI на CRM

Контрольный небольшой PR: уточнение устаревшего комментария OrganizerDebtsPanel (без изменения работы компонента), регрессии невалидных частичных сумм 0/отрицательной/нечисловой. Цель — проверить реальные fast mode, union и точечный UI на обычном изменении одного раздела. Никаких обращений к production или реальных платежей. Замеры и CI ожидаются.

## 2026-12-01 — устранение повторов в точечном CI

#1335 смёржен в ee132b2d6affc68b2a56447572b67c561c72db40. Установка npm в web job 6 с вместо 47 с; основной CI 3:21, UI 7:45, все проверки зелёные. Следующий согласованный пакет объединяет фактические списки smoke/domain/source и Vitest related без повторов; при невозможности безопасно построить список используются оба прежних запуска. Полный CI и браузерные проверки не сокращаются. В CI добавлено сравнение реальных JSON-отчётов старых запусков и нового объединённого на известных UI компонентах; #1336 смёржен в 1d40ae9934828b9a37747703976085e4bd83a4a6; CI, CodeQL и Gitleaks зелёные; контрольные отчёты: 2 явных + 5 связанных = 6 уникальных файлов, 28 сценариев, без потери покрытия. Реальный замер fast PR отдельно.

## 2026-12-01 — точечный CI и npm cache

#1334 смёржен в a703560abc0a6e5af51da7097bb7ad780fbd49. Повторный полный UI 9:06, все CI/CodeQL/Gitleaks зелёные; выпуск отдельно. Следующий согласованный пакет: отдельные карты UI и CI для долгов и восстановления публикаций, существующий сценарий восстановления также добавлен в полный preview; карта «Дела» включает обе проверки. Неизвестный diff и удаление non-neutral файлов запускают полный UI. Из лога предыдущего CI: cache hit, npm ci 47 с; пробуем prefer-offline без кеширования node_modules или пропуска аудита. Фактический новый замер и CI ожидаются.

## 2026-12-01 — балансировка полного UI preview

Измерение #1333: 15:11 до завершения UI; обычный CI 4:08. Шарды UI 6:29 / 15:08 / 3:44, отдельный аудит 8:53. На втором шарде `live-game-text-audit.spec.mjs` занял 11,5 минуты: 7 физических и 7 виртуальных проверок (реальные таймеры). В коде полный запуск делит этот spec независимо между теми же тремя runners, сохраняя обязательные jobs, таймеры и все проверки; guard сравнивает фактические списки Playwright до/после и focused mode. Первый прогон #1334: самый медленный job 7:48 вместо 15:08; все UI jobs зелёные, guard подтвердил 295 сценариев (281 обычный + 5/5/4 live). Основной CI выявил старую зависимость premiumPlayerProfile.integration.test.ts от календарного сезона: 1 декабря ожидалась осень. Фиксирован только Date в тестовой фикстуре; HTTP/SQLite используют реальные таймеры. Повторный CI ожидается.

## 2026-11-30 — Инфо от бота

По ссылке владельца тема 29081 в основной группе заменяет «Новости» для существующего назначения `club_mvp`. В коде: новый адрес по умолчанию, одноразовая миграция только прежнего адреса, подпись CRM, проверки нового адреса и сохранения остальных настроек. Существующие публикации и очереди не переигрываются. CI/UI прошли; #1333 смёржен в e6fbfa4503a6e041d5cbb1c8d0aad24e95ead4f2, выпуск не подтверждён. Отдельный перенос из «Чатика» не входит в эту конкретную настройку.

## 2026-11-30 — завершение PR #1328

Владелец поручил завершить все оставшиеся PR. Ветка согласована с main после #1332, конфликтующие дополнения документации и проверки сохранены. CI, CodeQL, Gitleaks, Judge training mobile E2E и UI preview прошли; PR смёржен как 60d99ea78a801604e9b090288f2d651afdd7d0d0. Выпуск и runtime-проверка отдельно.

## 2026-11-30 — повторный интерфейсный аудит турниров

Владелец описал реальный основной сценарий: создать черновик, выбрать закрытый или открытый набор без взаимных запретов, вручную собрать участников по нику/имени, опубликовать анонс, сформировать дистанцию и рассадку, разослать места и при необходимости скопировать личную рассадку, начать игру через выбор виртуальной/физической раздачи без повторного подтверждения составов, получить понятные итоги. Комментарии при ручном составе не вводятся, история аудита сохраняется. В PR #1328 реализованы: закрытая публикация без приглашений к открытой регистрации с возможностью открыть её позже, регистрация и анонсы рядом с составом, поиск с добавлением одним нажатием, число игр при создании, личная рассадка по всем играм с текстовым fallback, сетка игр, «Начать игру» → способ раздачи, прямой вход в нулевую ночь при валидных назначениях без сброса сохранённых сессий; устранены повтор состава и второй селектор игры/судьи. В экспорте заменены «текущий/финальный рейтинг», удалён повтор количества участников и формулировки «победил по оценке судей», допы и плюсы/минусы протокола показываются раздельно без двойного учёта. Правила начисления, резерв, действующие сроки оплаты и автоматическая отправка ближайшей рассадки не изменены. Вопрос владельцу: должны ли автоматические снятия за неоплату действовать и при ручном закрытом составе? Добавлены регрессионные тесты, новые проверки CI/UI и визуальная проверка не завершены. Production не изменялся.

## 2026-11-30 — завершение PR #1326

Владелец поручил завершить все оставшиеся PR. Ветка согласована с main после #1332, конфликтующие дополнения документации и проверки сохранены. CI, CodeQL, Gitleaks и UI preview прошли; PR смёржен как 0be2f2bba98c5900a710358fc08e6ee551db3bee. Просмотрены скриншоты итогов и подтверждения публикации. Выпуск и runtime-проверка отдельно.

## 2026-11-29 — скачивание и публикация итогов турнира

Исправлены в коде TR01/TR02: мобильное сохранение PNG через Telegram HTTPS/native file share и восстановлен явный запуск существующей публикации после завершения/готовности. Генерация изображений не отправляет посты. 25 целевых тестов и typecheck/lint/build прошли; UI preview/CI, слияние и выпуск ожидаются. Production GET подтвердил таблицу Gun Town Cup 5 и HTTP 200 PNG; доставка в каналы не подтверждена, реальных отправок не было. Подробности: [аудит](audits/tournament-results-mobile-2026-11-29.md).

## 2026-11-30 — завершение PR #1331

Владелец поручил завершить все оставшиеся PR. Ветка согласована с main после #1332, конфликтующие дополнения документации и проверки сохранены. CI/CodeQL/Gitleaks/UI прошли; #1331 смёржен в 1bade0b8a2af447cd61f34c025f8f600c3438451. Замер ускорения и выпуск отдельно.

## 2026-11-30 — общая загрузка CRM и Player

Владелец подтвердил общий охват приложения, отдельно от ускорения тестов. Общий browser transport (`appReadCache.ts`, main) объединяет одинаковые GET и хранит успешный JSON 10 секунд в памяти текущей вкладки (100 записей / 4 МБ, один ответ до 512 КБ). Ключ учитывает URL/параметры/headers/credentials. Записи очищаются до/после бизнес-записей, при отказе доступа/смене сессии, возврате вкладки и между вкладками. Телеметрия/presence кеш не сбрасывают. Auth, live/games, деньги, closeout/readiness, явный no-store/reload, запросы с AbortSignal и Request objects идут напрямую; no-store/no-cache ответы не сохраняются. Поздний ответ до записи не восстанавливает кеш. Ошибка прав не вызывает цикл автоперезагрузок. Первое открытие всё ещё требует сети; общая мгновенная загрузка всех экранов не объявляется измеренной.

Посещённые «Маршрут» и «Ответы» сохраняют локальное состояние в рамках того же вечера, обновляются при возвращении без пустого экрана; скрытый раздел не обновляется по focus/refreshKey, другой вечер не получает прежние значения. После business-записи общий event обновляет активный вечер, явное обновление ответов обходит кеш.

Диагностика production только GET `/api/health/performance`: пауза до 1389ms, personal_notifications/elo 211 SQLite вызовов. Изменён существующий массовый отбор заметок Эло: неизменившиеся unroutable без каналов/с выключенными сообщениями не проходят отдельный resolver каждый раз. При добавлении Telegram/VK или включении сообщений запись сразу снова доступна обработке; восстановление потерянного outbox не отключено. Новых таблиц/формул/правил доставки нет, реальные отправки не использовались.

Локально прошли 46 целевых проверок и 19 smoke; typecheck, lint, production build/preview и safety/dependency audit проходят. Браузерные переходы с задержкой сети и аудит на пяти размерах добавлены в UI preview. Локальный Chromium недоступен, визуальное подтверждение требует CI. Слияние, выпуск и измерение на production ожидаются.

## 2026-11-30 — отмена без сообщений и внешний фон CRM

По запросу владельца форма отмены получает «Отменить без сообщений» (по умолчанию выключено). Статус и сохранённое решение `organizer_silent` фиксируются одной транзакцией; личные уведомления, публичный пост и их фоновые повторы подавлены. Повтор отмены не превращает её в публикацию. Старые анонсы не удаляются этим действием. Внешний фон OrganizerCRM больше не ограничен 1280/1760px; ширина контента сохранена. Исходный скриншот текущей вкладки 1534px подтвердил поля ~127px с двух сторон, обрезания контента нет.

Локально: 31 целевой сценарий (18 cancellation/lifecycle + 11 shortfall + 2 form), smoke 19, typecheck, lint, release audit, dependency cycles, production и isolated preview build прошли. Визуальные сценарии формы (обычная/без сообщений) добавлены на пяти размерах, экран — в общий аудит. Локальный Chromium отсутствует, официальный download заблокирован; скриншоты после изменения и layout audit требуют CI. До выпуска и runtime-проверки реальный вечер 4 декабря не отменён; существующие посты не удалены. Владелец отдельно разрешил публикацию ветки в GitHub после отказа автоматического review.

## 2026-11-29 — личное раскрытие ролей первоубитому

Владелец согласовал все форматы и точный момент: после уходящей речи/паузы, когда уже идёт речь первого живого игрока днём. Реализована одна проверка в общем сохранении live-checkpoint для club/tournament: только принятая ревизия, первый дневной круг после первой ночи, живой говорящий с запущенным таймером, ещё никто из живых не завершил речь, зафиксировано убийство первой ночи и корректные роли 8/9/10 мест. Получатель и ники берутся из канонической игры, роли — из принятого текущего состояния ведущего. Через существующую личную очередь Telegram/VK создаётся одно сообщение на game key; конфликтующие сохранения, повтор/отмена/перезагрузка не дают дубль. Настройки доставки соблюдаются, гостю без профиля и в общий чат сообщение не уходит. Принятая копия и уведомление сохраняются одной транзакцией. 67 целевых проверок прошли; CI, слияние, выпуск и runtime-проверка ожидаются. Реальные игры/сообщения для проверки не использовались.

## 2026-11-29 — перегенерация не начатых игр идущего турнира

Владелец явно разрешил перегенерацию после запуска, только для не начатых игр; текущая и сыгранные игры сохраняются, уникальная рассадка учитывает уже использованные места. Реализован отдельный активный путь в существующем владельце дистанции: транзакционно переставляет места, сохраняет game/seat ids, судей и результаты, пишет историю. Старая генерация черновика не используется для активного турнира. Роли в изменяемых играх сбрасываются; сохранённый протокол/раздача блокирует замену, а не удаляется. Кнопка остаётся в «Участники → Рассадка», доступны прежние уникальный/полностью случайный методы, в подтверждении указан объём изменения. 38 целевых проверок прошли; проверки сборки/UI/CI, слияние и выпуск ожидаются. Реальных перегенераций не выполнялось.

## 2026-11-29 — вернуть видимую ссылку на публичную таблицу

По запросу владельца исправляется только недоступная кнопка ссылки. Прежний PublicTableLink включён в общую шапку пошагового TournamentDetailView: одна кнопка «Скопировать ссылку на таблицу» видна на Параметрах, Участниках, Играх и Итогах, в том числе после завершения турнира. Используются прежний endpoint/public_token и fallback показа URL. 23 целевых теста проходят; пять размеров реального пошагового экрана добавлены в UI preview и общий аудит. CI, слияние и выпуск ожидаются; данные турниров не изменялись.

Другие результаты предварительной проверки — отсутствие обновления открытой страницы после финала и представления отдельных игр на публичной странице — не входят в текущую просьбу вернуть кнопку и остаются зафиксированными для обсуждения.

## 2026-11-29 — первоначальная рассадка Gun Town Cup 5

Исправлен UI deadlock: `TournamentSeatMessagesCard` скрывал генерацию при 0 играх. На шаге «Участники» пустой черновик теперь показывает «Сформировать рассадку» и существующие методы unique/random; PNG и личная рассылка появляются после создания игр. Генерация использует существующий endpoint, после успеха обновляется родительский турнир. Перегенерация готовой рассадки по-прежнему требует подтверждения. Целевые тесты, typecheck, lint, build и быстрые проверки проходят. В аудит добавлены пустой черновик и выбор методов на пяти размерах. Локальный браузерный аудит заблокирован окружением (нет Chromium, загрузка официального браузера возвращает 403); требуется UI preview CI. PR #1322 (`3392160`) остановлен CI на двух старых сценариях, зависевших от реальной даты: публикация итогов осени 29 ноября меняла счётчики сообщений и чтений Эло. Дата обеих фикстур закреплена вне окна итогов сезона, все прежние утверждения сохранены; 28/28 целевых тестов проходят. Изменения дополняют тот же PR; автоматическое слияние включено, повторные CI/UI проверки и выпуск ожидаются. Слияние, деплой и runtime-проверка пока не выполнены. Production использовался только для чтения симптома.

# Project state — 2LA Noire

## Состав вечеров на сайте — 2026-11-16

По просьбе владельца 2lamafia.ru показывает столы с никами сразу в расписании. Поддержка приложения: существующий `GET /api/public/welcome/seats?evening=…` отдаёт nick-only состав любого явно выбранного открытого предстоящего вечера из публичного расписания; без id остаётся ближайший новичковый вечер. Черновики, закрытые, рассчитанные и прошлые вечера исключены. Запись, контакты и финансовые данные не меняются. Проверка чтения CASUAL из production до исправления воспроизвела пустой ответ; локальные интеграционные проверки проходят. PR #1283 обновлён с актуальным main после конфликта только в документации; проверки выполняются для нового SHA. Выпуск API и чтение с сайта подтверждаются отдельно от слияния.


## Вход на iPhone: восстановление кнопки VK — 2026-11-20

По скриншоту владельца это наш экран входа в обычном встроенном браузере Telegram, до страницы VK. На базе main 7acdac0 в WebKit и Chromium воспроизведено зависание при недоступном localStorage: ожидание пропадает, кнопка остаётся выключенной. PR #1318 смёржен после всех обязательных проверок: состояние активного входа хранится в памяти; localStorage нужен только для восстановления после перезагрузки. Запросы начала входа и получения результата ограничены 15 секундами, после ошибки возможен повтор; закрытое новое окно приводит к переходу в текущем. Серверные PKCE, привязка к cookie исходного браузера и однократность входа сохранены.

Целевые проверки: 32 компонентных/серверных сценария и 12 браузерных сценариев в каждом из WebKit/Chromium (включая проверку макета на пяти размерах). Исправлена тестовая имитация Telegram bridge: её нужно ставить после загрузки настоящего self-hosted SDK. Деплой этих изменений и вход на устройстве Аннушки пока не подтверждены. Точная версия iOS/настройки её браузера неизвестны; персональные серверные логи недоступны без привязанных runtime credentials. Публичный runtime здоров; предыдущие #1311/#1314/#1315 уже присутствуют в публичной сборке. Детали и воспроизведение — AUDIT_LOG и e2e/iphone-entry.config.mjs.


## Запись гостя с сайта — 2026-11-16

Владелец запросил самостоятельное управление записью лида без регистрации, как у игроков в кабинете; затем поручил выполнить собственное ревью и слить пакет. Реализация — PR #1290: персональная ссылка после формы сайта, просмотр своей записи, отмена и перенос на открытый новичковый вечер через существующие операции участия. Для старых лидов и потерянных ссылок полный организатор создаёт новую ссылку в меню лида; прежняя перестаёт действовать. Ссылка действует 90 дней, не даёт доступа после перевода в игроки/блокировки. Знание контакта не даёт доступа к чужой записи.

Сайт сохраняет доступ локально, умеет копировать ссылку для другого устройства и убирает секретный фрагмент до инициализации аналитики. Новая возможность включается только после ответа API `booking_management: true`; до серверного релиза сохраняется прежняя запись и обращение к организатору. Реальные записи для проверки не создаются: интеграционный браузерный сценарий использует отдельную БД в памяти. Фирменное начертание в шапке и подвале уже опубликовано и проверено на 2lamafia.ru. На ревью устранены GB02 (отзыв секрета одновременно с повторной заявкой) и GB03 (CSRF cookie-запросов); 41 целевой сценарий и быстрые проверки проходят. Защита подключена к обоим входам приложения; сигнатурные запросы бота и публичная запись не получают лишнего требования cookie-токена. Автодеплой Amvera и подтверждение серверной возможности в production проверяются отдельно от слияния; до выпуска API возвращает `booking_management: false`.

## Доставка сайта и приложения — 2026-11-15

PR #1272 смёржен (bd2fde9) после всех обязательных проверок и включает gzip текстовых файлов в nginx и immutable-кеш на год только для fingerprinted Vite assets. HTML, service worker и обычные файлы сохраняют перепроверку. Локальный nginx передал входной JS 1,192,399 → 320,320 байт (−73.1%); распакованный ответ совпадает побайтно. Конфигурация production проходит nginx -t. Корректный deployed module прочитан: 1,192,399 байт, без Content-Encoding, Cache-Control public/max-age=0; новые оптимизации в публичном ответе пока не видны. Предыдущий вывод о блокировке JS был ошибкой выбора внешнего Telegram script URL. Метрики и воспроизведение: docs/audit/2026-11-15/static-delivery-*.


## Исправления общего аудита и производительность — 2026-11-15

Владелец согласовал все AF01–AF08 из отчёта PR #1268 и проверку ускорения приложения/сайта. PR #1271 смёржен (972750c) после всех обязательных проверок и исправляет их одним пакетом; 13 диагностических/контрольных сценариев теперь проходят. Владение транзакцией определяется текущим async-контекстом обёртки БД; жетоны внутри владельца сериализуются, чужие запросы входят через общую очередь. Денежные записи и составной PATCH атомарны, повторные циклы взносов имеют отдельные ключи. История production не переписывается. Доставка статических файлов завершена отдельным пакетом (раздел выше); улучшение времени загрузки в production не подтверждено.


## Continuous audit — notification payload retry (2026-11-15)

Merged PR #1267 addresses NP01: a duplicate personal notification omitting optional photo/keyboard preserves the pending payload; explicit null still clears it and sent photos remain cleared. Regression reproduces the previous loss and verifies the explicit-clear control. No schema/game-rule changes or real sends. #1263 is merged (17d844c); #1266 is merged; deployment/runtime verification remain separate.


This file is the canonical **current-state snapshot**: facts that are true now, the current queue and what waits on the owner. It does not hold a chronological history; Git commits and merged PRs own history. The full text of this file before the 2026-11-10 consolidation (old queue, per-day owner notes, historical handoffs) is preserved verbatim in [`docs/archive/PROJECT_STATE_until_2026-11-10.md`](archive/PROJECT_STATE_until_2026-11-10.md) as historical evidence only.

**Single planning document:** the current development queue lives here (and its owner-facing view in `docs/PROJECT_BOARD_RU.md`). Before treating a queue item as unfinished, confirm in current code that it is really absent.

**Status date:** 2026-11-15

**Latest release record:** AF01–AF08 (#1271), gzip/cache (#1272), and initial-route loading (#1274) are merged after all required GitHub checks. Combined source verification at 74f80d5 passes production build and 33 focused tests; all eight browser scenarios pass on the combined production preview. Amvera auto-build and runtime verification remain separate; production speed is not confirmed by local measurements.

**Deploy mode:** Amvera combined Docker application; Git merge, deployment and runtime verification are three separate states.

The **actual current main SHA belongs to Git**, not this document. Read it from remote `main` / `npm run project:status`; do not add a mutable “Current main” field here.

## Continuous functional audit — game lifecycle (2026-11-15)

Owner explicitly authorized ongoing bug discovery, regression tests and fixes without re-approval for each batch; new product features and game rules still require agreement. Merged PR #1256 (`fix/game-lifecycle-audit`) covers confirmed GL01–GL06 from [`AUDIT_LOG.md`](AUDIT_LOG.md): planned-game retry, cancellation during creation, archive/restore pricing in all evening formats, post-commit Elo failure stale pricing/payment snapshots and blocked-judge delegation. No production writes or new tables. Prior evening-lifecycle batch #1255 is merged after CI, CodeQL, Gitleaks and UI preview passed; deployment/runtime confirmation remains separate.

## Authorized functional audit — evening lifecycle (2026-11-14)

Owner authorized implementation of the continued functional audit in this conversation. Merged PR #1255 (`fix/evening-lifecycle`) closes four reproduced classes: first-application gate bypass across entry points, stale future seat reservations, edits to cancelled/settled evenings and settlement of a cancelled evening. Fixes reuse participant state/slot/seat owners; no new entities or product rules. The existing public newcomer form retains reservation before profile approval, limited to a saved lead for the selected NOVICE evening. Evidence and reproductions: [`AUDIT_LOG.md`](AUDIT_LOG.md), LC01–LC04. Local verification and exact PR status are recorded in the PR; deployment/runtime confirmation remain separate. No live data was changed.

## Continuous audit — SQLite request isolation (2026-11-15)

Owner authorized technical failure/retry/concurrency fixes. Merged PR #1259 (`fix/sqlite-request-isolation`) addresses confirmed DB01–DB03: independent wrapper statements could join another request's open transaction, expose uncommitted reads, lose acknowledged writes on rollback or be overwritten before commit. The single connection now queues all independent all/get/run/exec calls with transactions; only the current transaction owner bypasses the queue. Ownership expires after commit, so delayed callbacks cannot join a later request. Nested savepoints are preserved. oncePerDatabase avoids joining an unfinished schema guard from another request while holding the transaction. Targeted queue/savepoint/guard tests and all 4550 local tests (753 files, five existing skips) passed; CI, CodeQL, Gitleaks and UI preview passed before merge. No schema/rule/production-data changes. Independent rollback-cache package: #1258.

## Source-of-truth model

- Code/current SHA: latest remote `main`.
- Current product/deploy/storage state and current queue: this file.
- Work procedure: `AGENTS.md` + `docs/RUNBOOK.md`.
- Runtime topology: `docs/ARCHITECTURE.md`.
- Feature routing: `docs/FEATURE_MAP.md`.
- Game/product rules: `docs/BUSINESS_RULES.md`.
- Visual contract: `docs/DESIGN_SYSTEM.md`.
- Old roadmaps, old chats and old PR descriptions: historical evidence only.

**Important:** the known open PR outside current `main` is draft PR #246, which is separate scoped work for manual club players/guests and historical lineup repair. It is not part of the completed UX audit and must not be mixed into unrelated fixes. `TOURNAMENT-EVENING-001` is implemented in PR #300 and is likewise not part of `main` until merged. Old closed PR descriptions are not backlog; always compare historical work with current `main` before treating it as unfinished product work.

## Production/runtime

### Hosting

- Canonical production target: one Amvera Docker application built from `main`.
- Public origin: `https://2la-noire-chagina7x.waw0.amvera.tech`.
- The container runs nginx, Node web/API and the integrated Python Telegram bot under Supervisor.
- `/api/health` is shallow liveness.
- `/api/health/runtime` is the safe deep canonical-DB/bot/Telegram check.
- Legacy Render is retained only as historical/fallback configuration, not the canonical deployment target.
- The separate `fainta7x/mafiabot` repository is legacy and is not the source selected for the combined deployment.

### Database — critical

Canonical Amvera product storage is persistent SQLite:

`/data/mafia_crm.sqlite`

`deploy/start-web.sh` hard-pins this path on every production start. Turso is retired: runtime selection no longer uses it, and production startup rejects stale `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` variables.

Existing non-empty `/data/mafia_crm.sqlite` always wins over repository checkpoint/bootstrap data. The checkpoint is used only when the canonical file is missing or empty.

The Python bot still has legacy local state at `/data/mafia_crm.db`; it is not the canonical product database and must never replace or seed `/data/mafia_crm.sqlite`.

The production application contains a password-protected manual sandbox at `/test-login`. A signed test-session cookie switches requests from `/data/mafia_crm.sqlite` to the separate `/data/mafia_crm.test.sqlite` file while reusing the real Player Cabinet, CRM and Live Game UI. The sandbox starts from an empty schema plus synthetic seed data, never from the production checkpoint. Production sessions and background delivery workers remain attached only to the production database. A sandbox organizer login issues a `test_sandbox` organizer session that is honoured only together with the sandbox player session; it never authorizes production CRM routes (organizer session version 3 revoked all earlier tokens).

Repository checkpoint files are bootstrap/recovery artifacts only:

- `mafia_crm.checkpoint.sqlite.gz.b64`
- `mafia_crm.checkpoint.meta.json`

Canonical product backups are created by `deploy/backup-sqlite.cjs` into `/data/backups/` with SQLite's backup API and integrity verification. Use `npm run backup:verify -- <backup.sqlite>` for an isolated restore drill. Amvera's own `/data` snapshots are a separate platform-level safety layer.

Never overwrite/reset/restore a non-empty production SQLite file as a normal bug fix or deploy step.

## Current product state

### Functional audit fixes — 2026-11-14

Owner authorized continuation of the evening-lifecycle audit and implementation of its confirmed findings. Previous scope: [evening lifecycle](#authorized-functional-audit--evening-lifecycle-2026-11-14).

Owner approved implementation of FA01–FA04 from `AUDIT_LOG.md`. Merged PR #1254 (`fix/functional-audit-reliability`): serialized payment reads/writes and received partial-payment commands; game-scoped checkpoint permission for assigned judges/hosts; checkpoint compare-and-set revisions with explicit device handover; retryable CRM task projections separated from committed participant/payment actions. Local verification passed (targeted regressions, fast checks, production build, and 16 five-size checkpoint browser scenarios); all five GitHub workflows passed and the PR is merged; Amvera deployment verification is pending. No production financial history is repaired by this change. Broad entity/table migration and unrelated backlog remain outside this batch.

- **Application continuity — MERGED (#1049, 2026-10-26; verified 2026-10-27):** Home prioritizes the player's next booked evening and shows actual RSVP/reserve/exact game choices; Community/Activity/Wallet subviews restore through reload and Back; payment-summary failures offer retry and preserve clearly identified confirmed amounts; closing a draft protocol waits for a successful flush. Rating labels, meanings, hierarchy and scoring remain unchanged (Metrics changes are routing only). Final head `346064eb` passed CI, UI preview, CodeQL and Gitleaks; merged as `e9828408`. All paths are retained in main `70c3494`. #1051 was closed as duplicate. Before/after: `docs/reviews/2026-10-26-application/`. Read-only runtime health is healthy, but the mirrored runtime revision does not by itself prove this batch deployed. No new owner decision is pending for this batch; remaining verification is signed-in live use. Owner 2026-10-27 defers multi-table/load work; current single-table workflows, usability and concrete bug fixes take priority.

### Player application

The public split-vote trainer linked from Player Cabinet includes basic and advanced personal-vote questions and an interactive whole-table level. In the interactive level the player processes nominees in nomination order, assigns each of the ten seat cards once or skips a nominee, reviews the distribution, and receives one final check. Practice and exam each run for five questions; the exam ends on the first incorrect full distribution. The level also offers endless practice. Passing the basic exam unlocks advanced; passing advanced unlocks interactive and mixed endless training. Passed exams persist per authenticated player in SQLite, while anonymous visitors can only practice basic questions. Deployment of changes must be verified separately.

Implemented and connected:

- first-visit routing for actual Mafia novices versus experienced visitors: novices can choose their path and book a novice evening immediately; experienced visitors require organizer approval before self-registration;
- canonical novice progression state (`club_stage`) kept separate from playing access (`game_level`), channel-neutral Telegram/VK decision notifications and player-visible novice visit/free-price state;

- Telegram/session authentication and canonical Player Cabinet shell;
- events/calendar/registration and multi-game slot planning;
- games/history/replay (statistics and career are part of the one profile);
- rating/Elo/rating periods;
- one canonical premium player profile shared by self and other-player views, with mobile-first hero/overview, paginated completed-game history, role analytics and Elo history;
- directory/rating identities open the same state-preserving player profile so Back returns to the prior screen instead of a duplicate profile implementation;
- weighted profile-completeness state with exact missing fields, profile-update timestamps and a non-blocking Player Cabinet reminder that can be dismissed for the current visit and disappears after completion;
- player self-service editing for canonical identity/contact data, optional day/month birthday with optional year and explicit birthday privacy, while linked Telegram identity remains system-owned;
- official verified awards kept separate from application achievements, ratings and game/tournament statistics; players may only submit pending suggestions/corrections and only verified awards are visible in player/public profiles;
- premium verified showcase with owner-pinned awards plus a club-history timeline built only from verified/system facts and organizer-authored milestones;
- factual player-to-player connections calculated only from completed games, including shared-table, same-team and opponent counts;
- organizer-curated historical `invited_by` / invited-player club relationships; historical referrals are never inferred or fabricated from nicknames or game history;
- player-to-player invitations from another player's profile to an eligible upcoming evening the inviter is already attending, with duplicate/self/format/limit protection, in-app inbox/notification and durable Telegram outbox delivery; accepting an invitation never creates a booking automatically;
- wallet/tokens/shop/manual accounting plus canonical club-game betting: one eight-minute server pool per game (stakes are returned when only one side has bets), spectator-only eligibility, idempotent stake/payout/refund ledger writes, active bet/coefficient state and settled history in Player Cabinet;
- the Live Game start boundary is fail-open: after local setup validation the judge proceeds immediately, while betting synchronization reports `ready`, `disabled`, `pool_failed` or `notification_failed`; `LIVE_BETTING_ENABLED=false` remains an emergency betting-only kill switch;
- judging/conduct surfaces and speech recording;
- exactly two personal music slots in the player profile;
- staff/judge music library and playlist;
- judge game launcher and in-game music controller.

Profile-completeness, verified-award, premium-profile, referral and invitation schema changes are additive/idempotent. Historical awards and referrals are never auto-inferred; manual/historical official awards or club-referral records do not create games/tournaments or affect Elo, statistics or rankings. Birthday congratulations are not sent automatically.

The mobile Player Cabinet has been audited at narrow phone widths. Current navigation/content density, game history, profile, events, wallet, club and live-evening surfaces are the post-audit baseline; future changes should start from a reproduced issue rather than an assumed pending mobile redesign.

### Player ↔ Organizer navigation

This is **already implemented** and must not be presented as future work.

- Player Cabinet and Organizer CRM are two modes of one application.
- `src/App.tsx` owns route-level transitions between `/player/*` and `/admin/*`.
- `src/components/ProductModeSwitch.tsx` provides the bidirectional switch.
- Switching modes does not log the user out and does not bypass permissions.

### Music system

This is **already implemented** and must not be presented as an unfinished “build music database/player” project.

Implemented surfaces include:

- player personal music slots;
- persistent staff/judge music library;
- `JudgeMusicPlaylist`;
- `JudgeGameMusicController` during conducted games;
- event/live music pool behavior.

Future music work should start from a concrete missing behavior or UX request, not from an assumption that the music subsystem does not exist.

### Organizer CRM

Implemented and connected:

- **Ещё → Развитие** for experienced-player approval, novice/experienced routing, attendance/completion tracking and manual promotion to the main club;
- next-NOVICE operational timing for the Thursday 20:00 group check and Friday 15:00 decision, explicitly without automatic cancellation;

- organizer auth/entitlement tied to canonical player identity;
- Today/command center;
- evenings/calendar/workspace;
- announcements, responses and game-slot planning;
- participants, walk-ins, attendance and payments;
- tables/games/protocol workflow;
- player CRM, tasks and analytics;
- player profile integrity with completion percentage/missing-field filters, private contact/birthday data, last profile update/check state, upcoming birthdays and duplicate-safe actionable organizer tasks;
- verified official-award administration, including organizer-only manual/historical entry, explicit legacy historical import, player suggestion approval/rejection/correction and trusted automatic awards only from completed tournament data;
- commerce/admin data;
- Telegram/VK/system diagnostics;
- music administration/context links.

Recent reliability/UX work includes:

- CRM startup renders after overview/evenings are ready instead of waiting for the full player aggregate; slow startup requests are measured in the browser console;
- CRM overview is a read-only path; canonical payment reconciliation remains on game/payment mutation paths instead of rerunning across historical debts on every open/resume;
- Player Cabinet and organizer player records use the same historical-debt eligibility: completed/settled, factually attended, non-waived and still unpaid; upcoming planned payments remain separate from debt;
- regular CASUAL evenings use one canonical factual price: 100 ₽ per actually played completed game with a 400 ₽ cap; RSVP/slot plans do not create debt, regular defaults/slot estimates normalize to 100 ₽, and historical legacy charges are repaired by the idempotent CRM-PAY-003 application reconciliation rather than manual production edits;
- quick attendance/payment row actions update in place instead of refreshing the whole workspace;
- mounted roster/payment lists provide search and counter filters; clearing search restores the selected filter; staff assignment stays in a collapsed section;
- active in-progress evenings accept existing database players who arrived without prior registration;
- closed-evening payment edits remain available through the canonical payment service;
- repeated payment/pricing reconciliation is idempotent and must not create duplicate financial ledger rows;
- closeout distinguishes planned response from factual attendance;
- active-evening operations use compact primary navigation, with secondary tasks/tables/closeout grouped behind a mobile-friendly More action;
- Today prioritizes organizer attention items instead of passive empty dashboard space;
- event type/period/view/format filters remain available without presenting every filter layer at equal visual priority;
- manually added/check-in participants remain in the working roster without fabricating a positive RSVP response;
- closeout is presented as an attendance/payments/games/blockers checklist while retaining existing safeguards and exact blocker reasons;
- next-game preparation stays inside the active Evening workspace instead of forcing a navigation detour;
- Players quick segments and exact activity filters are mutually consistent, expose truthful active state, and use a fixed 3+2 phone grid rather than a horizontal micro-scroll;
- opening a player profile no longer performs a redundant hidden full-list request, and creating a manual player refreshes the visible Players list immediately;
- CRM Rating opens directly, automatically selects the current active period when available, and falls back predictably without changing rating calculations.

For CRM-PLAYER-UX-001 / PR #307, the organizer player card explicitly separates four independent concepts: `game_level` is playing skill/access, `club_role` is relationship/status in the club, `judge_level` is hosting/judging qualification, and `organizer_player_access` is the separate actual Organizer CRM entitlement. `club_role=organizer` does not grant CRM access; grant/revoke of CRM access does not modify the other three fields. A revoked identity-bound entitlement remains revoked even after a correct organizer-password login; the password-only root organizer flow is explicit and separate from player-bound authorization.

A registered external/occasional player remains a canonical account and is not a guest placeholder, even where the stored compatibility value is `club_role=guest`. A true guest placeholder has no account/profile, Elo, tokens, or Telegram/VK identity and cannot become an editable registered-player profile. Profile role edits do not alter CASUAL fee treatment: regular-evening waivers remain evening-specific.

PR #307 repository checks, tests and UI preview verify repository behavior only. They do not prove that the same revision is deployed on Amvera or that real Telegram/VK identity-bound sessions work; deployment and real runtime verification remain separate.

The requested broad CRM/cabinet/Live Game usability audit has been completed in current `main`. Do not resurrect old redesign roadmaps as backlog. Future UX work should start from a newly reproduced issue, new user feedback, or a deliberate new design request.

### Tournament evening registration — PR #300

`TOURNAMENT-EVENING-001` is implemented in PR #300 as an additive registration/preparation layer over the existing canonical tournament engine.

Repository implementation includes:

- organizer creation/editing with title, date/time, venue, canonical judge, exact 10-player capacity, entry fee, prize fund/allocation and notes;
- explicit publication/open/close registration lifecycle, readiness summary and stable `/player/events/<tournamentId>` copy link;
- Player Cabinet calendar/detail for tournament registration, reserve position, cancellation and manual payment-report status;
- first ten eligible players confirmed, deterministic FIFO reserve after capacity, judge exclusion and atomic reserve promotion on confirmed cancellation;
- organizer manual add/remove/promote/reorder with required audit reasons;
- two-stage tournament entry-fee claims where player reports `pending` and only organizer `confirmed` counts as money; tournament fees remain isolated from CASUAL pricing/debt, wallet tokens and betting;
- channel-neutral publication/promotion/payment notifications routed to at most one linked Telegram/VK channel for the canonical player identity;
- confirmed roster synchronization into `tournament_participants` before seating so the pre-existing tournament conducting/protocol/standings/awards/results/Elo/token modules remain the only tournament engine;
- additive schema plus focused regression coverage that does not rewrite synthetic historical tournament/participant state.

PR #300 is **not merged or deployed merely because this branch contains the implementation**. Historical `Турнир Богдана 1.08` remains a read-only regression reference; real production standings/compensation/awards/three-output verification and real Telegram/VK WebView screenshots remain post-merge/deploy runtime checks. See `docs/TOURNAMENT_EVENING_RUNBOOK.md`.

### Evening / Telegram response flow

Current approved behavior:

- `Буду` / `Иду` selects all current game slots automatically;
- `Приду позже` records late intent without inventing exact game choices;
- `Пока думаю` records thinking without exact game choices;
- `Не буду` clears game-slot selections;
- manual game-slot selection uses the canonical save route and is expected to persist;
- closed/past Telegram announcement history is preserved instead of overwriting the old message with only “registration closed”.

### Games and protocol recovery

Implemented:

- completed games can be opened in explicit correction mode where supported;
- pending/failed final game saves are recoverable;
- a stale local pending save is rebased onto the current server roster by seat so old local player IDs cannot silently replace the canonical roster;
- a pending game exposes protocol editing instead of trapping the organizer behind only “retry save”.

### Live Game

- **Judge training, PC presentation (2026-10-08, owner requested):** desktop tutorial uses a persistent right task rail and an isolated narrower synthetic table so instructions do not obscure actions. Laptop 1366×768 must show bottom event strip; game engine and live-production board are unchanged. PR #751; verified/deployed status must be confirmed from the exact commit and Amvera independently.


- **Judge training (2026-10-08 owner request):** training-only night tasks must vary across rounds. Don/Sheriff targets rotate among eligible living players and prefer seats not previously checked by that role; simulated killed-player protocols use 1–4 independent color guesses with optional Sheriff guess, not guaranteed to match true roles. The plan must stay stable during a night and across recovery. Live referee flow, voting rules and table geometry remain unchanged. Implementation PR is tracked in Git; deployed status is a separate verification.


The real club launcher currently provides:

- roster confirmation before role dealing;
- roles hidden by default with manual reveal, including the bare-engine fallback;
- phase-aware day/night/voting flow with explicit phase-step labels plus visible day/night and round context;
- a phone-first judge HUD that receives a dedicated full-width working row instead of being squeezed by player cards;
- voting hierarchy that separates current candidate, assigned votes, remaining votes, assigned voters and the exact next action without a nested voting scroll area;
- explicit voting/transition actions such as next candidate, finish voting, next speech, start revote and go to night;
- the automatic final-candidate vote remainder remains explicit before the judge commits the voting result;
- editable vote assignment: a voter can be moved directly between candidates, and undo restores an editable voting state;
- destructive confirmation remains limited to genuinely consequential transitions rather than routine hosting actions;
- repeated split/revote speeches only once per unchanged disputed set;
- exact raise/leave table-decision voter selections survive snapshot undo/recovery instead of being reconstructed from aggregate input;
- player actions and fouls available throughout active play where appropriate, including direct removal/PPK after a player leaves the table and PPK after removal;
- alive/killed/voted-out/removed state is textual as well as visual, while PPK remains a separate discipline marker and does not overwrite the canonical killed/removed state;
- night shot/Don/Sheriff markers scoped to their actual subphase;
- consistent Undo snapshots across voting, zero round and best-move/protocol overlays;
- actual day-starter rotation based on the previous **actual** starter, skipping absent/dead seats;
- `+30с за 2 фола` during an eligible current speech after zero round;
- protocol/best-move announcement buffers increased by five seconds;
- local session recovery;
- death/protocol work remains inside the Live Game flow rather than forcing a separate navigation context.

The club launcher also publishes a dedicated OBS Browser Source overlay:

- one stable secret URL for the main broadcast channel;
- a transparent 1920×1080 HUD with the current game number, ten player identities, roles and alive/out status;
- role emblems (owner, 2026-10-01, after a club-stream reference): neutral cards with a large portrait; the role is a round emblem on the photo — pink heart on white (мирный), black pistol on white (мафия), black hat on purple (дон), star on yellow (шериф). Seat chips elsewhere use the team colours: red, black, purple, yellow;
- the evening score in the top bar: red and black wins in the evening's other finished games (counted by the server from `protocol.winner_team`);
- «Ход игры» on the left (owner, 2026-10-01: what happened stays on screen until the end of the game) as two blocks: «Ночи» (shot or miss, Don's and Sheriff's checks; the seat colour shows the result) and «Дни» (who left and by whose hands), starting from the first night; the current night fills in live. Built from the engine's own game log (`nightLogs`), so it survives a phone reload;
- live layout (owner, 2026-10-01): «OBS и трансляция» → «Размер графики» has a 60–140 % slider and a show/hide switch for the top bar, «Ход игры» and the player cards, plus «Сбросить как было». The layout is kept in memory and in `broadcast_overlay_layout`, sent with every public frame, and the overlay applies it within a second, without a build (`BroadcastLayoutControls.tsx`, `/api/games/broadcast-overlay-layout`);
- player cards: players who left get a grey photo with an «Убит / Заголосован / Удалён» stamp; the speaker is lifted in gold; nominated players carry an orange «Выставлен · N-м» strip; the card lists how and when the player left, by whose hands (the judge's device keeps each day's last fixed vote in `mafia_live_broadcast_votes:<gameId>`), the killed player's best move and protocol; fouls are dots, technical fouls are spelled out («техфол», «большой техфол»);
- ordered nominations, with the nominating seat where available;
- voter-to-candidate assignments only after the judge fixes the voting result; partial collection is never shown;
- transient server relay only: the phone remains the recoverable Live Game source and timer ticks are not written to Turso.

Approved game behavior remains governed by `docs/BUSINESS_RULES.md`.

## Integrations

### OBS / Twitch broadcast

Connected through the Live Game modal and `/broadcast/<secret>` Browser Source route. The secret URL is returned only to an authorized organizer or the assigned judge. The public `/live` screen remains a separate safe view and must not receive roles, checks or unfinished voting detail.

The current relay is intentionally one main in-memory broadcast channel for one streamed table. A Node restart or phone connection loss leaves the last frame visible; the phone heartbeat republishes the current local snapshot after connectivity returns.

The OBS Studio remote (owner, 2026-10-01): the organizer's phone runs Live Game and the broadcast; OBS runs on the laptop in the commentary room (its camera and microphone for the commentators) with `/obs-bridge` open. The phone shows buttons for the agreed scenes «Заставка» (готовимся к игре), «Стол», «Стол + комментаторы», «Комментаторы», «Перерыв», «Итоги», mute switches for every sound input, and «Начать/Остановить эфир» and recording. The table camera must be a second device at the table (any old phone with VDO.Ninja over Wi-Fi), because the organizer's phone runs the game and the laptop is in another room. Not yet checked with real OBS. Full-frame scenes by the same secret link (owner idea 2026-10-01): `/broadcast/<secret>/lobby` for «Заставка» — «Готовимся к игре» with the next not-yet-played game's seating (today's tournament first, else today's club evening; `broadcastLobbyService.ts`, `BroadcastLobbyScreen.tsx`) — and `/broadcast/<secret>/standings` for «Итоги» — the tournament table; both links are in the active game's «OBS и трансляция» window.

### Telegram

Connected:

- Mini App/player entry;
- announcement APIs and Python bot bridge;
- response/game-slot synchronization;
- preservation of historical announcement messages after an evening closes;
- durable direct-message outbox with stable message keys, retry/backoff state, partial-failure recovery and deduplication of already-sent events;
- personal reconciliation that queues invitations/status reminders, completed game/Elo changes and betting results without requiring Player Cabinet to be opened;
- betting-open notifications to linked eligible spectators, excluding the ten seated players and canonical judge;
- organizer notification recipients: explicit `ORGANIZER_NOTIFICATION_IDS` / `ORGANIZER_CHAT_ID` win; when neither is set, alerts go to the linked Telegram accounts of players holding CRM access (`organizer_player_access`, the canonical owner by default); `ADMIN_IDS` and `BACKUP_ADMIN_ID` are not silently reused unless the dedicated backup opt-in is enabled;
- organizer Telegram settings expose recipient configuration/runtime diagnostics and an explicit test-notification action;
- synchronization/outbox paths;
- organizer runtime diagnostics;
- independent GitHub Actions runtime monitor with Telegram outage/recovery notifications when secrets are configured;
- weekly Friday calendar/announcement reconciliation.

Green CI proves the code/test/container contracts only; it does not prove the live bot token, explicit organizer recipients, webhook/runtime connectivity or deployed SHA. Verify those after Amvera deploy.

### VK

Connected in repository code:

- Player Cabinet OAuth starts at the exact `/api/integrations/player/vk/start` route used by the shared UI; public evening registration remains isolated under `/api/public` and cannot authorize the full cabinet;
- OAuth state remains browser-bound, PKCE-protected, rate-limited and one-shot, with `return_to` restricted to `/player` paths;
- production callback and confirmation links use the configured trusted public HTTPS application URL instead of trusting the request Host header;
- an authenticated player can explicitly link VK from owner-only profile/settings to the same canonical `player_id`; an identity already owned by another player is rejected without changing the current session;
- personal notifications select at most one linked external channel according to the canonical player preference;
- the durable VK message outbox starts during normal application bootstrap and immediately resumes pending/retryable rows after process restart;
- betting-open spectator notifications use the channel-neutral personal router, include VK-only eligible spectators, preserve the Telegram WebApp action and give VK recipients a Player Cabinet action link;
- organizer delivery diagnostics derive delivered/pending/failed betting state from the actual Telegram/VK channel outboxes;
- public join/live endpoints, organizer runtime diagnostics and Friday publication remain connected.

These are repository-level guarantees only. After PR #290 is merged and deployed, verify the deployed SHA plus one real VK login/link, one successful VK test notification, one permission-denied case and one betting-open notification to a VK-only test player before calling VK cabinet access live.

## Recent real-world validation

The latest real club evening reported by the user completed without a core Live Game failure after the recent game-flow fixes. The requested follow-up audit has since addressed the confirmed Player Cabinet navigation/information architecture, CRM organizer workflow, RSVP truth, mobile density, rating-entry and Live Game voting/readability issues in focused regression-tested PRs.

The betting/Telegram lifecycle from PR #273 is covered by integration acceptance tests for CRM and assigned-judge game start, one 90-second pool per game, player/judge exclusion, idempotent stake/payout/refund handling, Player Cabinet active/history state, durable Telegram retry/deduplication, personal invitation reconciliation and explicit organizer recipients.

The profile work through PRs #274–#277 is complete in `main`: weighted completeness/privacy and verified official awards are followed by one canonical premium self/public profile, completed-game/role/Elo analytics, owner-pinned verified awards, verified club history, factual completed-game connections, organizer-curated historical referrals and duplicate-safe player-to-player evening invitations with in-app plus durable Telegram delivery. Focused tests cover connection aggregation, invitation deduplication/delivery/eligibility, organizer-only referral maintenance and the earlier profile integrity/award contracts. The final #277 head passed TypeScript, lint, the full test suite, production build/container startup, Gitleaks, CodeQL and UI preview before merge.

VK-ACCESS-002 adds focused Supertest/auth/outbox/betting/channel regressions for the exact cabinet start route, separation from public join auth, restart-active VK delivery, VK-only and dual-linked betting notification routing, owner-only linking, cross-player identity conflicts and trusted public callback URLs. Repository verification is still distinct from the required post-deploy VK runtime pass.

CRM-PAY-003 adds focused pricing/reconciliation regressions for 0/1/2/3/4/5+ completed CASUAL games, legacy 600 ₽ durable repair, correction/idempotency, debt-free planned slots, CRM/Player Cabinet debt consistency and non-CASUAL isolation. Production rows such as Kawasaki's historical evenings are intentionally not claimed verified until the reviewed revision is merged, deployed and checked against the live database through normal application paths.

TOURNAMENT-EVENING-001 / PR #300 adds focused organizer/player registration, exact-capacity, reserve-promotion, canonical-roster synchronization, manual payment/audit, calendar/deep-link, one-channel notification and additive historical-schema regressions. Repository checks remain distinct from the required real `Турнир Богдана 1.08` read-only runtime comparison and Telegram/VK mobile WebView evidence after deployment.

This real-world success and automated coverage are useful evidence, but they are not substitutes for runtime verification after a new deploy. The next meaningful validation step is a manual/runtime pass against the merged `main` after deployment.


## Current queue

Closed in the 2026-11-10 cleanup (verified against code, see `docs/AUDIT_LOG.md` C01–C09): the old «Current queue (organizer flow, approved 2026-09-24)», the per-day owner-request notes of Oct–Nov 2026 and the historical handoffs. Their delivered behaviour is described in the sections above, in `docs/BUSINESS_RULES.md` and in `docs/FEATURE_MAP.md`.

Open work, in order:

1. **Live verification of the 2026-11-09 changes** — owner answers the 14-item list in `docs/LIVE_CHECK_2026-11-09.md`.
2. **Cleanup proposals awaiting the owner's «да»** — C07 «Ещё» menu: owner 2026-11-10 «пока не трогай, потом по очереди всё разберем» (note: «Деньги» = только реальные деньги; ставки/жетоны — внутриигровое; аналитика не в «Деньги»); C04 removal of the vestigial drizzle TypeScript layer (`schema.ts`, `schemaBase.ts`, `db.drizzle`, `drizzle-orm`; the `drizzle/*.sql` base migrations stay).
3. **Performance re-measure after deploy** — `/api/health/performance[/queries]` (GET-only); open: residual `telegram_sync_outbox` stall, other `sqlite_master` probes (`docs/AUDIT_LOG.md` AR05).

4. **Next task (owner, 2026-11-10): sort out the messages to the VK and Telegram groups** — what exactly is wrong is to be clarified with the owner before work.

4b. **Group messages, step 2 (owner, 2026-11-10): Telegram** — structure recorded; what is wrong and where each message goes is to be clarified with the owner.

5. **«Новости» posts (owner 2026-11-10)** — daily «Вордли» invitation (10:00 МСК) and a 3-day digest of fun bot changes: built (`botNewsPostService.ts`, entries in `server/data/botChangesDigest.ts`); verify live after deploy.

6. **Owner direction 2026-11-10 (CRM structure, not built):** everything about one kind of entity is managed in its own CRM section («Достижения», «Жетоны», «VIP», …), not inside the player card; the card keeps the player's own data and links into the sections. Scheme being agreed with the owner (see AUDIT_LOG PL08).

7. **Owner request 2026-11-10: «как ходит» from real visits** — built (`playerActivityAutoService.ts`, «Считать само»); automatic by default for everybody (the first daily run recomputes all statuses); a manual choice makes a player manual until «Считать само». **Price of a club evening by activity** — built 2026-11-11 (`docs/BUSINESS_RULES.md` → Club evening price by «как ходит»); the player sees his own price and a hint in the cabinet, on the public join page (when identified) and in the bot's personal invitation; group posts and unidentified visitors see the base price.

8. **Club finances (owner, 2026-11-11) — agreed, to build right after the newcomer funnel:** every money received is income; expenses are the spending at «Суп с Котом», entered as plain amounts (with a date); «отложить на развитие» is a sum counter with a rule «after each evening set aside X % of the profit after expenses» (e.g. 20 %); the screen lives in «Ещё → Деньги».

8b. **Newcomer funnel and welcome page (owner, 2026-11-11) — to agree the plan, then build first:** newcomers do not register through the app; the owner wants a separate page for newcomers where leads are registered and the funnel is tracked, on the fastest and clearest path for the owner, the lead and the assistant. Sources today: posts in VK/Telegram about evenings, and friends bringing friends. Page step for the lead: both ways (leave a contact without login, or sign in with Telegram/VK and pick an evening).

9. **Open question (owner, 2026-11-11):** «Резерв клуба» on «Управление ставками» — per game it is the bank minus the payouts to winners (`bettingPoolService.ts`: `reserve = totalPool − totalPayout`), shown summed over all games; the owner does not know what it is for: keep, rename or remove.

10. **Leads (owner, 2026-11-16): built** — the «Лиды» tab of «Игроки» (rules in `docs/BUSINESS_RULES.md`); refine after the owner uses it.

11. **Built (PR #1278): Elo for the opinion of the player voted out** — counts like the death protocol (owner, 2026-11-16; BUSINESS_RULES).

13. **«Испорченный телефон с рисунками» (owner, 2026-11-16): built** — a turn game passed to anyone; rules in BUSINESS_RULES. The assistant's defaults listed there are to be confirmed by the owner.

12. **Daily mini-games (owner, 2026-11-16):** «Вордли» took off — everyone comes daily. The owner wants another daily logic game of a well-known kind (not about Mafia). **Sudoku: built** (rules in BUSINESS_RULES «Daily sudoku»). Saved for later, by the owner's request: «Быки и коровы» (guess a 4-digit number), nonogram (японский кроссворд), «Слова из слова».

14. **Owner request 2026-11-16: no waiting for loading — built (both parts agreed 2026-11-17: «Да, делай оба пункта»)** — «постоянные везде подгрузки… сегодня в CRM… чтобы сразу информация показывалась без прогрузок, а прогрузки совершались независимо от того, зашёл ли человек». Server: «Сегодня», «Дела» and «Обзор» are computed every minute and kept ready (`screenPrecomputeService.ts`); device: the last screen is shown at once and refreshed in the background (`src/lib/screenCache.ts`). Rules in BUSINESS_RULES «Экраны без подгрузки».

15. **«Тайный Санта» (owner, 2026-11-17): built** — registration in the app first (player's own confirmation, «Новости» post at once), then the organizer binds the exchange evening and starts the draw among participants only; result and reminders (on the result, Mondays, 24 h before) in personal messages; «Подарок шмурдяку» — an anti-gift to someone with «Иду» outside Santa; gifts up to 1000 ₽. The assistant's defaults listed in BUSINESS_RULES are to be confirmed by the owner.

New product work is started only after the owner's «да» (AGENTS §4).

## Waiting on the owner


- Answered 2026-11-10 (board «Проект»): redesign of the cabinet/profile is cancelled (point fixes instead); night evenings at the cafe agreed; the release was checked on the phone.

Needs an answer or content from the owner before anything is built:

- VIP slider / VIP settings: how they should work.
- Idea of «causal» statistics: whether to do it and what exactly is meant.
- Cafe working hours (for evening planning).
- The novice evening of 16 October: what to record.
- Content the owner promised (art, compendium text, teaching material).
- Rating-evening vote goes only to the rating channel — confirmed by the owner 2026-11-10 (no action).
- The 14-item live check (above).
- Tasks between games (owner, 2026-11-15, postponed): which tasks (photo, recording…), a hint or a block before the next game, tied to a game or to the evening.

Everything else previously listed under «Waiting on the owner» was answered and implemented; the old wording is in the archive.

### Player-facing changes not yet announced

- 04.12: на клубном вечере можно изменять ответ и план после прихода; явка и оплата сохраняются (#1345).

- 04.12: на клубном вечере можно поправить план игр после прихода; предварительная запись организатором больше не считается явкой (#1343).

- 2026-11-29 (кандидат, ещё не выпущено): убитый в первую ночь получает личное сообщение с местами/никами дона, мафии и шерифа, когда начинается речь первого живого игрока днём.

- На сайте клуба состав выбранной игры доступен у каждого опубликованного вечера, включая клубные; сервер отдаёт только ники и количество мест.
- 2026-11-20: под кнопками приложения в сообщениях бота — «🌐 Открыть в браузере»; вход через VK работает и на айфонах (кабинет открывается сам, куда бы VK ни вернул).
- 2026-11-19: «Испорченный телефон»: в выборе «кому передать ход» игроки разбиты на группы — «Играют постоянно» (подсвечены, сверху), «Играют иногда или ещё не ходили», «Не играют или отвечают редко».
- 2026-11-19: «Проклятье на понос»: кто не ответил на приглашение бота до пятницы 10:00, получает неделю проклятья за каждое приглашение (метка в профиле и списке игроков, личное сообщение, пост в «Новостях»).


- 2026-11-16: цена клубного вечера: обычная, если вы были у нас за последние 3 недели; дороже — только если не приходили больше 3 недель.

- 2026-11-16: новая игра «Испорченный телефон с рисунками»: фраза → рисунок → подпись → …, ход передаёшь кому хочешь, в конце отгадка; 50 жетонов за ход, готовые цепочки — в приложении и в «Новостях».

- 2026-11-16: новая мини-игра «Судоку» — одно судоку в день на весь клуб, к выходным сложнее, 200 жетонов за решение, таблица дня по времени; приглашение в утреннем посте «Новостей».

- 2026-11-16: мнение заголосованного игрока теперь учитывается в Эло так же, как протокол убитого.

- 2026-11-15: итоги вечера теперь выходят и в теме «Новости» основной группы (вечер новичков — «История» в группе новичков), и во входном канале.

- 2026-11-10: «Вордли» удобнее на телефоне: клавиатура сразу под полем, клавиши одного размера, буквы можно вписывать в любую клетку (нажмите на неё), нет отдельного текстового поля.

- 2026-11-09: «MVP вечера» — новый срок. Опрос приходит в субботу в 12:00 (после пятничного вечера), голосование до вторника 21:00, дополнительное голосование между лидерами до четверга 21:00; кнопки голосования в боте приходят вместе с опросом, а не сразу после карточки вечера. Кнопки второго тура в Telegram теперь работают.
- 2026-11-09: в турнире у номинаций («Лучший мирный» и др.) теперь видны аватарки игроков.
- 2026-11-09: вопросы «Удалить игрока?», «Отменить ППК?» и подобные в протоколе и в других экранах CRM показываются окном приложения, а не системным окном, которое в Telegram могло молча не сработать.

- Трансляция: раздача ролей видна на стриме — внизу над карточками игроков подсвечен выбирающий игрок, выбранная карта переворачивается и показывает роль, а полученная роль сразу появляется на карточке игрока.
- Живая игра, подсчёт голосов: кандидат выделен градиентом и меткой «ПРОТИВ», голосовавшие показывают большую цифру за кого проголосовали, окно «Цифрами» открывается само и сворачивается; у десяти мест теперь заметно разные цвета.
- Живая игра и трансляция: выбывшие игроки тусклые, но видно, как они выбыли: «Убит» — красный прицел, «Заголосован» — тюремная решётка, «Удалён» — знак «запрещено».

- Ведущий может раздать роли виртуальными картами: выбор карты, открытие и подтверждение, отмена и перераздача; физические карты остаются доступны.

- Кандидат: напоминание показывает общий долг по вечерам; сроки ДР обновляются; при ничьей за MVP — доптур между лидерами; награда MVP — медаль.

- Кандидат: Показатели объединены в таблицу с категориями и сравнением двух игроков; в Связях — серии, новые пары, частые соперники и история общих игр с протоколами.

- Кандидат: Сообщество собрано в Игроков, Рейтинг, Связи, Историю и Мини-игры; один Сезон/Зал славы, одинаковые карточки связей, понятный расчёт Формы и сохранение старых ссылок.

- Кандидат: выбор текущего сезона/последних10 игр согласован с историей Elo; свежие турниры учитываются в недавней выборке, сумма выбранного формата не включает другие игры.

- Кандидат: даты и края графика Elo, исход партии отдельно от начисления, объём/порядок списков игр и личный результат в архиве сезонов.

- Подробное распределение голосов/проверок, последние общие партии в своих связях и понятный контекст целей/прогресс выбранного пути.

- Сообщество и Прогресс: понятные периоды и выборки, победы/игры и недавние исходы по ролям, фактическая аналитика, контекст связей, цели перед полученным и обучение по задачам (без изменения рейтингов).

- Протокол игры в кабинете — как картинка итогов в чате: у каждого игрока карточка с ролью, победой, «Эло +N · рейтинг после» и разбором, за что начислено; сверху сила команд и шанс красных. Баллы на карточке — только на рейтинговых и турнирных вечерах.

- Menu context continuation candidate: Community reopens the last rating/activity subview; metric search clears and closes predictably; public award labels and role-list extent/full names are clearer. Announceable after merge.

- Результат игры, Replay и записи речей можно повторно загрузить после ошибки. Возврат из Replay восстанавливает раскрытый протокол и место страницы; подписи возврата и прослушивания уточнены. Из текущей поставки; не объявлено.

- В настройках приглашений, уведомлений и приватности можно повторить загрузку после ошибки. Приглашения показывают сохранение и подтверждение; приватность не принимает вторую правку, пока сохраняется первая. Из текущей поставки; не объявлено.

- В рейтинге Elo можно найти игрока по нику, сохранив настоящее место; поиск в рейтинге и каталоге игроков очищается одним нажатием. Из текущей поставки; не объявлено.

- История игр: реальные изменения Elo раньше прогноза; в общем архиве можно искать среди загруженных игр; выбранные фильтры карьеры видны и сбрасываются; итоги вечера показывают настоящие номера протоколов и личный результат. Из текущей поставки; не объявлено.

- Повседневные сценарии: сумма видна перед записью, отмена сразу применяется после подтверждения; кошелёк сначала показывает конкретные оплаты; настройки поясняют сохранение и защищают изменения при уходе; обучение предлагает продолжение первым; Replay позволяет выбрать момент игры. Из этой поставки; не объявлено.

- Организатору: на «Сегодня» напоминание «Незавершённые игры» — игры прошедших вечеров, оставшиеся черновиком (их нет в профилях и Эло).
- Application continuity (merged #1049, 2026-10-26): Home shows your next registration and chosen games; Community/Wallet tabs keep their place after reload; payment-load failures offer retry; a protocol stays open if saving fails. Not announced.

- Новичкам больше не назначаются бесплатные посещения автоматически: подарок целого вечера отмечает организатор. Тариф указан в карточке вечера; запись и приглашения доступны, пока вечер открыт, в том числе после начала.
- В живой игре после слома попила можно отметить, кто его сломал, или выбрать «Не знаю».
- Судье: голосование в центре стола стало проще — одна строка кандидатов с их голосами, крупнее, без красного; карточка каждого проголосовавшего окрашена в цвет номера того, за кого он голосует (за №1 — синим, за №5 — зелёным), голос за текущего кандидата выделен рамкой.
- Судье на маленьком телефоне: «↩ отменить последнее событие» и «Журнал» — в верхней панели игры (раньше панель «События» уходила за край экрана), журнал открывается окном; кнопка «Состояние» на телефоне тоже в верхней панели.
- Судье на телефоне: кнопка «Авто» переехала в верхнюю панель игры, а название этапа в центре стола больше не обрезается («Переголосование», «Нулевая ночь» целиком); на компьютере у «Авто» снова есть надпись; статус на карточке («Речь ✓», «Убит») больше не лежит поверх ника.
- Судье: на переголосовании кнопка «Поделилось также» повторяет голоса прошлого круга одним нажатием; кнопка «Цифрами» открывает окно, где голоса вводятся по каждому кандидату цифрами, как лучший ход, и сразу видно, кто за кого уже проголосовал.
- Названия кругов в протоколе: «Нулевой круг», «Восьмёрка после оставления при 8 и двух промахов»; после правки протокола названия следующих кругов пересчитываются.

- Живая игра: перед стартом выбирается «Настройка игры» — клубная или турнирная (подставляется по типу вечера). В клубной игрок, в которого сломали попил в нулевом круге, остаётся за столом и получает 30 секунд дополнительной речи, без ЛХ.
- «Сообщество» → «Мини-игры»: сюда переехал покер, а рядом появилась шуточная «Кровь на часовой башне» — комнаты, приглашения друзей и правила (самой игры в приложении нет).
- Личный кабинет стал компактнее: история игр, итоги вечера, связи и статистика собраны в общие блоки; убрана лишняя декоративная графика, сохранены роли, результаты и переходы в протоколы. _(слито в main, #947; ждёт деплоя и проверки владельца)_

- Покер: после раздачи можно показать всем одну карту или обе; фишки летают по очереди, звуки за столом стали настоящими (щелчки фишек и карт), в покерном чате эмодзи и сообщения больше не закрывают стол, на компьютере у стола три колонки (ход раздачи, стол, чат). _(слито в main, #883; ждёт деплоя и проверки владельца на телефоне)_
- Спортивная карьера: выигранные номинации GoMafia видны рядом с результатом турнира; вторые и третьи позиции не считаются победами.
- Спортивная карьера: после подтверждения GoMafia ID автоматически появляются турниры, результаты, годы и история игр. Клубный рейтинг считается отдельно; будущие регистрации показываются только при наличии подтверждённого публичного источника (сейчас недоступны).

- Страница сыгранной игры стала понятнее: сверху итог (кто победил и как закончилась игра), блок «Ваша игра», главное (ПУ, лучший ход и сколько чёрных угадано), составы по командам с баллами (нажмите на игрока — видно, из чего баллы) и ход игры по порядку: нулевой круг, ночи и дни с голосами.

- В рейтинге «Показатели» добавлены меткость (голоса, выставления, проверки шерифа и дона, лучший ход), промахи чёрной команды («когда в чёрной команде»), «чаще всех убивают ночью» и пары «убит, когда в чёрных …». В профиле появился блок «Ночью»: сколько раз игрока убивали и при каких чёрных это случалось чаще всего.

- В профиле игрока «Подробная статистика» теперь раскрыта сразу, а над цифрами можно выбрать период (любой сезон или всё время) и формат вечера (клубный, рейтинговый, для новичков, турнир): все цифры пересчитываются под выбор. Плитка «Победы» стала «Винрейт», «В сезоне» — «Место в сезоне».

- В рейтинге появилась вкладка «Показатели»: можно выбрать, по чему смотреть рейтинг игроков (победы, винрейт, серия побед, игры, победы за красных/чёрных и по ролям, лучший ход, ПУ, нулевой круг, прирост Elo), за любой сезон или всё время и по формату вечера. Elo здесь — только прирост или минус за выбранный период.

- Если вечер продлевали и за это доплачивали, доля игрока входит в его общую оплату вечера. На карточке оплаты написано, сколько из суммы приходится на продление, и то же самое сказано в напоминании от бота.

- В покерный турнир можно войти и после старта, до конца выбранного организатором уровня (обычно 6-го). Докупка теперь по умолчанию 1000 жетонов за 1000 фишек до 6-го уровня. В карточке турнира и на странице события есть таблица уровней: блайнды и время начала каждого, а в анонсе в группе и ВК коротко указано, до какого часа можно войти и докупиться.

- Призовой фонд покерного турнира: гарантия клуба (по умолчанию 2000 жетонов) плюс все докупки (по умолчанию 200 жетонов за докупку), делится по местам 65 / 25 / 10. Размер фонда и выплаты по местам видны в карточке, на странице события и в анонсе, фонд растёт с каждой докупкой.

- Практика судейства теперь в одном месте: «Обучение → Тренажёр судьи» (учебная партия с подсказками и свободная тестовая игра). В кабинете «Ведение» остались настоящие игры, назначения и музыка, а тестовой игры там больше нет.

- Покерный турнир теперь проходит и при двух участниках (минимум по умолчанию 2): призовой фонд делится между первым и вторым местом.

- Покерный турнир можно изменить до старта (название, время, длину уровня, докупку, позднюю запись и остальное). При создании и правке рядом сразу видна таблица уровней, которая сама пересчитывается под введённые цифры: во сколько кончится турнир, до какого часа можно войти и докупиться.

- За покерным столом кнопки «−» и «+» у ползунка ставки теперь двигают ставку на пол-ББ вместо целого ББ.

- В «Разборах партий» появилась практика «Решить и высказаться»: шесть ситуаций, где нужно выбрать ход (выставить, голосовать, ответить на обвинение, вскрыться) и назвать основание.

- В школе мышления неверные ответы стали правдоподобнее: подсказок вроде «точно» и «всегда» больше нет, а в «Критическом голосе» теперь нужно самому посчитать счёт по рукам.

- О новом покерном турнире теперь сообщают в группе клуба и во ВКонтакте (по выбору организатора, можно и личным сообщением), а записавшимся приходит напоминание за полчаса до старта.

- Покерные турниры теперь видны в календаре событий (метка «Покер», отдельный фильтр): можно открыть, посмотреть условия и записаться бесплатно прямо из календаря.

- За покерным столом появился чат и эмоции: короткие сообщения и анимированные смайлы над местом игрока. Эмоции в основном задиристые («Страшно?», «Блефуешь!», «Цирк!»), есть и дружелюбные (привет, пока, GG). Чат можно выключить для себя.

- В покерном турнире можно докупиться за свои жетоны, пока открыта докупка. Победитель получает приз жетонами, кубок в профиле и ачивки, второе и третье место — медали.

- Покерный турнир теперь играется: игроки рассаживаются по столам, блайнды растут по часам турнира, вылетевшие получают место, столы по ходу объединяются до финального. Докупка, призы и кубок появятся в следующем обновлении.

- В покере появились турниры: организатор создаёт турнир, игроки записываются бесплатно, турнир стартует сам в назначенное время, если набралось минимум участников. Сама игра за столами турнира появится в следующих обновлениях.

- Ставки: окно приёма ставок стало 8 минут после старта игры (раньше 90 секунд). Если на другую команду никто не поставил, ставки возвращаются целиком.

- В голосовании нулевого круга у судьи появилась кнопка «Попил»: он выбирает двух игроков, и голоса расставляются сами по клубной схеме.

- Если мафия застрелила своего в первую ночь, у него теперь тоже есть шаг «лучший ход» — как у любого первого убитого. Баллов за него мафии не начисляется, а судья может пропустить этот шаг.

- В профиле, во вкладке «Связи», появилась «Моя команда»: с кем ты чаще играешь заодно, твои пары по ролям (дон, мафия, шериф), сложные и удобные соперники, ступени знакомства и игроки, с которыми ты ещё не играл.

- Подписи в приложении переписаны простыми словами: страницы игр, оплаты, Elo, достижений, аналитики, ставок и профиля больше не звучат как регламент.

- «Связи»: в «Сообществе» только клубные пары, команды и соперники, а твои личные связи собраны в профиле одним списком (Все / Напарники / Соперники) плюс «С последнего вечера»; все подписи переписаны простыми словами.

- Telegram-бот: команда /link и кнопка «🌐 Открыть в браузере» в меню «Ещё» дают прямую ссылку на приложение для обычного браузера (там вход через ВКонтакте; через Telegram — только из приложения внутри Telegram).

- Итоги игр в Telegram и в приложении нумеруют игры вечера только по реально проведённым: удалённая тестовая игра больше не занимает номер.

- «Обучение»: «Школа игрового мышления» — пять тем, отдельные экраны тестов, сохранение прогресса. При повторном прохождении новые игровые ситуации и номера игроков (после выпуска PR с генератором).

- Telegram-бот: «Буду» записывает на все игры, а «Приду позже» предлагает выбрать стартовую игру; главное меню подсказывает следующее действие, напоминания учитывают ответ, устаревшие кнопки ведут к актуальным вечерам.

- «Вечера»: у каждого доступного клубного вечера появилась подробная страница с участниками, столами, статусом участия и всеми партиями. Во время игры видны рассадка и ход вечера, после окончания партии — полный протокол без права редактирования. Личные роли незавершённых партий не раскрываются.

- «Вечера»: во время игры видно текущий стол, счёт команд и состав; после завершения партий можно открыть подробный протокол с голосованиями и результатами. Из итогов прошедшего вечера протокол возвращает обратно к этому вечеру.

- «Попил на троих»: в сложном уровне условие сломанного попила стало короче — сразу видно, кто не поставил руку и в кого.


- «Прогресс → Награды»: у каждого турнира свой кубок с уникальными деталями; из награды теперь можно открыть турнир и его итоги либо связанный клубный вечер.

- «Прогресс → Награды»: интерактивная объёмная трофейная витрина. На полках — реальные кубки за турниры, медали, номинации и достижения. Можно поворачивать комнату, выбирать награды и читать их историю.

- «Прогресс»: пять понятных разделов — Обзор, Карьера (Игры / Роли / Elo), Награды (достижения и история), Связи и Обучение. Уроки и тренажёры сгруппированы, есть быстрый вход в тренажёр судьи; из обучения можно вернуться в профиль.

- Достижения: истории конкретных партий, ролевые и клубные пути, закрепление любимых историй; подробные проверки и голосования, отдельно критические круги, без нулевого круга и попилов «поднять / оставить».

- «Школа мафии»: интерактивный тренажёр судьи на настоящем игровом движке: подсветка кнопок и виртуальные речи, выставления, голосования, отстрелы и проверки без записи в статистику.

Owner rule (2026-10-05, `AGENTS.md` §4): keep this list for players only; ask the owner whether to publish a digest after about ten merged PRs; clear the lines once published. The first digest (profile and games, evening awards, poker, the bot's old links, payment reminders, tournament results) was approved by the owner on 2026-10-05 for the club group in Telegram; the app has no way to post it, so the finished text was handed to the owner to post, and the lines it covered were cleared. The lines below were not in that text and wait for the next digest.

- «Связи»: новые игровые истории клуба — чёрные тройки, пары по ролям, ровные противостояния, совместные игры за оба цвета и разные составы столов.
- «Связи»: клубные пары по результатам и числу совместных игр, первые встречи с пометкой о малой выборке, участники последнего сыгранного вечера или турнира.
- «Игрок вечера»: a vote with a button right in Telegram; «Игры в цифрах» in the player profile; the season follows the club's rating period.
- Poker table: cards are dealt faster and each one flies straight to its place in the hand; bets are swept into the pot first and only then the next cards appear; moves are announced one at a time, each seat keeps its last move, and a countdown shows when the next hand starts.
- Notifications: reminders at registration, cancellations as a new post instead of rewriting the old one, retries up to two hours.
- New menu in the app: «Главная · Вечера · Сообщество · Прогресс». «Вечера» has «Скоро», «Прошедшие» and «Мои игры»; «Сообщество» has the rating, players, connections, activity and the poker table; «Прогресс» is your profile with a new «Обучение» tab. Settings moved to the gear at the top. «Главная» shows a debt for past evenings, club news and where to start learning.
- Tournament nominations (MVP and the best by role) now count the judge's extra points plus protocol points; best move, penalties, ПУ and CI do not count.
- Desktop profile: aligned header and navigation, more room for statistics, games and roles in two columns on a computer.
- Desktop cabinet: «Главная», evenings, community, wallet and settings now use the wider screen; next evening and club news are grouped separately, lists have more room.
- Shorter player cabinet pages: the «Заполни профиль» reminder is only on «Главная»; «Прогресс» opens with four key numbers (games, win %, Elo, season place) and the rest under «Подробная статистика»; «Сообщество» has a compact «твоё место» and tighter rating rows; «Активность» is split into «Форма · Матчи · Сезон · Архив» instead of one long feed; in «Вечера» the list/calendar switch and the format filter share one row.
- Poker bots read bet sizes: they always pay a cheap call (up to a quarter of the pot or a small re-raise), stop folding to min-raises and tiny bets, and judge each player's re-raises by how often he makes them. They call «push any two» with the right hands, and play tight on a short stack and looser on a deep one.
- Poker economy: a real table between people uses the same club-token wallet. Every canonical player gets a one-time 1,000-token starter grant; the buy-in/rebuy is chosen from 200 tokens (10 BB) upward, with 1,000 (50 BB) as the default, and the remaining stack returns on exit. Human-vs-human poker is token-only; training is a private one-human-plus-bots session with free chips and never touches the wallet.
- Poker invitations: from a live token table a player can see likely-available clubmates (in-app now, then best-effort VK online/last seen) and invite them to that exact lobby in Telegram. Telegram-online itself is not available to the bot. Invite cooldown is 2 minutes per sender→recipient; the deep link highlights the lobby but joining and choosing a buy-in of at least 10 BB stays explicit.



## Continuous audit — tournament protocol commit (2026-11-15)

Owner authorized ongoing functional bug discovery and fixes. The tournament path reproduced three failures: completion committed before token settlement, reopen committed before token reversal, and achievement failure preventing acknowledgement/settlement of a completed protocol. Merged PR #1257 (`fix/tournament-game-commit`) makes game/protocol/token effects transactional and treats achievements as a derived post-commit update. Four new failure/retry cases and connected protocol/token tests pass (88 tests across six files). All required GitHub checks passed before merge; deployment/runtime confirmation remains separate. No production writes or schema changes.


## Continuous audit — rollback recovery (2026-11-15)

Owner reaffirmed technical fixes across failure/retry/concurrency scenarios. Merged PR #1258 (`fix/pregame-purchase-audit`) replaces rollback-unsafe schema caches in game token checkout and participant response history with existing `oncePerDatabase`. First purchase rejected for insufficient funds or a shop-write failure now permits a funded retry; a rolled-back response no longer disables history on the next successful answer. Four regressions and 48 connected tests pass; project:verify:fast and build passed. No prices, payment rules, schema shape or production data changed. Prior game-lifecycle packages #1256/#1257 are merged with all required GitHub checks green.


## Continuous audit — personal notification delivery (2026-11-15)

Merged PR #1262 addresses ND01–ND05 from AUDIT_LOG: concurrent producers of one notification key, incomplete Telegram acknowledgements, uncertain photo fallback, stalled provider requests, and a seating summary incorrectly deduplicated after judge reassignment. Receipt validation is shared with public Telegram delivery; existing private retry budgets and cancellation holds are preserved. Judge keys include recipient identity and reuse the same judge's legacy key to avoid replaying historical summaries. No schema or game-rule changes; no real messages sent. Prior packages #1256–#1259 are merged after all required checks; runtime deployment remains a separate verification.


## Continuous audit — VK delivery confirmation (2026-11-15)

PR #1262 is merged (f96670e) after all four required workflows passed; deployment is unconfirmed. Merged PR #1265 addresses VK01/VK02: personal messages.send requires a positive numeric message ID; incomplete HTTP200 replies and HTTP408 retain bounded retries with the same stable random_id. Definite provider refusals, fallback routing and game rules stay with their current owners. Synthetic transport and real temporary queue tests cover failure/recovery without production writes or live messages.


## Assistant work tracking (owner, 2026-11-15)

Owner asked about separating ChatGPT and Claude work. Existing CRM → Ещё → Проект already displays GPT/Claude marks, as does the bot PR list; no duplicate product screen is needed. Branch convention and PR footer are defined in AGENTS.md. Audit findings and regression evidence live in AUDIT_LOG.md and linked PRs; CI verifies a commit, not authorship. Merged PR #1263 corrects PB01: UI preview checks participate in the existing readiness status when present; docs-only PRs remain supported.


## Continuous audit — VK fallback recovery (2026-11-15)

Merged PR #1266 addresses VF01: terminal VK failure, route switch and Telegram fallback creation now commit together. A Telegram INSERT failure rolls everything back, leaving VK eligible for the next worker pass; retry creates one fallback. The external VK call remains outside the SQLite transaction. Provider refusal policy and existing retry budgets are unchanged. Synthetic DB/transport reproduction; no production writes or real messages. #1263 is merged after its required checks; deployment/runtime verification remain separate.


## PF02 — первоначальная загрузка (2026-11-15)

PR #1274 смёржен (74f80d5) после всех обязательных проверок и отделяет кабинет игрока от входного JS публичного сайта и запускает загрузку /player параллельно авторизации. Замер полного статического графа: 1,234,881 → 403,195 байт; gzip 336,754 → 121,571. Восемь production-preview browser-сценариев проходят. Документ замера: docs/audit/2026-11-15/route-loading.md. Включённые в main пакеты прошли обязательные GitHub-проверки. AF01–AF08 завершены отдельным пакетом, gzip/cache также смёржен. Выкладка и реальное время загрузки ещё не подтверждены.


## Завершение пакета аудита — 2026-11-15

Исходный код объединённых пакетов проверен на 74f80d5: production build и 33 интеграционных/клиентских проверки прошли. Все восемь browser-сценариев объединённой production-preview сборки прошли. GET /api/health/runtime вернул ok для database/bot/telegram; опубликованный build.sha ab4e29cf9fccd5d64dd01a6435fc3e4113681769 не сопоставлен с GitHub SHA, поэтому выкладка и live-ускорение не объявляются проверенными. Корректная проверка публичного entry /assets/index-CQrlFcZ-.js: 1,192,399 байт без gzip и с max-age=0, без ссылки на отдельный PlayerCabinetShell chunk. Значит, оптимизации загрузки/доставки пока не видны в этом ответе; это не проверка состояния бизнес-данных. Записи кандидатов приведены к фактическому состоянию GitHub; новых исправлений приложения в завершающем документальном пакете нет.
