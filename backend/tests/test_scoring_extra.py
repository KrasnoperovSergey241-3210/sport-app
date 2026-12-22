from datetime import date, datetime, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.assessments.scoring import (
    kerdo_class, kerdo_index, YESNO_FLAG_QUESTIONS, answer_key,
)
from apps.core.utils import age_on
from apps.profiles.models import AthleteProfile, Sport

pytestmark = pytest.mark.django_db(databases=["default", "pii"], transaction=True)
PASSWORD = "Str0ng-pass-123"
MOSCOW = ZoneInfo("Europe/Moscow")


def _local_today():
    return timezone.now().astimezone(MOSCOW).date()


def _answers(**over):
    a = {
        "season_period": "preparation", "trainings_per_week": 6, "hours_per_week": 12.5, "tolerance": 5,
        "q4_4": "none", "bp": {"measured": True, "sbp": 118, "dbp": 74, "pulse": 64}, "hrv": {"has_device": False},
    }
    for q in YESNO_FLAG_QUESTIONS:
        a[answer_key(q)] = False
    a.update(over)
    return a


@pytest.fixture
def athlete():
    c = APIClient()
    email = f"a{__import__('uuid').uuid4().hex[:8]}@example.com"
    start = c.post("/api/auth/register/start/", {
        "contact": email, "birth_date": "1998-05-10", "consent": True,
    }, format="json")
    r = c.post("/api/auth/register/verify/", {
        "contact": email, "password": PASSWORD, "code": start.data["debug_code"],
    }, format="json")
    c.credentials(HTTP_AUTHORIZATION="Bearer " + r.data["access"])
    return c


def test_s8_kerdo_boundaries():
    assert kerdo_index(74, 64) == Decimal("-15.6")
    assert kerdo_class(kerdo_index(74, 64)) == "vagotonia"
    assert kerdo_class(Decimal("-15.0")) == "balance"
    assert kerdo_class(Decimal("15.0")) == "balance"
    assert kerdo_class(Decimal("15.1")) == "sympathicotonia"
    assert kerdo_class(Decimal("-15.1")) == "vagotonia"


def test_s8_age_on_birthday():
    assert age_on(date(2000, 12, 16), date(2026, 12, 16)) == 26
    assert age_on(date(2000, 12, 16), date(2026, 12, 15)) == 25
    assert age_on(date(2000, 12, 16), date(2026, 12, 17)) == 26


def test_s8_local_midnight_and_timezone():
    moscow = ZoneInfo("Europe/Moscow")
    just_after = datetime(2026, 12, 16, 0, 30, tzinfo=moscow)
    assert just_after.astimezone(moscow).date() == date(2026, 12, 16)
    utc = just_after.astimezone(ZoneInfo("UTC"))
    assert utc.date() == date(2026, 12, 15)


def test_s8_two_today_one_yesterday_ids(athlete):
    Sport.objects.create(name="Плавание", type_esc="выносливость", intensity_esc="высокой интенсивности",
                         static_mitchell="низкая", dynamic_mitchell="высокая")
    athlete.put("/api/profile/", {
        "last_name": "Иванов", "first_name": "Иван", "sex": "male", "sport": Sport.objects.get().id,
        "start_age_any": 8, "start_age_sport": 10, "trainings_per_week": 6, "hours_per_week": "12.5",
    }, format="json")
    ids_today = []
    today_local = None
    for _ in (0, 0):
        r = athlete.post("/api/assessments/", {
            "client_uuid": __import__("uuid").uuid4().hex,
            "filled_at": timezone.now().isoformat(),
            "answers": _answers(),
        }, format="json")
        assert r.status_code == 201
        ids_today.append(r.json()["id"])
        today_local = r.json()["local_date"]
    r = athlete.post("/api/assessments/", {
        "client_uuid": __import__("uuid").uuid4().hex,
        "filled_at": (timezone.now() - timedelta(days=1)).isoformat(),
        "answers": _answers(),
    }, format="json")
    assert r.status_code == 201
    yesterday_id = r.json()["id"]
    yesterday_local = r.json()["local_date"]
    ex = athlete.get(f"/api/export/data/?from={today_local}&to={today_local}").json()
    assert {row["id"] for row in ex["assessments"]} == set(ids_today)
    ex_y = athlete.get(f"/api/export/data/?from={yesterday_local}&to={yesterday_local}").json()
    assert {row["id"] for row in ex_y["assessments"]} == {yesterday_id}


def test_s8_include_name_false_hides_name(athlete):
    athlete.put("/api/profile/", {
        "last_name": "Иванов", "first_name": "Иван", "sex": "male", "sport_custom": "Бег",
        "start_age_any": 8, "start_age_sport": 10, "trainings_per_week": 6, "hours_per_week": "12.5",
    }, format="json")
    ex = athlete.get("/api/export/data/?include_name=0").json()
    assert "first_name" not in ex["profile"] and "last_name" not in ex["profile"]
    ex2 = athlete.get("/api/export/data/?include_name=1").json()
    assert ex2["profile"]["first_name"] == "Иван"