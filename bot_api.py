import asyncio
import logging
from typing import Any

import aiohttp

from config import BOT_API_BASE_URL, BOT_API_SECRET

logger = logging.getLogger(__name__)

BOT_API_TIMEOUT_SECONDS = 5.0


def _base_headers() -> dict[str, str]:
    return {"X-Bot-Token": BOT_API_SECRET}


def _achievement_payload_is_valid(data: Any) -> bool:
    if not isinstance(data, dict):
        return False
    player = data.get("player")
    achievements = data.get("achievements")
    if not isinstance(player, dict) or not isinstance(achievements, dict):
        return False
    if not all(key in achievements for key in ("earned", "total", "percentage", "categories")):
        return False
    categories = achievements.get("categories")
    if not isinstance(categories, list):
        return False
    for category in categories:
        if not isinstance(category, dict):
            return False
        if not all(key in category for key in ("id", "name", "icon", "order", "achievements")):
            return False
        if not isinstance(category.get("achievements"), list):
            return False
        for achievement in category["achievements"]:
            if not isinstance(achievement, dict):
                return False
            required = (
                "id", "name", "description", "icon", "rarity", "rarity_name",
                "rarity_icon", "earned", "earned_at", "progress",
            )
            if not all(key in achievement for key in required):
                return False
    return True


async def get_achievement_profile_by_telegram(telegram_user_id: int) -> dict[str, Any]:
    """Load the canonical achievement book for one Telegram account."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        logger.error("[Backend API] Achievement API configuration is incomplete")
        return {"success": False, "error": "configuration"}

    url = (
        f"{BOT_API_BASE_URL.rstrip('/')}"
        f"/api/bot/players/by-telegram/{int(telegram_user_id)}/achievements"
    )

    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url, headers=_base_headers()) as response:
                status = response.status

                if status == 404:
                    return {"success": False, "error": "not_found", "status": status}

                if status in (401, 403):
                    logger.error("[Backend API] Achievement API authorization failed (status=%s)", status)
                    return {"success": False, "error": "authorization", "status": status}

                if status == 503 or status >= 500:
                    logger.warning("[Backend API] Achievement API unavailable (status=%s)", status)
                    return {"success": False, "error": "unavailable", "status": status}

                if status != 200:
                    logger.warning("[Backend API] Achievement API unexpected status=%s", status)
                    return {"success": False, "error": "unavailable", "status": status}

                try:
                    data = await response.json()
                except Exception as exc:
                    logger.warning(
                        "[Backend API] Achievement API returned malformed JSON (%s)",
                        type(exc).__name__,
                    )
                    return {"success": False, "error": "malformed", "status": status}

                if not _achievement_payload_is_valid(data):
                    logger.warning("[Backend API] Achievement API returned malformed payload")
                    return {"success": False, "error": "malformed", "status": status}

                return {"success": True, "data": data, "status": status}

    except asyncio.TimeoutError:
        logger.warning(
            "[Backend API] Achievement API timed out after %.1fs",
            BOT_API_TIMEOUT_SECONDS,
        )
        return {"success": False, "error": "timeout"}
    except aiohttp.ClientError as exc:
        logger.warning(
            "[Backend API] Achievement API connection failure (%s)",
            type(exc).__name__,
        )
        return {"success": False, "error": "unavailable"}
    except Exception as exc:
        logger.exception(
            "[Backend API] Unexpected achievement API failure (%s)",
            type(exc).__name__,
        )
        return {"success": False, "error": "unavailable"}


async def get_open_evenings() -> dict[str, Any]:
    """Load all canonical published/active evenings available to the bot."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}

    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evenings/open"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url, headers=_base_headers()) as response:
                status = response.status
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if status == 200 and isinstance(data, list):
                    return {"success": True, "data": data, "status": status}
                if status in (401, 403):
                    return {"success": False, "error": "authorization", "status": status}
                if status == 503 or status >= 500:
                    return {"success": False, "error": "unavailable", "status": status}
                return {"success": False, "error": "invalid", "status": status}
    except asyncio.TimeoutError:
        return {"success": False, "error": "timeout"}
    except aiohttp.ClientError:
        return {"success": False, "error": "unavailable"}
    except Exception:
        logger.exception("[Backend API] Unexpected open evenings API failure")
        return {"success": False, "error": "unavailable"}


