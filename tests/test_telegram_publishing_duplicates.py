import asyncio
import types

from aiogram.exceptions import TelegramBadRequest, TelegramNetworkError

import handlers.crm_telegram_publishing as publishing


class FakeBot:
    def __init__(self, edit_error=None):
        self.sent = []
        self.deleted = []
        self.pinned = []
        self.edit_error = edit_error
        self._next_id = 100

    async def get_me(self):
        return types.SimpleNamespace(username="noire_bot")

    async def send_message(self, **kwargs):
        await asyncio.sleep(0.01)
        self._next_id += 1
        self.sent.append(kwargs)
        return types.SimpleNamespace(message_id=self._next_id)

    async def edit_message_text(self, **kwargs):
        if self.edit_error:
            raise self.edit_error

    async def delete_message(self, chat_id, message_id):
        self.deleted.append(message_id)

    async def pin_chat_message(self, **kwargs):
        self.pinned.append(kwargs)


def _router_payload(message_id):
    async def payload():
        return {"success": True, "data": {"public_destination": {"active": True, "chat_id": "-100", "router_message_id": message_id}}}
    return payload


def test_router_is_not_reposted_after_a_temporary_edit_error(monkeypatch):
    bot = FakeBot(edit_error=TelegramNetworkError(method=None, message="timeout"))
    monkeypatch.setattr(publishing, "get_public_router_payload", _router_payload(55))
    result = asyncio.run(publishing.sync_public_router(bot))
    assert result["success"] is False
    assert bot.sent == [] and bot.pinned == []


def test_router_is_recreated_only_when_the_old_message_is_gone(monkeypatch):
    bot = FakeBot(edit_error=TelegramBadRequest(method=None, message="Bad Request: message to edit not found"))
    monkeypatch.setattr(publishing, "get_public_router_payload", _router_payload(55))

    async def saved(message_id):
        return {"success": True}
    monkeypatch.setattr(publishing, "save_public_router_message_id", saved)
    result = asyncio.run(publishing.sync_public_router(bot))
    assert result["action"] == "created"
    assert len(bot.sent) == 1 and len(bot.pinned) == 1


def _install_plan(monkeypatch, store):
    async def plan(evening_id):
        publications = [{"destination_id": "club", "chat_id": "-200", "message_id": store["message_id"]}] if store.get("message_id") else []
        return {"success": True, "data": {
            "evening": {"id": evening_id, "status": "published", "title": "Пятница", "starts_at": "2026-10-02T16:00:00Z"},
            "slots": [], "participants": [],
            "destinations": [{"id": "club", "active": True, "chat_id": "-200"}],
            "publications": publications,
            "desired_destination_ids": ["club"],
        }}
    monkeypatch.setattr(publishing, "get_evening_telegram_plan", plan)
    monkeypatch.setattr(publishing, "thematic_event_text", lambda *args, **kwargs: "Анонс")


def test_parallel_runs_publish_one_post(monkeypatch):
    store = {}
    _install_plan(monkeypatch, store)

    async def save(evening_id, destination_id, chat_id, topic_id, message_id):
        store["message_id"] = message_id
        return {"success": True}
    monkeypatch.setattr(publishing, "save_evening_telegram_publication", save)
    bot = FakeBot()

    async def both():
        return await asyncio.gather(
            publishing.sync_evening_telegram(bot, "ev1", refresh_router=False),
            publishing.sync_evening_telegram(bot, "ev1", refresh_router=False),
        )
    asyncio.run(both())
    assert len(bot.sent) == 1


def test_unsaved_post_is_removed_so_a_retry_does_not_duplicate_it(monkeypatch):
    _install_plan(monkeypatch, {})

    async def failing_save(*args):
        return {"success": False, "error": "timeout"}
    monkeypatch.setattr(publishing, "save_evening_telegram_publication", failing_save)

    async def no_sleep(_):
        return None
    monkeypatch.setattr(publishing.asyncio, "sleep", no_sleep)
    bot = FakeBot()
    result = asyncio.run(publishing.sync_evening_telegram(bot, "ev2", refresh_router=False))
    assert result["success"] is False
    assert bot.deleted == [101]


class _RecordingBot:
    def __init__(self):
        self.sent = []
        self.deleted = []

    async def get_me(self):
        return type("Me", (), {"username": "club_bot"})()

    async def send_message(self, **kwargs):
        self.sent.append(kwargs)
        return type("Message", (), {"message_id": 100 + len(self.sent)})()

    async def delete_message(self, chat_id, message_id):
        self.deleted.append((chat_id, message_id))


