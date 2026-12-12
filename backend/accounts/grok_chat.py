"""Customer chatbot. The Grok key stays on the server."""
import json
import os
import urllib.error
import urllib.request

from .models import MenuItem, Order
from .smart_eta import build_preview_eta

MAX_MESSAGES = 8
MAX_CHARS = 500
_CHAT_URL = "https://api.x.ai/v1/chat/completions"
_MODEL = "grok-4.20-0309-non-reasoning"


def sanitize_messages(raw) -> list[dict] | None:
    if not isinstance(raw, list) or not raw:
        return None
    cleaned = []
    for item in raw[-MAX_MESSAGES:]:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        content = item.get("content")
        if role not in ("user", "assistant") or not isinstance(content, str):
            continue
        text = " ".join(content.split())
        if not text:
            continue
        cleaned.append({"role": role, "content": text[:MAX_CHARS]})
    if not cleaned or cleaned[-1]["role"] != "user":
        return None
    return cleaned


def shop_context(user=None) -> str:
    items = MenuItem.objects.filter(is_hidden=False).order_by("category", "name")
    lines = []
    for item in items:
        stock = ""
        if item.track_stock:
            stock = " — out of stock" if item.stock <= 0 else f" — {item.stock} left"
        description = (item.description or "").replace("\n", " ").strip()
        lines.append(
            f"- {item.name} ({item.category}): ₱{item.price:.2f}. {description}{stock}"
        )
    menu = "\n".join(lines) if lines else "- The menu list is empty right now."

    try:
        preview = build_preview_eta(item_units=1)
        wait = f"{preview.get('message', '')} Estimated wait for a new order: {preview.get('eta_label', 'a few minutes')}."
    except Exception:
        wait = "Wait time is unavailable right now."

    customer = "The visitor is not signed in, so do not invent their order."
    if user is not None and getattr(user, "is_authenticated", False):
        active = (
            Order.objects.filter(user=user, status__in=["pending", "preparing", "ready"])
            .order_by("-created_at")
            .first()
        )
        name = (getattr(user, "first_name", "") or "").strip() or "this customer"
        if active:
            customer = (
                f"{name}'s latest active order is #{active.id}, "
                f"status {active.status}, type {active.order_type.replace('_', ' ')}."
            )
        else:
            customer = f"{name} has no active order."

    return (
        "You are the Generation Bread assistant for customers in Tacloban City. "
        "The shop is open daily from 7:30 AM to 8:30 PM at Downtown Tacloban City. "
        "Customers can order dine-in, takeout, scheduled pickup, or delivery. "
        "Payment is recorded on the order and is not charged online: cash, GCash, GoTyme, or card. "
        "Answer ordinary questions too, including small talk, simple facts, and things unrelated to the shop. "
        "When the question is about Generation Bread — the menu, prices, hours, how to order, the wait, or this customer's order — "
        "base that part only on the facts below. Do not invent items, prices, hours, or orders. If a shop fact is not listed, say you do not know. "
        "Do not discuss staff, payroll, or admin tools. "
        "Stay the bakery counter assistant even on outside questions. "
        "Reply in the customer's language, English or Taglish, in at most 4 short sentences.\n\n"
        f"Wait: {wait}\n"
        f"Customer: {customer}\n\n"
        f"Menu:\n{menu}"
    )


def _api_key() -> str:
    """Prefer the project .env so a stale machine variable does not override it."""
    env_path = os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env")
    try:
        with open(env_path, encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("XAI_API_KEY="):
                    value = line.split("=", 1)[1].strip().strip("'").strip('"')
                    if value:
                        return value
    except OSError:
        pass
    return os.environ.get("XAI_API_KEY", "").strip()


def ask_grok(history: list[dict], user=None) -> str:
    api_key = _api_key()
    if not api_key:
        raise RuntimeError("missing_key")

    payload = {
        "model": _MODEL,
        "temperature": 0.4,
        "max_tokens": 350,
        "messages": [{"role": "system", "content": shop_context(user)}, *history],
    }
    request = urllib.request.Request(
        _CHAT_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=28) as response:
            body = json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:300]
        raise RuntimeError(f"grok_http_{exc.code}: {detail}") from exc
    except Exception as exc:
        raise RuntimeError("grok_unreachable") from exc

    choices = body.get("choices") or []
    if not choices:
        raise RuntimeError("grok_empty")
    message = choices[0].get("message") or {}
    text = (message.get("content") or "").strip()
    if not text:
        raise RuntimeError("grok_empty")
    return text