async def get_evening_participants(evening_id: str) -> dict[str, Any]:
    """Load one canonical CRM evening together with its participant state."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}

    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evenings/{evening_id}/participants"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url, headers=_base_headers()) as response:
                status = response.status
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if status == 200 and isinstance(data, dict) and isinstance(data.get("participants"), list):
                    return {"success": True, "data": data, "status": status}
                if status == 404:
                    return {"success": False, "error": "not_found", "status": status}
                if status in (401, 403):
                    return {"success": False, "error": "authorization", "status": status}
                if status == 503 or status >= 500:
                    return {"success": False, "error": "unavailable", "status": status}
                return {"success": False, "error": "invalid", "status": status}
    except asyncio.TimeoutError:
        return {"success": False, "error": "timeout"}
    except aiohttp.ClientError:
        return {"success": False, "error": "unavailable"}
    except Exception:
        logger.exception("[Backend API] Unexpected evening participants API failure")
        return {"success": False, "error": "unavailable"}


async def _evening_slots_request(evening_id: str, *, telegram_user_id: int | None = None, slot_ids: list[str] | None = None) -> dict[str, Any]:
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evenings/{evening_id}/slots"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            if slot_ids is None:
                request = session.get(url, headers=_base_headers(), params={"telegram_user_id": telegram_user_id} if telegram_user_id is not None else None)
            else:
                request = session.put(url, headers=_base_headers(), json={"telegram_user_id": telegram_user_id, "slot_ids": slot_ids})
            async with request as response:
                if response.status >= 500:
                    return {"success": False, "error": "unavailable"}
                data = await response.json()
                if not isinstance(data, dict):
                    return {"success": False, "error": "invalid"}
                if response.status != 200:
                    return {"success": False, "error": data.get("code") or "invalid", "status": response.status}
                if data.get("success") is not True or (slot_ids is None and not isinstance(data.get("slots"), list)):
                    return {"success": False, "error": "invalid"}
                return {"success": True, "data": data}
    except Exception:
        logger.exception("[Backend API] Failed to read or save evening game selection")
        return {"success": False, "error": "unavailable"}


async def get_evening_slots(evening_id: str, telegram_user_id: int | None = None) -> dict[str, Any]:
    return await _evening_slots_request(evening_id, telegram_user_id=telegram_user_id)


async def save_evening_slots(evening_id: str, telegram_user_id: int, slot_ids: list[str]) -> dict[str, Any]:
    return await _evening_slots_request(evening_id, telegram_user_id=telegram_user_id, slot_ids=slot_ids)


async def submit_evening_response(evening_id: str, telegram_user_id: int, response_status: str, starting_slot_id: str | None = None) -> dict[str, Any]:
    """Submit one canonical CRM-evening response for a Telegram account."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        logger.error("[Backend API] Evening response API configuration is incomplete")
        return {"success": False, "error": "configuration"}

    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evenings/{evening_id}/respond"
    payload = {
        "telegram_user_id": int(telegram_user_id),
        "response_status": response_status,
    }
    if starting_slot_id:
        payload["starting_slot_id"] = starting_slot_id

    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=_base_headers(), json=payload) as response:
                status = response.status
                try:
                    data = await response.json()
                except Exception:
                    data = None

                if status == 200 and isinstance(data, dict) and data.get("success") is True:
                    return {"success": True, "data": data, "status": status}
                code = data.get("code") if isinstance(data, dict) else None
                if status == 404:
                    # A deleted evening is a stale card, not an unlinked player.
                    return {"success": False, "error": "closed" if code == "closed" else "not_found", "status": status}
                if status == 409:
                    return {"success": False, "error": "attendance_locked" if code == "attendance_locked" else "closed", "status": status}
                if status in (400, 422):
                    return {"success": False, "error": "invalid", "status": status}
                if status in (401, 403):
                    if status == 403 and code == "first_application_required":
                        return {"success": False, "error": "first_application_required", "status": status}
                    logger.error("[Backend API] Evening response authorization failed (status=%s)", status)
                    return {"success": False, "error": "authorization", "status": status}
                if status == 503 or status >= 500:
                    logger.warning("[Backend API] Evening response API unavailable (status=%s)", status)
                    return {"success": False, "error": "unavailable", "status": status}

                logger.warning("[Backend API] Evening response API unexpected status=%s", status)
                return {"success": False, "error": "unavailable", "status": status}

    except asyncio.TimeoutError:
        logger.warning(
            "[Backend API] Evening response API timed out after %.1fs",
            BOT_API_TIMEOUT_SECONDS,
        )
        return {"success": False, "error": "timeout"}
    except aiohttp.ClientError as exc:
        logger.warning(
            "[Backend API] Evening response API connection failure (%s)",
            type(exc).__name__,
        )
        return {"success": False, "error": "unavailable"}
    except Exception as exc:
        logger.exception(
            "[Backend API] Unexpected evening response API failure (%s)",
            type(exc).__name__,
        )
        return {"success": False, "error": "unavailable"}