def _install_format_plan(monkeypatch, fmt, publications=None):
    async def plan(evening_id):
        return {"success": True, "data": {
            "evening": {"id": evening_id, "status": "published", "format": fmt, "title": "Вечер", "starts_at": "2026-10-02T16:00:00Z"},
            "slots": [], "participants": [],
            "destinations": [
                {"id": "public", "active": True, "chat_id": "-100"},
                {"id": "novice", "active": True, "chat_id": "-300", "invite_url": "https://t.me/+novice"},
                {"id": "club", "active": True, "chat_id": "-200"},
            ],
            "publications": publications or [],
            "desired_destination_ids": ["public", "novice" if fmt == "NOVICE" else "club"],
        }}

    async def save(*args):
        return {"success": True}

    monkeypatch.setattr(publishing, "get_evening_telegram_plan", plan)
    monkeypatch.setattr(publishing, "save_evening_telegram_publication", save)


def test_novice_evening_posts_the_invitation_to_the_public_group(monkeypatch):
    _install_format_plan(monkeypatch, "NOVICE")
    bot = _RecordingBot()
    asyncio.run(publishing.sync_evening_telegram(bot, "ev-n", refresh_router=False))
    by_chat = {item["chat_id"]: item["text"] for item in bot.sent}
    assert "🎓 <b>ШКОЛА СПОРТИВНОЙ МАФИИ | ТУЛА" in by_chat["-100"] and "Группа для новичков" in by_chat["-100"]
    assert "Что такое спортивная мафия" in by_chat["-100"]
    assert "Что такое спортивная мафия" not in by_chat["-300"]


def test_club_evening_keeps_the_public_group_router_only(monkeypatch):
    _install_format_plan(monkeypatch, "CASUAL", [{"destination_id": "public", "chat_id": "-100", "message_id": 7}])
    bot = _RecordingBot()
    asyncio.run(publishing.sync_evening_telegram(bot, "ev-c", refresh_router=False))
    assert [item["chat_id"] for item in bot.sent] == ["-200"]
    assert bot.deleted == [("-100", 7)]


def _setup_adoption(monkeypatch, *, completed=False, conflict=False, edit_error=None, restore_time=None):
    bot = FakeBot(edit_error=edit_error)
    bot.edits = []
    original_edit = bot.edit_message_text

    async def record_edit(**kwargs):
        bot.edits.append(kwargs)
        await original_edit(**kwargs)

    bot.edit_message_text = record_edit
    phases = []

    async def adoption(evening_id, message_url, phase, actor=None, first_game_time=None):
        assert first_game_time == restore_time
        phases.append(phase)
        assert evening_id == "event-canonical"
        assert message_url == "https://t.me/c/12345/88/99"
        if conflict:
            return {"success": False, "status": 409, "data": {"error": "конфликт"}}
        return {"success": True, "data": {
            "post": {"chat_id": "-10012345", "topic_id": 88, "message_id": 99},
            "completed": completed or phase == "finish",
            "first_game_time": restore_time,
        }}

    async def plan(evening_id, *, edit_existing_only=False):
        assert edit_existing_only
        return {"success": True, "data": {
            "evening": {"id": evening_id, "canonical_format": "CASUAL", "status": "published",
                        "title": "Пятница", "starts_at": "2026-12-25T17:00:00Z" if restore_time else "2026-12-25T18:00:00Z"},
            "slots": [], "participants": [],
            "destinations": [{"id": "club", "active": True, "chat_id": "-10012345", "topic_id": 88}],
            "desired_destination_ids": ["club"],
        }}

    monkeypatch.setattr(publishing, "club_telegram_post_adoption", adoption)
    monkeypatch.setattr(publishing, "get_evening_telegram_plan", plan)
    return bot, phases


def test_adopt_reuses_exact_post_and_canonical_buttons_without_sending(monkeypatch):
    bot, phases = _setup_adoption(monkeypatch)
    result = asyncio.run(publishing.adopt_existing_club_post(
        bot, "event-canonical", "https://t.me/c/12345/88/99", "owner",
    ))
    assert result == {"success": True, "message_id": 99}
    assert phases == ["reserve", "finish"]
    assert bot.sent == [] and bot.deleted == [] and bot.pinned == []
    [edit] = bot.edits
    assert edit["message_id"] == 99 and edit["chat_id"] == "-10012345"
    assert "21:00" in edit["text"]
    buttons = [button for row in edit["reply_markup"].inline_keyboard for button in row]
    assert [button.callback_data for button in buttons[:4]] == [
        f"evr:event-canonical:{answer}" for answer in ("going", "late", "thinking", "declined")
    ]
    assert buttons[4].url == "https://t.me/noire_bot?start=event_event-canonical"


def test_adopt_restored_first_game_edits_only_existing_post(monkeypatch):
    bot, phases = _setup_adoption(monkeypatch, restore_time="20:00")
    result = asyncio.run(publishing.adopt_existing_club_post(
        bot, "event-canonical", "https://t.me/c/12345/88/99", "owner", "20:00",
    ))
    assert result == {"success": True, "message_id": 99, "first_game_time": "20:00"}
    assert phases == ["reserve", "finish"]
    assert not bot.sent and not bot.deleted and not bot.pinned
    [edit] = bot.edits
    assert "20:00" in edit["text"] and "21:00" not in edit["text"]


