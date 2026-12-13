import logging

from django.conf import settings

log = logging.getLogger(__name__)


def send_push(tokens, title, body):
    """Текст уведомления не содержит медицинских сведений (ТЗ п. 5.5, раздел 7)."""
    if not tokens:
        return False
    if settings.PUSH_BACKEND == "fcm":
        import firebase_admin
        from firebase_admin import messaging

        if not firebase_admin._apps:
            firebase_admin.initialize_app()  # ключ — переменная GOOGLE_APPLICATION_CREDENTIALS
        results = messaging.send_each_for_multicast(
            messaging.MulticastMessage(tokens=list(tokens), notification=messaging.Notification(title=title, body=body))
        )
        return results.success_count > 0
    log.info("Reminder provider is disabled")
    return False


def send_web_push(subscription):
    """Возвращает состояние отправки без записи идентификатора устройства в лог."""
    from pywebpush import WebPushException, webpush
    from requests import RequestException, Session

    class PushSession(Session):
        def post(self, url, data=None, json=None, **kwargs):
            return super().post(url, data=data, json=json, allow_redirects=False, **kwargs)

    if not settings.WEB_PUSH_PRIVATE_KEY or not settings.WEB_PUSH_SUBJECT:
        return "retry"
    try:
        with PushSession() as session:
            response = webpush(
                subscription_info=subscription, data="{}",
                vapid_private_key=settings.WEB_PUSH_PRIVATE_KEY,
                vapid_claims={"sub": settings.WEB_PUSH_SUBJECT},
                timeout=8, ttl=3600, requests_session=session,
            )
    except WebPushException as error:
        code = error.response.status_code if error.response is not None else None
        return "expired" if code in (404, 410) else "retry"
    except (RequestException, OSError, ValueError):
        return "retry"
    return "accepted" if response.status_code in (200, 201, 202, 204) else "retry"
