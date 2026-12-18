import asyncio
import datetime
import hmac
import logging
import os

from aiogram import BaseMiddleware, Bot, Dispatcher
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import FSInputFile, Update
from aiohttp import web

import admin
import config
import database as db
from commands import setup_bot_commands
from database import init_db
from handlers import achievements
from handlers import admin_crm, organizer_lead
from handlers import legacy_retired_actions
from handlers import crm_booking
from handlers import organizer_quick_actions
from handlers import crm_evening_response, telegram_game_picker
from handlers import profile
from handlers import registration
from handlers import bot_home
from handlers import start_profile
from handlers import telegram_admin_tools
from handlers.crm_evening_announcement import send_crm_evening_announcement, send_crm_evening_reminders
from handlers.crm_recruitment_publishing import send_crm_evening_recruitment
from handlers.crm_telegram_publishing import (
    adopt_existing_club_post,
    sync_evening_telegram,
    sync_public_router,
    test_telegram_destination,
)
from handlers.crm_tournament_publishing import sync_tournament_telegram
from organizer_notifications import organizer_notification_task
from github_pr_notifications import github_pr_notification_task, router as github_pr_router
from runtime_alerts import runtime_alert_task


class MyLoggerMiddleware(BaseMiddleware):
    async def __call__(self, handler, event: Update, data):
        if event.message:
            user = event.message.from_user
            print(
                f"📩 СООБЩЕНИЕ | {user.full_name} (@{user.username}) "
                f"| ID: {user.id} | Текст: {event.message.text}"
            )
        elif event.callback_query:
            user = event.callback_query.from_user
            print(
                f"🔘 КНОПКА | {user.full_name} (@{user.username}) "
                f"| ID: {user.id} | Нажал: {event.callback_query.data}"
            )
        return await handler(event, data)


logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

bot = None
dp = None


async def on_startup():
    global bot, dp
    await init_db()
    logger.info("✅ БД инициализирована")
    await setup_bot_commands(bot)
    logger.info("✅ Команды для меню установлены!")
    webhook_url = f"{config.WEBHOOK_URL}/webhook"
    # Do not delete the webhook before setting it. During an Amvera rolling deploy
    # the old and new bot replicas overlap; deleting here creates an avoidable gap
    # and dropping pending updates can lose Telegram events.
    await bot.set_webhook(webhook_url, allowed_updates=["message", "callback_query"])
    logger.info(f"✅ Вебхук установлен: {webhook_url}")


async def on_shutdown():
    global bot
    # Never delete the shared production webhook on process shutdown. In a rolling
    # deploy, the retiring replica can shut down after the replacement has already
    # installed the same webhook, and an unconditional delete would remove the new
    # replica's webhook too.
    await bot.session.close()
    logger.info("✅ Бот остановлен без удаления production webhook")


async def handle_webhook(request):
    global dp, bot
    try:
        update_data = await request.json()
        update = Update(**update_data)
        await dp.feed_update(bot, update)
        return web.Response(status=200)
    except Exception as e:
        logger.error(f"Ошибка обработки вебхука: {e}", exc_info=True)
        return web.Response(status=200)


def _crm_request_authorized(request: web.Request) -> bool:
    expected = str(config.BOT_API_SECRET or "")
    provided = str(request.headers.get("X-Bot-Token") or "")
    return bool(expected and provided and hmac.compare_digest(expected, provided))


def _announcement_result_response(result: dict):
    if result.get("success"):
        return web.json_response(result)
    if result.get("error") == "closed":
        return web.json_response(result, status=409)
    if result.get("error") in {"not_found", "evening_unavailable", "destination_not_found"}:
        return web.json_response(result, status=404)
    if result.get("error") in {"chat_id_missing", "invalid", "already_full"}:
        return web.json_response(result, status=400)
    return web.json_response(result, status=502)


async def handle_crm_group_announcement_request(request: web.Request):
    global bot
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    evening_id = str(request.match_info.get("evening_id") or "").strip()
    if not evening_id:
        return web.json_response({"error": "evening_id_required"}, status=400)
    return _announcement_result_response(await send_crm_evening_recruitment(bot, evening_id))


async def handle_crm_evening_announcement_request(request: web.Request):
    global bot
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    evening_id = str(request.match_info.get("evening_id") or "").strip()
    if not evening_id:
        return web.json_response({"error": "evening_id_required"}, status=400)
    return _announcement_result_response(await send_crm_evening_announcement(bot, evening_id))


async def handle_crm_evening_reminder_request(request: web.Request):
    global bot
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    evening_id = str(request.match_info.get("evening_id") or "").strip()
    if not evening_id:
        return web.json_response({"error": "evening_id_required"}, status=400)
    return _announcement_result_response(await send_crm_evening_reminders(bot, evening_id))


