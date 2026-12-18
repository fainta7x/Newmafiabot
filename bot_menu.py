from urllib.parse import quote

from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, KeyboardButton, WebAppInfo
from aiogram.utils.keyboard import ReplyKeyboardBuilder

import config

APP_BUTTON_TEXT = "🎭 Открыть 2LA Noire"
CABINET_BUTTON_TEXT = "Личный кабинет"
CLUB_ACCESS_BUTTON_TEXT = "🎟 Доступ в клуб"
REGULATIONS_BUTTON_TEXT = "📋 РЕГЛАМЕНТ"
STATUS_BUTTON_TEXT = "🩺 Проверить состояние приложения"
JUDGE_BUTTON_TEXT = "⚖ Судейство"
MENU_BUTTON_TEXT = "📋 Меню"
CRM_BUTTON_TEXT = "🛠 Кабинет организатора"
DEBTS_BUTTON_TEXT = "💳 Долги и оплаты"


def player_app_url(path: str = "/player") -> str | None:
    base = str(config.PLAYER_APP_URL or "").strip().rstrip("/")
    if not base:
        return None
    suffix = "/" + str(path or "/player").lstrip("/")
    if base.endswith("/player") and suffix.startswith("/player"):
        base = base[:-len("/player")]
    return f"{base}{suffix}"


def cabinet_app_url() -> str | None:
    base = str(config.PLAYER_APP_URL or "").strip().rstrip("/")
    return base or None


def event_app_path(evening_id: str) -> str:
    safe_id = quote(str(evening_id or "").strip(), safe="")
    return f"/player/events?event={safe_id}"


def main_menu_for_user(*, is_admin: bool = False, is_judge: bool = False):
    """Keep the player keyboard compact and expose organizer shortcuts to configured admins."""
    builder = ReplyKeyboardBuilder()
    # A plain text button, not a Mini App one (2026-11-19): Telegram opens a keyboard-button Mini App without the
    # user's data (keyboardButtonSimpleWebView), so the app could not sign the player in and iPhones stayed on the
    # login screen. The bot answers the button with an inline «Открыть» button, which signs in (registration.py).
    if is_admin:
        builder.row(KeyboardButton(text=DEBTS_BUTTON_TEXT), KeyboardButton(text=CRM_BUTTON_TEXT))
    builder.row(
        KeyboardButton(text=APP_BUTTON_TEXT),
        KeyboardButton(text=MENU_BUTTON_TEXT),
    )
    return builder.as_markup(
        resize_keyboard=True,
        is_persistent=True,
        input_field_placeholder="2LA Noire",
    )


def app_inline_keyboard(path: str = "/player", text: str = APP_BUTTON_TEXT) -> InlineKeyboardMarkup | None:
    url = player_app_url(path)
    if not url:
        return None
    # Every app button is followed by the same page in the browser (owner, 2026-11-20: when the app does not open in
    # Telegram, the player opens it in the browser and signs in through VK).
    return InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text=text, web_app=WebAppInfo(url=url))], [InlineKeyboardButton(text=BROWSER_BUTTON_TEXT, url=url)]]
    )


def cabinet_inline_keyboard(text: str = CABINET_BUTTON_TEXT) -> InlineKeyboardMarkup | None:
    url = cabinet_app_url()
    if not url:
        return None
    return InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text=text, web_app=WebAppInfo(url=url))]]
    )


BROWSER_BUTTON_TEXT = "🌐 Открыть в браузере"
BROWSER_CRM_BUTTON_TEXT = "🛠 Кабинет организатора (браузер)"


def direct_app_url() -> str | None:
    """The app's site root. In a plain browser the root opens the organizer sign-in (password), not the player cabinet."""
    base = cabinet_app_url()
    if not base:
        return None
    return base[:-len("/player")] if base.endswith("/player") else base


def organizer_inline_keyboard(*, debts: bool = False) -> InlineKeyboardMarkup | None:
    root = direct_app_url()
    if not root:
        return None
    url = f"{root}/admin?section=debts" if debts else f"{root}/admin"
    label = DEBTS_BUTTON_TEXT if debts else CRM_BUTTON_TEXT
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=label, web_app=WebAppInfo(url=url))],
        [InlineKeyboardButton(text=BROWSER_BUTTON_TEXT, url=url)],
    ])


def browser_player_url() -> str | None:
    """Player cabinet by its plain address. Telegram sign-in works only inside the Mini App; a browser signs in with VK."""
    root = direct_app_url()
    return f"{root}/player" if root else None


def browser_button() -> InlineKeyboardButton | None:
    url = browser_player_url()
    return InlineKeyboardButton(text=BROWSER_BUTTON_TEXT, url=url) if url else None


def browser_crm_button() -> InlineKeyboardButton | None:
    url = direct_app_url()
    return InlineKeyboardButton(text=BROWSER_CRM_BUTTON_TEXT, url=url) if url else None


def browser_inline_keyboard(*, is_admin: bool = False) -> InlineKeyboardMarkup | None:
    rows = [[button] for button in (browser_button(), browser_crm_button() if is_admin else None) if button]
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


def event_inline_keyboard(evening_id: str, text: str = "🎯 Выбрать / изменить игры") -> InlineKeyboardMarkup | None:
    from crm_evening_keyboard import choose_games_button
    return InlineKeyboardMarkup(inline_keyboard=[[choose_games_button(evening_id, text)]])


def start_text(first_name: str | None = None, *, is_organizer: bool = False) -> str:
    return "Анонсы вечеров и результаты игр придут сюда — отвечай кнопками под сообщениями. Всё остальное — в меню 👇"
