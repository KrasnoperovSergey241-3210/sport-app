import logging

from django.conf import settings

log = logging.getLogger(__name__)


def send_push(tokens, title, body):
    """Текст уведомления не содержит медицинских сведений (ТЗ п. 5.5, раздел 7)."""
    if not tokens:
        return "no_devices"
    if settings.PUSH_BACKEND == "console":
        log.info("Reminder provider is disabled")
        return "disabled"
    if settings.PUSH_BACKEND != "fcm":
        log.error("Unknown reminder provider")
        return "retry"

    import firebase_admin
    from firebase_admin import messaging
    from firebase_admin.exceptions import FirebaseError
    from google.auth.exceptions import GoogleAuthError
    from requests import RequestException

    accepted = False
    try:
        try:
            app = firebase_admin.get_app()
        except ValueError:
            app = firebase_admin.initialize_app(options={"httpTimeout": 8})
        notification = messaging.Notification(title=title, body=body)
        for start in range(0, len(tokens), 500):
            message = messaging.MulticastMessage(tokens=tokens[start:start + 500], notification=notification)
            result = messaging.send_each_for_multicast(message, app=app)
            accepted |= result.success_count > 0
    except (FirebaseError, GoogleAuthError, RequestException, OSError, ValueError) as error:
        log.warning("FCM delivery failed (%s)", type(error).__name__)
    return "accepted" if accepted else "retry"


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
