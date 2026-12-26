from datetime import datetime, timedelta, timezone as utc_zone
from zoneinfo import ZoneInfo
from unittest.mock import patch
from uuid import uuid4

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.reminders.models import DeviceToken, ReminderSchedule
from apps.reminders.tasks import send_due_reminders
from tests.test_api import PASSWORD, answers, athlete, post_assessment  # noqa: F401

pytestmark = pytest.mark.django_db(databases=["default", "pii"], transaction=True)


def test_s11_illness_flag_does_not_carry_to_the_next_record(athlete):
    illness = post_assessment(athlete, q4_1=True, q4_2=["fever"], q4_3=2)
    assert illness.status_code == 201
    assert illness.json()["red_flag"] is True
    assert "Заболевание за последний месяц" in illness.json()["result"]["reasons"]
    recovered = post_assessment(athlete, q4_1=False)
    assert recovered.status_code == 201
    assert recovered.json()["red_flag"] is False


def test_s15_hrv_is_empty_and_does_not_change_result(athlete):
    with_hrv = post_assessment(
        athlete, hrv={"has_device": True, "value": 44, "device": "Polar", "metric": "rmssd", "conditions": "morning"}
    ).json()
    response = post_assessment(athlete, hrv={"has_device": False})
    assert response.status_code == 201
    record = response.json()
    assert record["answers"]["hrv"] == {"has_device": False}
    assert record["hrv"]["value"] is None
    assert record["result"] == with_hrv["result"]


@pytest.mark.parametrize("hour", [13, 22])
def test_s16_assessment_exactly_ten_days_later(athlete, hour):
    now = datetime(2026, 12, 12, hour, 10, tzinfo=utc_zone.utc)
    zone = ZoneInfo("Europe/Moscow")
    earlier = now - timedelta(days=10)
    results = []
    for moment, season in [(earlier, "preparation"), (now, "camp")]:
        with patch("django.utils.timezone.now", return_value=now):
            response = athlete.post("/api/assessments/", {
                "client_uuid": str(uuid4()), "filled_at": moment.isoformat(), "answers": answers(season_period=season),
            }, format="json")
        assert response.status_code == 201
        results.append(response.json())
    schedule = athlete.get("/api/reminders/settings/").json()
    assert results[0]["next_due_date"] == (earlier.astimezone(zone).date() + timedelta(days=30)).isoformat()
    assert schedule["due_date"] == results[-1]["next_due_date"] == (now.astimezone(zone).date() + timedelta(days=30)).isoformat()


def test_s18_dispatched_push_uses_only_generic_copy(athlete):
    assert post_assessment(athlete, q6_1=True).status_code == 201
    schedule = ReminderSchedule.objects.get()
    DeviceToken.objects.create(user=schedule.user, token="acceptance-device", platform="web")
    ReminderSchedule.objects.update(next_notify_at=timezone.now() - timedelta(seconds=1))
    with patch("apps.reminders.tasks.send_push", return_value="accepted") as send:
        assert send_due_reminders() == 1
    send.assert_called_once_with(["acceptance-device"], "Самооценка", "Пора пройти самооценку состояния")
    schedule = ReminderSchedule.objects.get()
    assert schedule.stage == 1
    assert schedule.next_notify_at.date() == schedule.due_date + timedelta(days=1)


def test_s19_old_authentication_stops_working(athlete):
    assert post_assessment(athlete).status_code == 201
    assert athlete.delete("/api/account/", {"password": PASSWORD}, format="json").status_code == 204
    assert not User.objects.filter(is_active=True, role="athlete").exists()
    assert athlete.get("/api/assessments/").status_code in (401, 403)
    assert APIClient().post("/api/auth/login/", {"contact": athlete.email, "password": PASSWORD}, format="json").status_code == 401