def test_adopt_missing_message_never_creates_a_replacement(monkeypatch):
    bot, phases = _setup_adoption(monkeypatch, edit_error=TelegramBadRequest(method=None, message="message to edit not found"))
    result = asyncio.run(publishing.adopt_existing_club_post(
        bot, "event-canonical", "https://t.me/c/12345/88/99", "owner",
    ))
    assert result["status"] == 404
    assert phases == ["reserve"]
    assert not bot.sent and not bot.deleted and not bot.pinned


def test_adopt_reports_saved_schedule_when_telegram_edit_fails(monkeypatch):
    bot, phases = _setup_adoption(
        monkeypatch, restore_time="20:00",
        edit_error=TelegramBadRequest(method=None, message="message to edit not found"),
    )
    result = asyncio.run(publishing.adopt_existing_club_post(
        bot, "event-canonical", "https://t.me/c/12345/88/99", "owner", "20:00",
    ))
    assert result["status"] == 404 and "в crm первая игра уже возвращена на 20:00" in result["error"].lower()
    assert phases == ["reserve"]
    assert not bot.sent and not bot.deleted and not bot.pinned


def test_adopt_already_completed_or_conflicting_link_does_not_edit(monkeypatch):
    for options, success in [({"completed": True}, True), ({"conflict": True}, False)]:
        bot, phases = _setup_adoption(monkeypatch, **options)
        result = asyncio.run(publishing.adopt_existing_club_post(
            bot, "event-canonical", "https://t.me/c/12345/88/99", "owner",
        ))
        assert result["success"] is success
        assert phases == ["reserve"] and not bot.edits and not bot.sent and not bot.deleted and not bot.pinned


def test_normal_sync_does_not_publish_during_pending_adoption(monkeypatch):
    bot = FakeBot()

    async def plan(_):
        return {"success": True, "data": {"club_post_adoption": {"completed_at": None}}}

    async def no_router(_):
        raise AssertionError("router must not refresh")

    monkeypatch.setattr(publishing, "get_evening_telegram_plan", plan)
    monkeypatch.setattr(publishing, "sync_public_router", no_router)
    assert asyncio.run(publishing.sync_evening_telegram(bot, "event-canonical")) == {
        "success": False, "error": "club_post_adoption_pending", "club_post_only": True,
    }
    assert not bot.sent and not bot.deleted and not bot.pinned


def test_followup_for_adopted_post_never_refreshes_router_cleans_or_replaces(monkeypatch):
    bot = FakeBot(edit_error=TelegramBadRequest(method=None, message="message to edit not found"))
    post = {"chat_id": "-10012345", "topic_id": 88, "message_id": 99}

    async def plan(evening_id):
        return {"success": True, "data": {
            "evening": {"id": evening_id, "canonical_format": "CASUAL", "status": "published",
                        "title": "Пятница", "starts_at": "2026-12-25T18:00:00Z"},
            "slots": [], "participants": [],
            "destinations": [{"id": "club", "active": True, "chat_id": "-10012345", "topic_id": 88}],
            "desired_destination_ids": ["club", "public"],
            "publications": [{"destination_id": "club", **post},
                             {"destination_id": "public", "chat_id": "-10012346", "message_id": 100}],
            "club_post_adoption": {"completed_at": "2026-12-22T11:00:00Z", **post},
        }}

    async def no_router(_):
        raise AssertionError("router must not refresh")

    monkeypatch.setattr(publishing, "get_evening_telegram_plan", plan)
    monkeypatch.setattr(publishing, "sync_public_router", no_router)
    result = asyncio.run(publishing.sync_evening_telegram(bot, "event-canonical"))
    assert not result["success"]
    assert result["results"] == [{"destination_id": "club", "action": "edit_failed", "success": False}]
    assert not bot.sent and not bot.deleted and not bot.pinned

def test_unchanged_telegram_edit_is_distinct_from_verified_edit():
    bot = FakeBot(edit_error=TelegramBadRequest(method=None, message="message is not modified"))
    assert asyncio.run(publishing._edit_message_status(bot, "-100123", 29320, "Текст", None)) == "unchanged"


def test_adopted_post_refresh_does_not_run_legacy_stats_writer(monkeypatch):
    from handlers import crm_group_stats

    async def sync(*args, **kwargs):
        return {"success": True, "club_post_only": True}

    async def unexpected_legacy_read(*args):
        raise AssertionError("an adopted post must not reach the legacy writer")

    monkeypatch.setattr(crm_group_stats, "sync_evening_telegram", sync)
    monkeypatch.setattr(crm_group_stats, "get_evening_announcement_state", unexpected_legacy_read)
    assert asyncio.run(crm_group_stats.refresh_crm_group_stats(FakeBot(), "evening"))
