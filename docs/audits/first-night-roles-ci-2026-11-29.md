# Исправление CI раскрытия ролей, 2026-11-29

PR #1325: openEveningSingleOwner обнаружил копирование published/active в firstNightRoleMessageService.ts. Исправлено использованием канонического OPEN_EVENING_STATUSES; поведение статусов сохранено. 35 целевых проверок (firstNightRoleMessage и openEveningSingleOwner) прошли. Производственные данные и сообщения не изменялись. Ожидаются повторные CI и выпуск.