async def schedule_evening_followup(evening_id: str, telegram_user_id: int, when: str) -> dict[str, Any]:
    """Ask a «Пока думаю» player again later: when is "morning" or "3h"."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evenings/{evening_id}/followup"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=_base_headers(), json={"telegram_user_id": int(telegram_user_id), "when": when}) as response:
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if response.status == 200 and isinstance(data, dict) and data.get("success") is True:
                    return {"success": True, "data": data}
                code = data.get("code") if isinstance(data, dict) else None
                return {"success": False, "error": code or ("not_found" if response.status == 404 else "unavailable")}
    except Exception as exc:
        logger.warning("[Backend API] Evening follow-up failed (%s)", type(exc).__name__)
        return {"success": False, "error": "unavailable"}


async def cast_evening_vote(evening_id: str, telegram_user_id: int, nominee: str, round: int = 0) -> dict[str, Any]:
    """«MVP вечера» from the buttons under the bot's voting message. `nominee` is the start of a player id."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evenings/{evening_id}/vote"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=_base_headers(), json={"telegram_user_id": int(telegram_user_id), "nominee": nominee, "round": round}) as response:
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if response.status == 200 and isinstance(data, dict) and data.get("success") is True:
                    return {"success": True, "data": data}
                code = data.get("code") if isinstance(data, dict) else None
                return {"success": False, "error": code or ("not_found" if response.status == 404 else "unavailable")}
    except Exception as exc:
        logger.warning("[Backend API] Evening vote failed (%s)", type(exc).__name__)
        return {"success": False, "error": "unavailable"}


async def decide_evening_mvp(evening_id: str, telegram_user_id: int, nominee: str) -> dict[str, Any]:
    """The club owner's pick of «MVP вечера» when the vote ended in a tie. `nominee` is the start of a player id."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evenings/{evening_id}/mvp-decision"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=_base_headers(), json={"telegram_user_id": int(telegram_user_id), "nominee": nominee}) as response:
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if response.status == 200 and isinstance(data, dict) and data.get("success") is True:
                    return {"success": True, "data": data}
                code = data.get("code") if isinstance(data, dict) else None
                return {"success": False, "error": code or ("not_found" if response.status == 404 else "unavailable")}
    except Exception as exc:
        logger.warning("[Backend API] MVP decision failed (%s)", type(exc).__name__)
        return {"success": False, "error": "unavailable"}


async def submit_gift_choice(collection_id: str, telegram_user_id: int, amount: int | None = None, decline: bool = False) -> dict[str, Any]:
    """A player's button in the birthday gift collection invitation: an amount, or «Не участвую»."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/gift-collections/{collection_id}/choice"
    payload: dict[str, Any] = {"telegram_user_id": int(telegram_user_id), "decline": bool(decline)}
    if amount is not None:
        payload["amount"] = int(amount)
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=_base_headers(), json=payload) as response:
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if response.status == 200 and isinstance(data, dict) and data.get("success") is True:
                    return {"success": True, "data": data}
                code = data.get("code") if isinstance(data, dict) else None
                message = data.get("error") if isinstance(data, dict) else None
                return {"success": False, "error": code or ("not_found" if response.status == 404 else "unavailable"), "message": message}
    except Exception as exc:
        logger.warning("[Backend API] Gift collection choice failed (%s)", type(exc).__name__)
        return {"success": False, "error": "unavailable"}


