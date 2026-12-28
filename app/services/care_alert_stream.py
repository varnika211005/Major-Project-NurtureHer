"""Real-time push for care-team alerts (Server-Sent Events).

``broker`` is an in-process wake-up signal: ``raise_alert`` publishes the recipient ids after it
commits, and each open stream for those users re-reads its alert list at once (well under a second).
The stream also re-checks the database every ``DB_CHECK_SECONDS``, so alerts raised in another worker
process still arrive within that time; the client keeps HTTP polling as a fallback if the stream drops.

The stream reuses ``list_for_user``, so the same consent checks apply on every push: a revoked
caregiver stops receiving at once. Streams close after ``MAX_STREAM_SECONDS``; the client reconnects
with its current token, so authentication is re-checked regularly.
"""

from __future__ import annotations

import asyncio
import time
from collections import defaultdict
from collections.abc import AsyncIterator, Awaitable, Callable, Iterable
from uuid import UUID

DB_CHECK_SECONDS = 2.0
HEARTBEAT_SECONDS = 15.0
MAX_STREAM_SECONDS = 300.0


class AlertBroker:
    def __init__(self) -> None:
        self._subscribers: dict[UUID, set[asyncio.Event]] = defaultdict(set)

    def subscribe(self, user_id: UUID) -> asyncio.Event:
        event = asyncio.Event()
        self._subscribers[user_id].add(event)
        return event

    def unsubscribe(self, user_id: UUID, event: asyncio.Event) -> None:
        events = self._subscribers.get(user_id)
        if events is not None:
            events.discard(event)
            if not events:
                self._subscribers.pop(user_id, None)

    def publish(self, user_ids: Iterable[UUID]) -> None:
        for user_id in user_ids:
            for event in self._subscribers.get(user_id, ()):
                event.set()

    def subscriber_count(self, user_id: UUID) -> int:
        return len(self._subscribers.get(user_id, ()))


broker = AlertBroker()


async def event_stream(
    user_id: UUID,
    snapshot: Callable[[], Awaitable[tuple[str, str]]],
    is_disconnected: Callable[[], Awaitable[bool]],
    *,
    db_check_seconds: float = DB_CHECK_SECONDS,
    max_seconds: float = MAX_STREAM_SECONDS,
) -> AsyncIterator[str]:
    """Yield SSE frames for one user. ``snapshot`` returns (change signature, JSON payload)."""
    wake = broker.subscribe(user_id)
    try:
        yield "retry: 3000\n\n"
        started = last_sent = time.monotonic()
        last_signature: str | None = None
        while time.monotonic() - started < max_seconds:
            if await is_disconnected():
                break
            wake.clear()  # cleared before reading, so a publish during the read is not lost
            signature, payload = await snapshot()
            if signature != last_signature:
                last_signature = signature
                last_sent = time.monotonic()
                yield f"event: alerts\ndata: {payload}\n\n"
            elif time.monotonic() - last_sent >= HEARTBEAT_SECONDS:
                last_sent = time.monotonic()
                yield ": keep-alive\n\n"
            try:
                await asyncio.wait_for(wake.wait(), timeout=db_check_seconds)
            except asyncio.TimeoutError:
                pass
    finally:
        broker.unsubscribe(user_id, wake)
