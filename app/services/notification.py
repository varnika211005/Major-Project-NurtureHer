import asyncio
import logging

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.alert import Alert
from app.models.user import User
from app.repositories.alerts import AlertRepository

logger = logging.getLogger(__name__)

# Longest an alert-raising request waits for the Celery broker before giving up on the SMS.
QUEUE_TIMEOUT_SECONDS = 5.0


class NotificationService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def queue_sms_alert(self, user: User, message: str) -> Alert:
        sms_enabled = settings.sms_provider.lower() != "none"
        if not user.phone:
            status = "skipped_no_phone"
        elif not sms_enabled:
            status = "skipped_sms_disabled"
        else:
            status = "queued"
        alert = await AlertRepository(self.db).create(user_id=user.id, message=message, sent_status=status, sent_at=None)
        if status == "queued" and not await self._enqueue(str(alert.id), user.phone, message):
            alert.sent_status = "queue_failed"
            await self.db.flush()
        return alert

    async def _enqueue(self, alert_id: str, phone: str, message: str) -> bool:
        """Hand the SMS to Celery without ever failing or stalling the request that raised the alert.

        ``delay`` publishes synchronously and retries while the broker is unreachable, so it runs in a
        thread with a timeout. In-app care alerts are stored separately and are unaffected either way.
        """
        # Import lazily so Celery can load tasks without cycling through
        # app.services -> notification -> app.workers.tasks.
        from app.workers.tasks import send_sms_alert

        try:
            await asyncio.wait_for(asyncio.to_thread(send_sms_alert.delay, alert_id, phone, message), QUEUE_TIMEOUT_SECONDS)
            return True
        except Exception as exc:  # broker down, timeout, serialization: SMS is best-effort
            logger.error("Could not queue SMS alert %s: %s", alert_id, exc.__class__.__name__)
            return False