async def handle_crm_club_post_adoption_request(request: web.Request):
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    try:
        body = await request.json()
        message_url, actor = body["message_url"], body["actor"]
        first_game_time = body.get("first_game_time")
        if not isinstance(message_url, str) or not isinstance(actor, str) or len(message_url) > 160 or len(actor) > 160:
            raise ValueError("invalid input")
        if first_game_time is not None and (not isinstance(first_game_time, str) or len(first_game_time) != 5):
            raise ValueError("invalid first game time")
    except (ValueError, KeyError, TypeError):
        return web.json_response({"error": "Некорректная ссылка на сообщение."}, status=400)
    result = await adopt_existing_club_post(bot, request.match_info["evening_id"], message_url, actor, first_game_time)
    return web.json_response(result, status=200 if result.get("success") else result.get("status", 502))


async def handle_crm_telegram_sync_request(request: web.Request):
    global bot
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    evening_id = str(request.match_info.get("evening_id") or "").strip()
    if not evening_id:
        return web.json_response({"error": "evening_id_required"}, status=400)
    return _announcement_result_response(await sync_evening_telegram(bot, evening_id))


async def handle_crm_tournament_sync_request(request: web.Request):
    global bot
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    tournament_id = str(request.match_info.get("tournament_id") or "").strip()
    if not tournament_id:
        return web.json_response({"error": "tournament_id_required"}, status=400)
    return _announcement_result_response(await sync_tournament_telegram(bot, tournament_id))


async def handle_crm_public_router_sync_request(request: web.Request):
    global bot
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    return _announcement_result_response(await sync_public_router(bot))


async def handle_crm_telegram_test_request(request: web.Request):
    global bot
    if not _crm_request_authorized(request):
        return web.json_response({"error": "unauthorized"}, status=401)
    if bot is None:
        return web.json_response({"error": "bot_not_ready"}, status=503)
    destination_id = str(request.match_info.get("destination_id") or "").strip()
    if not destination_id:
        return web.json_response({"error": "destination_id_required"}, status=400)
    return _announcement_result_response(await test_telegram_destination(bot, destination_id))


def _root_router(router):
    """Return the top-level aiogram Router for a possibly nested router tree."""
    current = router
    seen = set()
    while getattr(current, "parent_router", None) is not None:
        marker = id(current)
        if marker in seen:
            raise RuntimeError("Circular aiogram router nesting detected")
        seen.add(marker)
        current = current.parent_router
    return current


def setup_handlers():
    """Register every aiogram router tree exactly once."""
    global dp, bot
    dp.update.outer_middleware(MyLoggerMiddleware())
    admin.setup_admin_handlers(bot)

    ordered_routers = [
        # Intercept stale Telegram keyboards/callbacks before every legacy business
        # router, including the old judge-management router backed by mafia_crm.db.
        legacy_retired_actions.router,
        organizer_lead.router,
        admin_crm.router,
        telegram_admin_tools.router,
        github_pr_router,
        admin.router,
        registration.router,
        bot_home.router,
        start_profile.router,
        profile.router,
        crm_evening_response.router,
        telegram_game_picker.router,
        crm_booking.router,
        achievements.router,
        organizer_quick_actions.router,
    ]

    roots = []
    root_ids = set()
    for router in ordered_routers:
        root = _root_router(router)
        marker = id(root)
        if marker in root_ids:
            continue
        root_ids.add(marker)
        roots.append(root)

    for root in roots:
        dp.include_router(root)

    logger.info("✅ Aiogram роутеры подключены: %s корневых деревьев", len(roots))


async def daily_backup_task():
    global bot
    while True:
        now = datetime.datetime.now()
        next_backup = now.replace(hour=3, minute=0, second=0, microsecond=0)
        if now >= next_backup:
            next_backup += datetime.timedelta(days=1)
        wait_seconds = (next_backup - now).total_seconds()
        logger.info(f"⏰ Следующий бэкап через {wait_seconds/3600:.1f} часов")
        await asyncio.sleep(wait_seconds)
        if bot is None:
            logger.error("❌ Бот не инициализирован, бэкап не создан")
            continue
        backup_path = await db.create_backup_file()
        if backup_path:
            try:
                await bot.send_document(
                    config.BACKUP_ADMIN_ID,
                    FSInputFile(backup_path),
                    caption="📁 **Ежедневный бэкап**\n\n"
                            f"📅 Дата: {datetime.datetime.now().strftime('%d.%m.%Y %H:%M:%S')}",
                    parse_mode="Markdown"
                )
                logger.info(f"✅ Бэкап отправлен админу {config.BACKUP_ADMIN_ID}")
            except Exception as e:
                logger.error(f"❌ Ошибка отправки бэкапа: {e}")
            finally:
                await db.delete_temp_file(backup_path)


