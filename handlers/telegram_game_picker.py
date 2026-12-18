"""Private Telegram keyboard for the same exact game plan used by the player app."""
import asyncio
from dataclasses import dataclass, field
from secrets import token_urlsafe
from time import monotonic
from datetime import datetime
from zoneinfo import ZoneInfo

from aiogram import Bot, F, Router
from aiogram.enums import ChatType
from aiogram.exceptions import TelegramBadRequest
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message

from bot_api import get_evening_slots, save_evening_slots
import bot_menu
from crm_evening_keyboard import crm_evening_response_kb
from handlers.crm_group_stats import refresh_crm_group_stats

router = Router()
_TITLE = "🎯 Выбери игры и нажми «Сохранить»."
_TTL = 20 * 60


@dataclass
class Draft:
    owner: int
    evening_id: str
    slots: list[dict]
    selected: set[str]
    expires: float = field(default_factory=lambda: monotonic() + _TTL)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


_drafts: dict[str, Draft] = {}


def _keyboard(key: str, draft: Draft) -> InlineKeyboardMarkup:
    rows = []
    for index, slot in enumerate(draft.slots):
        selected = str(slot["id"]) in draft.selected
        try:
            time = datetime.fromisoformat(str(slot["starts_at"]).replace("Z", "+00:00")).astimezone(ZoneInfo("Europe/Moscow")).strftime("%H:%M")
        except (KeyError, TypeError, ValueError):
            time = ""
        label = f"{'✅' if selected else '⬜'} Игра №{slot['slot_number']}" + (f" · {time}" if time else "")
        rows.append([InlineKeyboardButton(text=label, callback_data=f"evgd:{key}:{index}:{int(not selected)}")])
    rows.append([InlineKeyboardButton(text="Сохранить", callback_data=f"evgd:{key}:save")])
    return InlineKeyboardMarkup(inline_keyboard=rows)


async def open_game_picker(bot: Bot, owner: int, evening_id: str) -> str | None:
    result = await get_evening_slots(evening_id, owner)
    if not result.get("success"):
        if result.get("error") == "first_application_required":
            text = "Сначала подай заявку на первый вечер в приложении. Если заявка уже подана — дождись решения организатора."
            markup = bot_menu.app_inline_keyboard(bot_menu.event_app_path(evening_id), "Открыть запись в приложении")
            if markup is None:
                return text
            await bot.send_message(owner, text, reply_markup=markup)
            return None
        return {
            "player_not_found": "Сначала создай или привяжи профиль через /start.",
            "closed": "Запись на этот вечер закрыта.",
        }.get(result.get("error"), "Не удалось открыть список игр. Попробуй ещё раз.")
    slots = result["data"]["slots"]
    if not slots:
        return "На этот вечер нет открытых игр."
    for key, draft in list(_drafts.items()):
        if not draft.lock.locked() and (draft.expires <= monotonic() or (draft.owner, draft.evening_id) == (owner, evening_id)):
            _drafts.pop(key)
    if len(_drafts) >= 2048:
        return "Бот занят. Попробуй открыть игры чуть позже."
    key = token_urlsafe(9)
    draft = Draft(owner, evening_id, slots, {str(slot["id"]) for slot in slots if slot.get("selected")})
    _drafts[key] = draft
    try:
        await bot.send_message(owner, _TITLE, reply_markup=_keyboard(key, draft))
    except Exception:
        _drafts.pop(key, None)
        raise
    return None


@router.callback_query(F.data.startswith("evg:"))
async def choose_games(callback: CallbackQuery, bot: Bot):
    evening_id = callback.data.split(":", 1)[1]
    try:
        error = await open_game_picker(bot, callback.from_user.id, evening_id)
    except Exception:
        error = "Открой личный чат с ботом, нажми «Старт» и повтори выбор."
    await callback.answer(error or (
        None if callback.message and callback.message.chat.type == ChatType.PRIVATE
        else "Выбери игры в личном чате с ботом."
    ), show_alert=bool(error))


@router.callback_query(F.data.startswith("evgd:"))
async def edit_games(callback: CallbackQuery, bot: Bot):
    _, key, action, *rest = callback.data.split(":")
    draft = _drafts.get(key)
    message = callback.message
    if not isinstance(message, Message) or message.chat.type != ChatType.PRIVATE or not draft or draft.owner != callback.from_user.id:
        await callback.answer("Открой выбор игр заново в личном чате с ботом.", show_alert=True)
        return
    async with draft.lock:
        if _drafts.get(key) is not draft or draft.expires <= monotonic():
            await callback.answer("Выбор устарел. Открой список игр заново.", show_alert=True)
            return
        if action == "save" and not rest:
            slot_ids = [str(slot["id"]) for slot in draft.slots if str(slot["id"]) in draft.selected]
            result = await save_evening_slots(draft.evening_id, draft.owner, slot_ids)
            if not result.get("success"):
                await callback.answer("Не удалось сохранить выбор. Проверь, открыт ли ещё вечер, и попробуй снова.", show_alert=True)
                return
            _drafts.pop(key, None)
            await callback.answer("Выбор сохранён")
            games = ", ".join(str(slot["slot_number"]) for slot in draft.slots if str(slot["id"]) in draft.selected)
            text = f"✅ Выбраны игры: {games}." if games else "Выбор игр снят."
            try:
                await message.edit_text(text, reply_markup=crm_evening_response_kb(draft.evening_id))
            except TelegramBadRequest:
                await message.answer(text, reply_markup=crm_evening_response_kb(draft.evening_id))
            await refresh_crm_group_stats(bot, draft.evening_id)
            return
        if not action.isascii() or not action.isdecimal() or len(action) > 4 or rest not in (["0"], ["1"]) or int(action) >= len(draft.slots):
            await callback.answer("Некорректная кнопка", show_alert=True)
            return
        slot_id = str(draft.slots[int(action)]["id"])
        selected = rest == ["1"]
        if selected != (slot_id in draft.selected):
            if selected:
                draft.selected.add(slot_id)
            else:
                draft.selected.discard(slot_id)
            try:
                await message.edit_reply_markup(reply_markup=_keyboard(key, draft))
            except TelegramBadRequest:
                if selected:
                    draft.selected.discard(slot_id)
                else:
                    draft.selected.add(slot_id)
                await callback.answer("Не удалось обновить кнопки. Попробуй ещё раз.", show_alert=True)
                return
        await callback.answer()
