from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.core.settings_service import get_active_settings
from apps.reminders import tasks as reminder_tasks
from apps.reminders.models import DeviceToken, ReminderSchedule
from apps.reminders.services import notify_moment, schedule_next

pytestmark = pytest.mark.django_db(databases=["default", "pii"], transaction=True)
PASSWORD = "Str0ng-pass-123"


def _make_user(email="rem@example.com"):
    c = APIClient()
    start = c.post("/api/auth/register/start/", {
        "contact": email, "birth_date": "1998-05-10", "consent": True,
    }, format="json")
    c.post("/api/auth/register/verify/", {
        "contact": email, "password": PASSWORD, "code": start.data["debug_code"],
    }, format="json")
    return User.objects.order_by("-created_at").first(), c


def _schedule(user, **fields):
    sch, _ = ReminderSchedule.objects.update_or_create(user=user, defaults=fields)
    return sch


def test_notify_moment_offsets_and_time():
    user, _ = _make_user("moment@example.com")
    sch = _schedule(
        user, timezone="Europe/Moscow", notify_time=time(9, 0),
        due_date=date(2026, 1, 10), offsets_days=[0, 1, 3], stage=0,
    )
    assert notify_moment(sch, [0, 1, 3], 0) == datetime(2026, 1, 10, 9, 0, tzinfo=ZoneInfo("Europe/Moscow"))
    assert notify_moment(sch, [0, 1, 3], 1) == datetime(2026, 1, 11, 9, 0, tzinfo=ZoneInfo("Europe/Moscow"))
    assert notify_moment(sch, [0, 1, 3], 2) == datetime(2026, 1, 13, 9, 0, tzinfo=ZoneInfo("Europe/Moscow"))
    assert notify_moment(sch, [0, 1, 3], 3) is None


def test_schedule_next_resets_stage():
    user, _ = _make_user("next@example.com")
    cfg = get_active_settings().data
    sch = schedule_next(user, date(2026, 2, 1), cfg)
    assert sch.stage == 0
    assert sch.offsets_days == cfg["reminders"]["offsets_days"]
    assert sch.next_notify_at == notify_moment(sch, sch.offsets_days, 0)


def test_send_due_reminders_offsets_and_provider(monkeypatch):
    user, _ = _make_user("send@example.com")
    sch = _schedule(
        user, timezone="Europe/Moscow", notify_time=time(9, 0),
        due_date=timezone.localdate(), offsets_days=[0, 1, 3], stage=0,
        next_notify_at=timezone.now() - timedelta(minutes=1),
    )
    DeviceToken.objects.create(user=user, token="tok-1", platform="web")
    monkeypatch.setattr(reminder_tasks, "send_web_push", lambda sub: "accepted")
    monkeypatch.setattr(reminder_tasks, "send_push", lambda tokens, title, body: "accepted")

    sent = reminder_tasks.send_due_reminders()
    sch.refresh_from_db()
    assert sent == 1
    assert sch.stage == 1
    assert sch.next_notify_at == notify_moment(sch, [0, 1, 3], 1)


def test_send_due_reminders_retry_on_provider_error(monkeypatch):
    user, _ = _make_user("retry@example.com")
    now = timezone.now()
    sch = _schedule(
        user, timezone="Europe/Moscow", notify_time=time(9, 0),
        due_date=timezone.localdate(), offsets_days=[0, 1, 3], stage=0,
        next_notify_at=now - timedelta(minutes=1),
    )
    DeviceToken.objects.create(
        user=user, token="tok-2", platform="web",
        subscription={"endpoint": "https://example.test/push"},
    )
    monkeypatch.setattr(reminder_tasks, "send_web_push", lambda sub: "retry")
    monkeypatch.setattr(reminder_tasks, "send_push", lambda tokens, title, body: "disabled")

    reminder_tasks.send_due_reminders()
    sch.refresh_from_db()
    assert sch.stage == 0
    assert sch.next_notify_at <= timezone.now() + timedelta(minutes=16)
    assert sch.next_notify_at >= timezone.now() + timedelta(minutes=14)


def test_send_due_reminders_skips_without_device(monkeypatch):
    user, _ = _make_user("nodevice@example.com")
    sch = _schedule(
        user, timezone="Europe/Moscow", notify_time=time(9, 0),
        due_date=timezone.localdate(), offsets_days=[0, 1, 3], stage=0,
        next_notify_at=timezone.now() - timedelta(minutes=1),
    )
    monkeypatch.setattr(reminder_tasks, "send_web_push", lambda sub: "accepted")
    monkeypatch.setattr(reminder_tasks, "send_push", lambda tokens, title, body: "accepted")

    reminder_tasks.send_due_reminders()
    sch.refresh_from_db()
    assert sch.stage == 1


def test_s9_unsubscribe_removes_device():
    user, c = _make_user("unsub@example.com")
    login = c.post("/api/auth/login/", {"contact": "unsub@example.com", "password": PASSWORD}, format="json")
    c.credentials(HTTP_AUTHORIZATION="Bearer " + login.data["access"])
    DeviceToken.objects.create(user=user, token="tok-unsub", platform="web")
    assert DeviceToken.objects.filter(user=user, token="tok-unsub").exists()
    r = c.delete("/api/devices/", {"token": "tok-unsub"}, format="json")
    assert r.status_code == 204
    assert not DeviceToken.objects.filter(user=user, token="tok-unsub").exists()


def test_s9_unsubscribe_does_not_remove_other_user():
    user1, c1 = _make_user("unsub1@example.com")
    user2, _ = _make_user("unsub2@example.com")
    DeviceToken.objects.create(user=user2, token="tok-other", platform="web")
    login = c1.post("/api/auth/login/", {"contact": "unsub1@example.com", "password": PASSWORD}, format="json")
    c1.credentials(HTTP_AUTHORIZATION="Bearer " + login.data["access"])
    r = c1.delete("/api/devices/", {"token": "tok-other"}, format="json")
    assert r.status_code == 204
    assert DeviceToken.objects.filter(user=user2, token="tok-other").exists()

def test_legacy_retry_then_acceptance(monkeypatch):
    user, _ = _make_user("legacy@example.com")
    now = timezone.now()
    sch = _schedule(
        user, timezone="UTC", notify_time=now.time(), due_date=now.date(),
        offsets_days=[0, 1, 3], stage=0, next_notify_at=now,
    )
    DeviceToken.objects.create(user=user, token="legacy", platform="android")
    monkeypatch.setattr(reminder_tasks, "send_push", lambda *args: "retry")
    assert reminder_tasks.send_due_reminders() == 0
    sch.refresh_from_db()
    assert sch.stage == 0
    assert now + timedelta(minutes=15) <= sch.next_notify_at <= timezone.now() + timedelta(minutes=15)

    sch.next_notify_at = now
    sch.save()
    DeviceToken.objects.create(user=user, token="web", platform="web", subscription={"endpoint": "dummy"})
    monkeypatch.setattr(reminder_tasks, "send_web_push", lambda sub: "accepted")
    assert reminder_tasks.send_due_reminders() == 1
    sch.refresh_from_db()
    assert sch.stage == 1
