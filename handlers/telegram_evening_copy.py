import json
import os
import re
from datetime import datetime, timedelta
from pathlib import Path
from html import escape
from urllib.parse import quote
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

_FORMAT_LABELS = {
    "NOVICE": "Игра для новичков",
    "CASUAL": "Клубный игровой вечер",
    "STANDARD": "Клубный игровой вечер",
    "RATING": "Рейтинговый вечер",
    "TOURNAMENT": "Турнир",
}

_MONTHS_RU = (
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
)
_CLUB_GAME_PRICE = 100
_CLUB_EVENING_MAX_PRICE = 400
_DEFAULT_TIMEZONE = "Europe/Moscow"
# Known club venues (address and map query), shared with the web app.
_VENUES_FILE = Path(__file__).resolve().parent.parent / "src" / "shared" / "venues.json"


def _load_known_venues() -> dict:
    try:
        return json.loads(_VENUES_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


_KNOWN_VENUES = _load_known_venues()
# The novice evening promo and the organizer contacts, shared with the web app (VK posts).
_NOVICE_PROMO_FILE = _VENUES_FILE.parent / "novicePromo.json"


def _load_novice_promo() -> dict:
    try:
        data = json.loads(_NOVICE_PROMO_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


_NOVICE_PROMO = _load_novice_promo()


def _promo_sections_html() -> list[str]:
    """The titled blocks of the promo («Кому к нам?», «Что ждёт за столом?»…), each as one paragraph."""
    blocks: list[str] = []
    for section in _NOVICE_PROMO.get("sections") or []:
        if not isinstance(section, dict):
            continue
        items = [escape(str(item)) for item in section.get("items") or [] if str(item).strip()]
        title = str(section.get("title") or "").strip()
        if title or items:
            blocks.append("\n".join(([f"<b>{escape(title)}</b>"] if title else []) + items))
    return blocks


def novice_promo_html() -> str:
    """The novice evening promo: headline, why the game hooks, and the first-time note."""
    promo = _NOVICE_PROMO
    if not promo.get("title"):
        return ""
    parts = [f"🎩 <b>{escape(str(promo['title']))}</b>"]
    if promo.get("intro"):
        parts.append(escape(str(promo["intro"])))
    parts.extend(_promo_sections_html())
    reasons = [escape(str(item)) for item in promo.get("reasons") or [] if str(item).strip()]
    if reasons:
        parts.append("\n".join([f"<b>{escape(str(promo.get('reasonsTitle') or ''))}</b>", *reasons]).strip())
    if promo.get("firstTimeTitle"):
        parts.append(f"<b>{escape(str(promo['firstTimeTitle']))}</b> {escape(str(promo.get('firstTimeText') or ''))}".strip())
    return "\n\n".join(parts)


def novice_headline_html() -> str:
    """The first lines of a novice post: that it is a novice evening, before anything else (owner, 2026-09-29)."""
    headline = str(_NOVICE_PROMO.get("headline") or "").strip()
    if not headline:
        return ""
    text = str(_NOVICE_PROMO.get("firstTimeText") or "").strip()
    return f"🎓 <b>{escape(headline)}</b>" + (f"\n{escape(text)}" if text else "")


def novice_about_html() -> str:
    """Why the game is fun — at the end of the novice post, after when, where and how to sign up."""
    promo = _NOVICE_PROMO
    if not promo.get("title"):
        return ""
    parts = [f"🎩 <b>{escape(str(promo['title']))}</b>"]
    if promo.get("intro"):
        parts.append(escape(str(promo["intro"])))
    parts.extend(_promo_sections_html())
    reasons = [escape(str(item)) for item in promo.get("reasons") or [] if str(item).strip()]
    if reasons:
        parts.append("\n".join([f"<b>{escape(str(promo.get('reasonsTitle') or ''))}</b>", *reasons]).strip())
    return "\n\n".join(parts)


def novice_telegram_group_url(configured: str | None = None) -> str | None:
    """The Telegram novice group: the invite link from the organizer's Telegram settings, else the shared file."""
    for candidate in (configured, (_NOVICE_PROMO.get("groups") or {}).get("telegram")):
        url = str(candidate or "").strip()
        # A t.me/c/… link opens only for members; a newcomer needs a join link.
        if url.startswith("https://t.me/") and not url.startswith("https://t.me/c/"):
            return url
    return None


def club_site_url() -> str | None:
    """The club's site, where every post sends readers (owner, 2026-11-12). `WELCOME_SITE_URL=off` switches the line off."""
    raw = str(os.environ.get("WELCOME_SITE_URL", "https://2lamafia.ru/") or "").strip()
    if not raw or raw.lower() == "off" or not raw.startswith("https://"):
        return None
    return raw.rstrip("/")


def club_links() -> dict[str, str]:
    """Organizer Telegram and club VK group links from `src/shared/novicePromo.json`, when valid."""
    links: dict[str, str] = {}
    telegram = str((_NOVICE_PROMO.get("contacts") or {}).get("telegram") or "").strip().lstrip("@")
    if re.fullmatch(r"[A-Za-z0-9_]{4,32}", telegram):
        links["organizer_telegram"] = f"https://t.me/{telegram}"
    vk_group = str((_NOVICE_PROMO.get("groups") or {}).get("vk") or "").strip()
    if vk_group.startswith("https://vk.com/") or vk_group.startswith("https://vk.ru/"):
        links["vk_group"] = vk_group
    return links


def organizer_contacts_html() -> str:
    """«✉️ Остались вопросы? Пишите: Telegram · VK» — only the contacts that are filled in."""
    contacts = _NOVICE_PROMO.get("contacts") or {}
    links = []
    telegram = str(contacts.get("telegram") or "").strip().lstrip("@")
    if re.fullmatch(r"[A-Za-z0-9_]{4,32}", telegram):
        links.append(f'<a href="https://t.me/{escape(telegram)}">Telegram</a>')
    vk = str(contacts.get("vk") or "").strip()
    if vk.startswith("https://vk.com/") or vk.startswith("https://vk.me/"):
        links.append(f'<a href="{escape(vk)}">VK</a>')
    return f"✉️ Остались вопросы? Пишите: {' · '.join(links)}" if links else ""


def venue_map_url(venue: object) -> str | None:
    """Yandex Maps link for a known venue, None otherwise."""
    name = str(venue or "").strip() or "Суп с Котом"
    known = _KNOWN_VENUES.get(name.lower().replace("«", "").replace("»", "").replace('"', "").strip())
    if not known or not known.get("mapQuery"):
        return None
    return f"https://yandex.ru/maps/?text={quote(str(known['mapQuery']))}"


def venue_html(venue: object) -> str:
    """«Суп с Котом, Пушкинский проезд, 4А · на карте» for known venues, the plain name otherwise."""
    name = str(venue or "").strip() or "Суп с Котом"
    known = _KNOWN_VENUES.get(name.lower().replace("«", "").replace("»", "").replace('"', "").strip())
    if not known:
        return escape(name)
    address, map_query = str(known.get("address") or ""), str(known.get("mapQuery") or "")
    if not address or not map_query:
        return escape(name)
    url = f"https://yandex.ru/maps/?text={quote(map_query)}"
    return f'{escape(name)}, {escape(address)} · <a href="{escape(url)}">на карте</a>'


def _local_datetime(value: object, timezone_name: object = _DEFAULT_TIMEZONE) -> datetime:
    raw = str(value or "")
    parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        return parsed
    try:
        timezone = ZoneInfo(str(timezone_name or _DEFAULT_TIMEZONE))
    except ZoneInfoNotFoundError:
        timezone = ZoneInfo(_DEFAULT_TIMEZONE)
    return parsed.astimezone(timezone)


def format_start(value: object, timezone_name: object = _DEFAULT_TIMEZONE) -> str:
    raw = str(value or "")
    try:
        parsed = _local_datetime(value, timezone_name)
        return f"{parsed.day} {_MONTHS_RU[parsed.month - 1]} · {parsed:%H:%M}"
    except (TypeError, ValueError):
        return raw or "Дата уточняется"


def _format_time(value: object, timezone_name: object = _DEFAULT_TIMEZONE) -> str:
    raw = str(value or "")
    try:
        return _local_datetime(value, timezone_name).strftime("%H:%M")
    except (TypeError, ValueError):
        return raw or "—"


def _format_game_numbers(numbers: list[int]) -> str:
    values = sorted({int(value) for value in numbers if int(value) > 0})
    if not values:
        return "—"
    ranges: list[str] = []
    start = previous = values[0]
    for value in values[1:]:
        if value == previous + 1:
            previous = value
            continue
        ranges.append(str(start) if start == previous else f"{start}–{previous}")
        start = previous = value
    ranges.append(str(start) if start == previous else f"{start}–{previous}")
    return ", ".join(ranges)


def _price_text(evening: dict, slots: list[dict] | None = None) -> str | None:
    canonical_format = str(evening.get("canonical_format") or evening.get("format") or "CASUAL").upper()
    is_club = canonical_format in {"CASUAL", "STANDARD"}
    if canonical_format == "NOVICE":
        amount = evening.get("price_per_game", 200)
        cap = evening.get("max_price")
        return f"{amount} ₽ за игру" + (f", не больше {cap} ₽ за вечер" if cap is not None else "")
    raw = evening.get("price_per_game")
    if raw is None and slots:
        raw = slots[0].get("price") if slots[0].get("price") is not None else slots[0].get("price_rub")
    if raw is None:
        raw = _CLUB_GAME_PRICE if is_club else evening.get("default_price")
    try:
        amount = int(float(raw or 0))
    except (TypeError, ValueError):
        return None
    if amount <= 0:
        return None
    if canonical_format == "RATING":
        # A rating evening is one entry fee for the whole evening (price settings), not a per-game price.
        return f"Взнос {amount} ₽ за вечер — до начала игр"
    if is_club:
        if evening.get("club_flat_fee") is not None:
            return f"{amount} ₽ за вечер"
        cap = evening.get("max_price")
        cap = _CLUB_EVENING_MAX_PRICE if cap is None else cap
        return f"{amount} ₽ за игру · максимум {cap} ₽ за вечер"
    return f"{amount} ₽ за игру"


# Mirrors src/lib/eveningFormat.ts noviceScheduleLine: the briefing is 30 minutes before the first game.
NOVICE_BRIEFING_LEAD_MINUTES = 30


def _novice_briefing_line(canonical_format: str, starts_at: object, timezone_name: object = _DEFAULT_TIMEZONE) -> str | None:
    if canonical_format != "NOVICE":
        return None
    try:
        first_game = _local_datetime(starts_at, timezone_name)
    except (TypeError, ValueError):
        return None
    briefing = first_game - timedelta(minutes=NOVICE_BRIEFING_LEAD_MINUTES)
    return f"Рассказываем правила — {briefing:%H:%M}, первая игра — {first_game:%H:%M}"


def event_base_text(evening: dict, slots: list[dict] | None = None) -> str:
    canonical_format = str(evening.get("canonical_format") or evening.get("format") or "CASUAL").upper()
    title = escape(str(evening.get("title") or _FORMAT_LABELS.get(canonical_format, "Игровой вечер")))
    venue = venue_html(evening.get("venue"))
    timezone_name = evening.get("timezone") or _DEFAULT_TIMEZONE
    price = _price_text(evening, slots)
    notes = str(evening.get("notes") or "").strip()

    lines = [
        f"🎭 <b>{title}</b>",
        f"📅 {format_start(evening.get('starts_at'), timezone_name)}",
        f"📍 {venue}",
    ]
    judge = escape(str(evening.get("judge_nickname") or "").strip()[:80])
    if judge:
        lines.append(f"🎙 Ведущий вечера: {judge}")
    briefing = _novice_briefing_line(canonical_format, evening.get("starts_at"), timezone_name)
    if briefing:
        lines.append(f"🎓 {briefing}")
    if price:
        lines.append(f"💳 {price}")
    if notes:
        lines.extend(["", escape(notes[:700])])
    return "\n".join(lines)


def _players_word(count: int) -> str:
    count = abs(int(count or 0))
    if count % 10 == 1 and count % 100 != 11:
        return "игрок"
    if 2 <= count % 10 <= 4 and not 12 <= count % 100 <= 14:
        return "игрока"
    return "игроков"


def _slot_load_lines(slots: list[dict], timezone_name: object = _DEFAULT_TIMEZONE) -> list[str]:
    if not slots:
        return ["🎲 <b>По играм</b>", "Игры вечера пока не настроены."]
    lines = ["🎲 <b>По играм</b>"]
    for slot in sorted(slots, key=lambda item: int(item.get("slot_number") or 0)):
        count = int(slot.get("registered_count") or len(slot.get("participants") or []))
        hosts = {str(person.get("id") or person.get("player_id")) for person in slot.get("participants") or [] if person.get("is_judge")}
        target = int(slot.get("target_players") or 11)
        ready = " ✅" if count >= target else ""
        players_count = max(0, count - len(hosts))
        host_text = " + 1 ведущий" if hosts else ""
        lines.append(f"{_format_time(slot.get('starts_at'), timezone_name)} · игра {int(slot.get('slot_number') or 0)} — <b>{players_count}</b> {_players_word(players_count)}{host_text}{ready}")
    return lines


def _arrival_lines(
    slots: list[dict],
    timezone_name: object = _DEFAULT_TIMEZONE,
    skip_ids: set[str] | None = None,
    max_players: int = 45,
) -> list[str]:
    players: dict[str, dict] = {}
    skip = skip_ids or set()
    for slot in slots:
        slot_number = int(slot.get("slot_number") or 0)
        starts_at = slot.get("starts_at")
        for participant in slot.get("participants") or []:
            player_id = str(participant.get("id") or participant.get("player_id") or participant.get("nickname") or "")
            if not player_id or player_id in skip or participant.get("is_judge"):
                continue
            item = players.setdefault(player_id, {
                "nickname": str(participant.get("nickname") or "Игрок"),
                "games": [],
                "first_number": slot_number,
                "first_starts_at": starts_at,
            })
            item["games"].append(slot_number)
            if slot_number and (not item["first_number"] or slot_number < item["first_number"]):
                item["first_number"] = slot_number
                item["first_starts_at"] = starts_at

    if not players:
        return ["👥 <b>Кто и к какому времени</b>", "Пока никто не выбрал игры."]

    ordered = sorted(
        players.values(),
        key=lambda item: (int(item.get("first_number") or 999), str(item.get("nickname") or "").casefold()),
    )
    lines = [f"👥 <b>Записались на игры: {len(ordered)}</b>", "<b>Кто и к какому времени</b>"]
    for item in ordered[:max_players]:
        nickname = escape(str(item.get("nickname") or "Игрок"))
        games = _format_game_numbers(item.get("games") or [])
        lines.append(f"{_format_time(item.get('first_starts_at'), timezone_name)} — {nickname} · игры {games}")
    if len(ordered) > max_players:
        lines.append(f"…и ещё {len(ordered) - max_players} игроков")
    return lines


_RESPONSE_NAME_BUDGET = 1200
_TELEGRAM_TEXT_LIMIT = 4000


def _without_games(participants: list[dict]) -> set[str]:
    """«Иду»/«Позже» without an exact plan. The slot plan counts them for every game,
    so they are listed separately instead of in the per-game arrival list."""
    return {
        str(item.get("player_id") or "")
        for item in participants
        if str(item.get("response_status") or "") in {"going", "late"} and not int(item.get("selected_games") or 0)
    }


def _response_lines(participants: list[dict], *, names: bool = True, show_empty_responses: bool = False) -> list[str]:
    """Players who answered but picked no games («иду» / «позже» without a plan, «думаю») and who cannot come.

    Owner, 2026-09-29: every post shows a summary of all players, those who cannot come by name too."""
    groups: dict[str, list[str]] = {"going": [], "late": [], "thinking": [], "declined": []}
    for participant in participants:
        status = str(participant.get("response_status") or "")
        if status not in groups:
            continue
        if status in {"going", "late"} and int(participant.get("selected_games") or 0):
            continue
        groups[status].append(escape(str(participant.get("nickname") or "Игрок")))
    lines: list[str] = []
    budget = _RESPONSE_NAME_BUDGET
    for status, title in (
        ("going", "✅ Идут на весь вечер, игры не выбрали"),
        ("late", "⏳ Придут позже, время прибытия не уточнили"),
        ("thinking", "🤔 Пока думают"),
        ("declined", "❌ Не смогут"),
    ):
        people = sorted(groups[status], key=str.casefold)
        if not people and not (show_empty_responses and status in {"thinking", "declined"}):
            continue
        shown: list[str] = []
        if names:
            for name in people:
                if budget - len(name) - 2 < 0:
                    break
                shown.append(name)
                budget -= len(name) + 2
        rest = len(people) - len(shown)
        body = (", ".join(shown) + (f" и ещё {rest}" if rest else "")) if shown else ""
        lines.append(f"<b>{title} ({len(people)})</b>" + (f": {body}" if body else ""))
    return lines


_WEEKDAYS_ON = ("в понедельник", "во вторник", "в среду", "в четверг", "в пятницу", "в субботу", "в воскресенье")


def _is_club_evening(evening: dict) -> bool:
    return str(evening.get("canonical_format") or evening.get("format") or "CASUAL").upper() in {"CASUAL", "STANDARD"}


_CLUB_ACTION = "Нажми «✅ Буду» — запишем на все игры. Только на часть вечера? Выбери конкретные игры."


def club_short_text(evening: dict, slots: list[dict] | None = None, *, action: bool = True) -> str:
    """The club evening post in the owner's words (2026-09-29): a greeting, where and when, the price, what to press."""
    timezone_name = evening.get("timezone") or _DEFAULT_TIMEZONE
    try:
        start = _local_datetime(evening.get("starts_at"), timezone_name)
        when = f"{_WEEKDAYS_ON[start.weekday()].capitalize()}, {start.day} {_MONTHS_RU[start.month - 1]}"
        clock = f"{start:%H:%M}"
    except (TypeError, ValueError):
        when, clock = "Скоро", ""
    venue = escape(str(evening.get("venue") or "").strip()[:120])
    place = ", ".join(part for part in (venue, clock) if part)
    price = (_price_text(evening, slots) or "").replace(" · максимум ", ", не больше ")
    details = " · ".join(part for part in (place, price) if part)
    lines = [f"Привет! {when}, играем в мафию — ждём тебя 🎭"]
    if details:
        lines.append(f"📍 {details}")
    judge = escape(str(evening.get("judge_nickname") or "").strip()[:80])
    if judge:
        lines.append(f"🎙 Ведущий вечера: {judge}")
    if action:
        lines.append(_CLUB_ACTION)
    return "\n".join(lines)


def _is_novice_evening(evening: dict) -> bool:
    return str(evening.get("canonical_format") or evening.get("format") or "").upper() == "NOVICE"


def novice_short_text(evening: dict, slots: list[dict] | None = None, *, action: bool = True) -> str:
    """The novice evening post in the same friendly style as the club one (owner, 2026-09-29): it invites to play."""
    timezone_name = evening.get("timezone") or _DEFAULT_TIMEZONE
    try:
        start = _local_datetime(evening.get("starts_at"), timezone_name)
        when = f"{_WEEKDAYS_ON[start.weekday()].capitalize()}, {start.day} {_MONTHS_RU[start.month - 1]}"
        clock = f"{start:%H:%M}"
        briefing = f"{start - timedelta(minutes=NOVICE_BRIEFING_LEAD_MINUTES):%H:%M}"
    except (TypeError, ValueError):
        when, clock, briefing = "Скоро", "", ""
    venue = escape(str(evening.get("venue") or "").strip()[:120])
    place = ", ".join(part for part in (venue, clock) if part)
    price = _price_text(evening, slots) or ""
    lines = [
        f"Привет! {when}, играем в мафию с новичками — приходи 🎭",
        "Никогда не играл — не страшно: "
        + (f"в {briefing} объясним правила" if briefing else "объясним правила")
        + ", потом сыграем вместе. Можно прийти одному.",
    ]
    details = " · ".join(part for part in (place, price) if part)
    if details:
        lines.append(f"📍 {details}")
    judge = escape(str(evening.get("judge_nickname") or "").strip()[:80])
    if judge:
        lines.append(f"🎙 Ведущий вечера: {judge}")
    if action:
        lines.append(_CLUB_ACTION)
    return "\n".join(lines)


def private_event_text(evening: dict, *, reminder: bool = False) -> str:
    if not reminder and _is_club_evening(evening):
        return club_short_text(evening)
    if not reminder and _is_novice_evening(evening):
        return novice_short_text(evening)
    heading = "🔔 <b>Напоминание об игровом вечере</b>" if reminder else "🎭 <b>Игровой вечер 2LA Noire</b>"
    action = (
        "Если идёшь на весь вечер, нажми «✅ Буду». Только на часть — выбери конкретные игры."
        if reminder
        else "Нажми «✅ Буду» для записи на весь вечер или выбери конкретные игры."
    )
    return (
        f"{heading}\n\n"
        f"{event_base_text(evening)}\n\n"
        f"{action}\n"
        "Сумма к оплате посчитается автоматически по выбранным играм."
    )


def _needed_players_text(needed: int) -> str:
    needed = max(0, int(needed or 0))
    if needed == 1:
        return "нужен ещё 1 игрок"
    if 2 <= needed <= 4:
        return f"нужно ещё {needed} игрока"
    return f"нужно ещё {needed} игроков"


def _recruitment_slot_lines(slots: list[dict], timezone_name: object = _DEFAULT_TIMEZONE) -> list[str]:
    lines: list[str] = []
    for slot in sorted(slots or [], key=lambda item: int(item.get("slot_number") or 0)):
        needed = max(0, int(slot.get("needed_players") or 0))
        if needed <= 0:
            continue
        number = int(slot.get("slot_number") or 0)
        time = _format_time(slot.get("starts_at"), timezone_name)
        registered = max(0, int(slot.get("registered_players") or 0))
        target = max(1, int(slot.get("target_players") or 11))
        lines.append(f"• {time} · игра {number}: {_needed_players_text(needed)} ({registered}/{target})")
    return lines


def recruitment_private_text(evening: dict, underfilled_slots: list[dict]) -> str:
    timezone_name = evening.get("timezone") or _DEFAULT_TIMEZONE
    slot_lines = _recruitment_slot_lines(underfilled_slots, timezone_name)
    try:
        start = _local_datetime(evening.get("starts_at"), timezone_name)
        now = datetime.now(start.tzinfo)
        when = "сегодня" if start.date() == now.date() else f"{start.day} {_MONTHS_RU[start.month - 1]}"
    except (TypeError, ValueError):
        when = "на ближайшем вечере"
    shortages = "\n".join(slot_lines) if slot_lines else "• есть свободные места на игры вечера"
    return (
        "🔔 <b>Нужны игроки</b>\n\n"
        f"📅 {when}\n📍 {venue_html(evening.get('venue'))}\n\n{shortages}\n\n"
        "На весь вечер — «✅ Буду». Если придёшь позже, укажи игру, с которой начнёшь 👇"
    )


def recruitment_group_text(evening: dict, underfilled_slots: list[dict]) -> str:
    timezone_name = evening.get("timezone") or _DEFAULT_TIMEZONE
    slot_lines = _recruitment_slot_lines(underfilled_slots, timezone_name)
    try:
        start = _local_datetime(evening.get("starts_at"), timezone_name)
        now = datetime.now(start.tzinfo)
        when = "сегодня" if start.date() == now.date() else f"{start.day} {_MONTHS_RU[start.month - 1]}"
    except (TypeError, ValueError):
        when = "на ближайшем вечере"
    shortages = "\n".join(slot_lines) if slot_lines else "• есть свободные места на игры вечера"
    return (
        "🎭 <b>Нужны игроки</b>\n\n"
        f"📅 {when}\n📍 {venue_html(evening.get('venue'))}\n\n{shortages}\n\n"
        "На весь вечер — «✅ Буду». На отдельные игры — выбери их в приложении 👇"
    )


def thematic_event_text(evening: dict, slots: list[dict] | None = None, participants: list[dict] | None = None) -> str:
    club = _is_club_evening(evening)
    novice = _is_novice_evening(evening)
    canonical_format = str(evening.get("canonical_format") or evening.get("format") or "CASUAL").upper()
    label = escape(_FORMAT_LABELS.get(canonical_format, "Игровой вечер"))
    slot_rows = slots or []
    timezone_name = evening.get("timezone") or _DEFAULT_TIMEZONE
    judge_id = str(evening.get("judge_player_id") or "")
    slot_rows = [{**slot, "participants": [{**person, "is_judge": bool(person.get("is_judge") or (judge_id and str(person.get("id") or person.get("player_id") or "") == judge_id))} for person in slot.get("participants") or []]} for slot in slot_rows]
    people = [person for person in participants or [] if not judge_id or str(person.get("player_id") or "") != judge_id]
    skip = _without_games(people)

    def compose(max_players: int, names: bool) -> str:
        # Club evenings open with the owner's short text (2026-09-29) and keep the lists of who is coming.
        # Club and novice posts open with a short friendly text (owner, 2026-09-29) and keep who is coming.
        if club:
            head = [club_short_text(evening, slot_rows, action=False)]
        elif novice:
            head = [novice_short_text(evening, slot_rows, action=False)]
        else:
            head = [f"{label} · <b>2LA Noire</b>", event_base_text(evening, slot_rows)]
        action = _CLUB_ACTION if club or novice else "Нажми «✅ Буду» для записи на весь вечер. На часть вечера — выбери конкретные игры."
        sections = [
            *head,
            "\n".join(_slot_load_lines(slot_rows, timezone_name)),
            "\n".join(_arrival_lines(slot_rows, timezone_name, skip, max_players)),
            "\n".join(_response_lines(people, names=names, show_empty_responses=club)),
            action,
        ]
        return "\n\n".join(section for section in sections if section)

    # Telegram rejects messages over 4096 characters; shrink the lists until the whole post fits.
    for max_players, names in ((45, True), (25, True), (25, False), (10, False), (0, False)):
        text = compose(max_players, names)
        if len(text) <= _TELEGRAM_TEXT_LIMIT:
            return text
    return text[:_TELEGRAM_TEXT_LIMIT]


def closed_event_text(evening: dict, *, cancelled: bool = False, obsolete: bool = False) -> str:
    if obsolete:
        heading = "ℹ️ Этот анонс больше не актуален"
    elif cancelled:
        heading = "❌ Событие отменено"
    else:
        heading = "🔒 Запись закрыта"
    return f"{heading}\n\n{event_base_text(evening)}"


def novice_invitation_text(
    evening: dict,
    slots: list[dict] | None = None,
    *,
    signup_url: str | None = None,
    novice_chat_url: str | None = None,
) -> str:
    """The invitation post of a novice evening for the public entry channel.

    Order (owner, 2026-09-29): that it is for novices, when and where, how to sign up and the groups,
    and only then why the game is fun — so the essentials are not lost under the promo."""
    # Organizer-entered fields are capped so the post always fits one Telegram message.
    bounded = {
        **evening,
        "title": str(evening.get("title") or "")[:120],
        "venue": str(evening.get("venue") or "")[:120] or None,
        "notes": str(evening.get("notes") or "")[:300],
    }
    sections = [novice_headline_html(), event_base_text(bounded, slots or [])]
    links = []
    if signup_url:
        # The bot link (t.me/<bot>?start=event_<id>) opens the Mini App with the player's Telegram login.
        links.append(f'📲 <a href="{escape(signup_url)}">Записаться в приложении</a>')
    groups = []
    telegram_group = novice_telegram_group_url(novice_chat_url)
    if telegram_group:
        groups.append(f'<a href="{escape(telegram_group)}">Telegram</a>')
    vk_group = str((_NOVICE_PROMO.get("groups") or {}).get("vk") or "").strip()
    if vk_group.startswith("https://vk.com/") or vk_group.startswith("https://vk.ru/"):
        groups.append(f'<a href="{escape(vk_group)}">VK</a>')
    if groups:
        links.append(f"👥 Группа для новичков: {' · '.join(groups)}")
    site = club_site_url()
    if site:
        links.append(f'🌐 <a href="{escape(site)}">Сайт клуба</a>: запись, группы и контакты')
    sections.append("\n".join(links))
    sections.append(organizer_contacts_html())
    text = "\n\n".join(section for section in sections if section)
    # The «why it is fun» part goes last and is dropped if the post would not fit one Telegram message.
    with_about = "\n\n".join(section for section in [*sections, novice_about_html()] if section)
    return with_about if len(with_about) <= _TELEGRAM_TEXT_LIMIT else text[:_TELEGRAM_TEXT_LIMIT]