async def public_router_refresh_task():
    global bot
    await asyncio.sleep(20)
    while True:
        if bot is not None:
            try:
                result = await sync_public_router(bot)
                if not result.get("success"):
                    logger.warning("⚠️ Не удалось обновить публичный Telegram-маршрутизатор: %s", result.get("error"))
            except Exception as exc:
                logger.warning("⚠️ Ошибка фонового обновления Telegram-маршрутизатора: %s", exc)
        await asyncio.sleep(60 * 30)


async def start_webhook():
    global bot, dp
    storage = MemoryStorage()
    bot = Bot(token=config.TOKEN)
    dp = Dispatcher(storage=storage)
    setup_handlers()

    try:
        from bot_api import check_backend_connection
        res = await check_backend_connection()
    except Exception as e:
        res = {"success": False, "message": str(e)}

    if res.get("success"):
        logger.info(f"🔌 [Backend API] Связь с бэкендом успешно установлена! Service: {res.get('service')}, API Version: {res.get('api_version')}")
    else:
        logger.warning(f"⚠️ [Backend API] Не удалось установить связь с бэкендом: {res.get('message')}. Бот продолжает работу в автономном режиме.")

    # Canonical product backups are owned by the Node sqlite-backup worker and
    # stored under /data/backups. Do not start the legacy Python DB backup here:
    # it targets mafia_crm.db, which is not the canonical product database.
    asyncio.create_task(public_router_refresh_task())
    asyncio.create_task(organizer_notification_task(bot))
    asyncio.create_task(github_pr_notification_task(bot))
    asyncio.create_task(runtime_alert_task(bot))
    logger.info("ℹ️ Бэкапы product SQLite выполняет отдельный sqlite-backup worker")
    logger.info("✅ Автообновление публичного Telegram-маршрутизатора запущено")
    logger.info("✅ CRM-уведомления организатора запущены")
    logger.info("✅ Runtime-уведомления организатора запущены")

    app = web.Application()
    app.router.add_post("/webhook", handle_webhook)
    app.router.add_post("/crm/evenings/{evening_id}/announce", handle_crm_evening_announcement_request)
    app.router.add_post("/crm/evenings/{evening_id}/announce-group", handle_crm_group_announcement_request)
    app.router.add_post("/crm/evenings/{evening_id}/remind-unanswered", handle_crm_evening_reminder_request)
    app.router.add_post("/crm/evenings/{evening_id}/adopt-club-post", handle_crm_club_post_adoption_request)
    app.router.add_post("/crm/evenings/{evening_id}/sync-telegram", handle_crm_telegram_sync_request)
    app.router.add_post("/crm/tournaments/{tournament_id}/sync-telegram", handle_crm_tournament_sync_request)
    app.router.add_post("/crm/telegram/sync-public", handle_crm_public_router_sync_request)
    app.router.add_post("/crm/telegram/test/{destination_id}", handle_crm_telegram_test_request)
    app.router.add_get("/health", lambda request: web.Response(text="OK"))
    app.on_startup.append(lambda _: on_startup())
    app.on_shutdown.append(lambda _: on_shutdown())

    port = int(os.environ.get("PORT", 8080))
    runner = web.AppRunner(app)
    await runner.setup()
    site = web.TCPSite(runner, host="0.0.0.0", port=port)
    await site.start()

    logger.info(f"🚀 Бот запущен на порту {port} в режиме webhook")
    logger.info(f"📍 Вебхук URL: {config.WEBHOOK_URL}/webhook")
    await asyncio.Event().wait()


async def start_polling():
    global bot, dp
    storage = MemoryStorage()
    bot = Bot(token=config.TOKEN)
    dp = Dispatcher(storage=storage)
    setup_handlers()

    try:
        from bot_api import check_backend_connection
        res = await check_backend_connection()
    except Exception as e:
        res = {"success": False, "message": str(e)}

    if res.get("success"):
        logger.info(f"🔌 [Backend API] Связь с бэкендом успешно установлена! Service: {res.get('service')}, API Version: {res.get('api_version')}")
    else:
        logger.warning(f"⚠️ [Backend API] Не удалось установить связь с бэкендом: {res.get('message')}. Бот продолжает работу в автономном режиме.")

    await init_db()
    logger.info("✅ БД инициализирована")
    await bot.delete_webhook(drop_pending_updates=True)
    asyncio.create_task(public_router_refresh_task())
    asyncio.create_task(organizer_notification_task(bot))
    asyncio.create_task(github_pr_notification_task(bot))
    asyncio.create_task(runtime_alert_task(bot))

    logger.info("✅ CRM-уведомления организатора запущены")
    logger.info("✅ Runtime-уведомления организатора запущены")
    logger.info("🚀 Бот запущен в режиме polling (локально)")
    await dp.start_polling(bot)


if __name__ == "__main__":
    try:
        USE_WEBHOOK = os.environ.get("USE_WEBHOOK", "False").lower() == "true"
        if USE_WEBHOOK:
            asyncio.run(start_webhook())
        else:
            asyncio.run(start_polling())
    except KeyboardInterrupt:
        print("❌ Бот выключен")