async def add_lead(telegram_user_id: int, name: str, contact: str, source: str = "other") -> dict[str, Any]:
    """«Новый лид» from the organizer's bot: the lead is created and the ready message comes back."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/leads"
    payload = {"telegram_user_id": int(telegram_user_id), "name": name, "contact": contact, "source": source}
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=_base_headers(), json=payload) as response:
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if response.status in (200, 201) and isinstance(data, dict) and data.get("success") is True:
                    return {"success": True, "data": data}
                message = data.get("error") if isinstance(data, dict) else None
                code = data.get("code") if isinstance(data, dict) else None
                return {"success": False, "error": code or "unavailable", "message": message}
    except Exception as exc:
        logger.warning("[Backend API] Add lead failed (%s)", type(exc).__name__)
        return {"success": False, "error": "unavailable"}


async def check_backend_connection() -> dict:
    """
    Checks the connection to the Express Webapp backend.
    Returns a dict with check details.
    """
    if not BOT_API_SECRET:
        return {
            "success": False,
            "message": "BOT_API_SECRET is not configured",
            "service": None,
            "api_version": None,
        }

    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/health"
    headers = _base_headers()

    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url, headers=headers) as response:
                if response.status == 200:
                    try:
                        data = await response.json()
                        if data.get("status") == "ok":
                            return {
                                "success": True,
                                "message": "Successfully connected to backend",
                                "service": data.get("service"),
                                "api_version": data.get("api_version"),
                            }
                        return {
                            "success": False,
                            "message": "Unexpected backend response format",
                            "service": None,
                            "api_version": None,
                        }
                    except Exception:
                        return {
                            "success": False,
                            "message": "Failed to parse JSON from backend",
                            "service": None,
                            "api_version": None,
                        }
                if response.status == 401:
                    return {
                        "success": False,
                        "message": "Backend authorization failed (401 Unauthorized)",
                        "service": None,
                        "api_version": None,
                    }
                if response.status == 503:
                    return {
                        "success": False,
                        "message": "Backend API service is unavailable (503 Service Unavailable)",
                        "service": None,
                        "api_version": None,
                    }
                return {
                    "success": False,
                    "message": f"Backend returned unexpected status code: {response.status}",
                    "service": None,
                    "api_version": None,
                }
    except asyncio.TimeoutError:
        return {
            "success": False,
            "message": f"Connection timed out after {BOT_API_TIMEOUT_SECONDS:.1f} seconds",
            "service": None,
            "api_version": None,
        }
    except aiohttp.ClientError as exc:
        return {
            "success": False,
            "message": f"Network / connection error: {type(exc).__name__}",
            "service": None,
            "api_version": None,
        }
    except Exception as exc:
        return {
            "success": False,
            "message": f"Unexpected error while checking backend: {type(exc).__name__}",
            "service": None,
            "api_version": None,
        }


async def get_player_home(telegram_user_id: int) -> dict[str, Any]:
    """The player's answers for open evenings and token balance, for the bot's «Мои записи»."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/players/by-telegram/{int(telegram_user_id)}/home"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url, headers=_base_headers()) as response:
                status = response.status
                try:
                    data = await response.json()
                except Exception:
                    data = None
                if status == 200 and isinstance(data, dict):
                    return {"success": True, "data": data}
                if status == 404:
                    return {"success": False, "error": "not_found"}
                return {"success": False, "error": "unavailable", "status": status}
    except (asyncio.TimeoutError, aiohttp.ClientError):
        return {"success": False, "error": "unavailable"}
    except Exception:
        logger.exception("[Backend API] Unexpected player home API failure")
        return {"success": False, "error": "unavailable"}


async def get_bot_faq() -> dict[str, Any]:
    """The «Частые вопросы» the organizer keeps in the CRM; the caller falls back to the built-in list on any failure."""
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/faq"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(url, headers=_base_headers()) as response:
                data = await response.json() if response.status == 200 else None
                if isinstance(data, dict) and isinstance(data.get("entries"), list):
                    return {"success": True, "data": data["entries"]}
                return {"success": False, "error": "unavailable", "status": response.status}
    except (asyncio.TimeoutError, aiohttp.ClientError, ValueError):
        return {"success": False, "error": "unavailable"}
    except Exception:
        logger.exception("[Backend API] Unexpected FAQ API failure")
        return {"success": False, "error": "unavailable"}


async def submit_evening_date_choice(choice_id: str, telegram_user_id: int, answer: int, chat_id: int, message_id: int) -> dict[str, Any]:
    if not BOT_API_BASE_URL or not BOT_API_SECRET:
        return {"success": False, "error": "configuration"}
    url = f"{BOT_API_BASE_URL.rstrip('/')}/api/bot/evening-date-choices/{choice_id}/answer"
    try:
        timeout = aiohttp.ClientTimeout(total=BOT_API_TIMEOUT_SECONDS)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(url, headers=_base_headers(), json={"telegram_user_id": telegram_user_id, "answer": answer, "chat_id": chat_id, "message_id": message_id}) as response:
                data = await response.json()
                if response.status == 200 and isinstance(data, dict) and data.get("success") is True:
                    return data
                return {"success": False, "error": data.get("code") or ("forbidden" if response.status == 403 else "unavailable") if isinstance(data, dict) else "unavailable"}
    except Exception as exc:
        logger.warning("[Backend API] Date choice failed (%s)", type(exc).__name__)
        return {"success": False, "error": "unavailable"}
