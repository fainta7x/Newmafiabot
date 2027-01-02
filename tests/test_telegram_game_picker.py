import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.types import Message

from handlers import telegram_game_picker as picker
from handlers.bot_home import evening_view
from handlers.crm_telegram_publishing import _event_link_keyboard

EVENING = "11111111-2222-3333-4444-555555555555"
SLOTS = [
    {"id": "s1", "slot_number": 1, "selected": True},
    {"id": "s2", "slot_number": 2, "selected": True},
    {"id": "s3", "slot_number": 3, "selected": False},
]


def buttons(markup):
    return [button for row in markup.inline_keyboard for button in row]


def test_announcement_entry_preserves_quick_answers():
    group = buttons(_event_link_keyboard(EVENING, f"https://t.me/club_bot?start=event_{EVENING}"))
    assert [b.callback_data for b in group[:4]] == [f"evr:{EVENING}:{s}" for s in ("going", "late", "thinking", "declined")]
    assert "start=event_" in group[-1].url
    private = buttons(evening_view({"id": EVENING})[1])
    assert any(b.callback_data == f"evg:{EVENING}" and not b.web_app for b in private)


def test_open_from_group_toggle_and_save_two_nonadjacent_games(monkeypatch):
    async def scenario():
        picker._drafts.clear()
        get_slots = AsyncMock(return_value={"success": True, "data": {"slots": SLOTS}})
        save_slots = AsyncMock(return_value={"success": True})
        monkeypatch.setattr(picker, "get_evening_slots", get_slots)
        monkeypatch.setattr(picker, "save_evening_slots", save_slots)
        monkeypatch.setattr(picker, "refresh_crm_group_stats", AsyncMock())
        bot = SimpleNamespace(send_message=AsyncMock())
        callback = SimpleNamespace(data=f"evg:{EVENING}", from_user=SimpleNamespace(id=501),
                                   message=SimpleNamespace(chat=SimpleNamespace(type="supergroup")), answer=AsyncMock())
        await picker.choose_games(callback, bot)
        get_slots.assert_awaited_once_with(EVENING, 501)
        assert bot.send_message.await_args.args[0] == 501
        initial = buttons(bot.send_message.await_args.kwargs["reply_markup"])
        assert [b.text.startswith("✅") for b in initial[:3]] == [True, True, False]
        assert all(not b.url and not b.web_app and len(b.callback_data.encode()) <= 64 for b in initial)
        monkeypatch.setattr(Message, "edit_reply_markup", AsyncMock())
        monkeypatch.setattr(Message, "edit_text", AsyncMock())
        message = Message.model_construct(chat=SimpleNamespace(type="private"))
        callback.message = message
        callback.from_user.id = 502  # Another player cannot use this draft.
        callback.data = initial[-1].callback_data
        await picker.edit_games(callback, bot)
        save_slots.assert_not_awaited()
        callback.from_user.id = 501
        for button in initial[1:3]:
            callback.data = button.callback_data
            await picker.edit_games(callback, bot)
        save_slots.assert_not_awaited()
        callback.data = initial[-1].callback_data
        await picker.edit_games(callback, bot)
        save_slots.assert_awaited_once_with(EVENING, 501, ["s1", "s3"])
        assert "1, 3" in Message.edit_text.await_args.args[0]
        await picker.edit_games(callback, bot)
        save_slots.assert_awaited_once()

    asyncio.run(scenario())


def test_first_application_opens_app_instead_of_repeating_bot_registration(monkeypatch):
    async def scenario():
        monkeypatch.setattr(picker, "get_evening_slots", AsyncMock(return_value={"success": False, "error": "first_application_required"}))
        monkeypatch.setattr(picker.bot_menu, "player_app_url", lambda path: "https://app.example.org" + path)
        bot = SimpleNamespace(send_message=AsyncMock())
        assert await picker.open_game_picker(bot, 501, EVENING) is None
        args = bot.send_message.await_args
        assert args.args[0] == 501
        assert "дождись решения организатора" in args.args[1]
        assert buttons(args.kwargs["reply_markup"])[0].web_app.url == f"https://app.example.org/player/events?event={EVENING}"
    asyncio.run(scenario())


def test_quick_answer_explains_distinct_backend_errors(monkeypatch):
    import bot_api
    from handlers import crm_evening_response as handler

    class Response:
        def __init__(self,status,body):
            self.status=status
            self.body=body
        async def __aenter__(self): return self
        async def __aexit__(self,*_): pass
        async def json(self): return self.body

    class Session:
        def __init__(self,response): self.response=response
        async def __aenter__(self): return self
        async def __aexit__(self,*_): pass
        def post(self,*_,**__): return self.response

    monkeypatch.setattr(bot_api,"BOT_API_BASE_URL","https://backend.example")
    monkeypatch.setattr(bot_api,"BOT_API_SECRET","synthetic-bot-token")
    monkeypatch.setattr(handler,"refresh_crm_group_stats",AsyncMock())
    cases = [
        (404,{"code":"closed","error":"Вечер не найден"},"Этот вечер уже закрыт"),
        (404,{"code":"player_not_found","error":"Игрок не найден"},"Профиль клуба не найден"),
        (403,{"code":"first_application_required","error":"Сначала выберите путь"},"Сначала подай заявку на первый вечер в приложении"),
        (409,{"code":"attendance_locked"},"Явка на этот вечер уже отмечена"),
        (401,{"error":"Invalid token"},"Не удалось сохранить ответ"),
    ]
    async def scenario():
        mismatches=[]
        for status,body,expected in cases:
            monkeypatch.setattr(bot_api.aiohttp,"ClientSession",lambda **_:Session(Response(status,body)))
            callback=SimpleNamespace(data=f"evr:{EVENING}:going",from_user=SimpleNamespace(id=501),answer=AsyncMock(),message=None)
            await handler.handle_crm_evening_response(callback,SimpleNamespace())
            callback.answer.assert_awaited_once()
            if expected not in callback.answer.await_args.args[0]:
                mismatches.append((status,body,callback.answer.await_args.args))
            assert callback.answer.await_args.kwargs["show_alert"] is True
        handler.refresh_crm_group_stats.assert_not_awaited()
        assert not mismatches, mismatches
    asyncio.run(scenario())


def test_late_answer_explains_stale_event_or_first_application(monkeypatch):
    from handlers import crm_evening_response as handler
    async def scenario():
        monkeypatch.setattr(handler,"get_evening_slots",AsyncMock(return_value={"success":False,"error":"closed"}))
        callback=SimpleNamespace(data=f"evr:{EVENING}:late",from_user=SimpleNamespace(id=501),answer=AsyncMock(),message=None)
        bot=SimpleNamespace(send_message=AsyncMock())
        await handler.handle_crm_evening_response(callback,bot)
        stale_message=callback.answer.await_args.args[0]
        bot.send_message.assert_not_awaited()
        monkeypatch.setattr(handler,"get_evening_slots",AsyncMock(return_value={"success":True,"data":{"slots":SLOTS}}))
        monkeypatch.setattr(handler,"submit_evening_response",AsyncMock(return_value={"success":False,"error":"first_application_required"}))
        callback.data=f"evlate:{EVENING}:2"
        callback.answer.reset_mock()
        await handler.choose_late_start(callback,bot)
        first_message=callback.answer.await_args.args[0]
        handler.submit_evening_response.assert_awaited_once_with(EVENING,501,"late",starting_slot_id="s2")
        assert "вечер уже закрыт" in stale_message and "Сначала подай заявку на первый вечер в приложении" in first_message, (stale_message,first_message)
    asyncio.run(scenario())
