from datetime import datetime, timedelta, timezone as utc_zone
from urllib.parse import urlencode
from unittest.mock import patch
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from apps.assessments.context import rules_context
from apps.core.models import SettingsVersion
from apps.core.settings_service import get_active_settings
from apps.reminders.models import ReminderSchedule
from apps.reminders.tasks import send_due_reminders
from tests.test_api import athlete, answers, post_assessment  # noqa: F401

pytestmark = pytest.mark.django_db(databases=["default", "pii"], transaction=True)


@pytest.mark.parametrize("tolerance,initial_threshold,next_threshold", [(3, 3, 2), (3, 2, 3)])
def test_rules_at_start_survive_changes(athlete, tolerance, initial_threshold, next_threshold):
    cfg = get_active_settings()
    cfg.data["thresholds"]["tolerance_flag_max"] = initial_threshold
    cfg.is_active = False
    cfg.save()
    settings_version = cfg.version
    cfg.data["thresholds"]["tolerance_flag_max"] = next_threshold
    SettingsVersion.objects.create(version=settings_version + 1, data=cfg.data, is_active=True)
    a = answers(tolerance=tolerance)
    if tolerance <= initial_threshold:
        a["restq"] = {"timing": "before", "answers": {str(i): i % 7 for i in range(1, 78)}}
    body = {"client_uuid": str(uuid4()), "settings_version": settings_version, "rules_context": rules_context(settings_version), "form_version": 2, "answers": a}
    saved = athlete.post("/api/assessments/", body, format="json")
    assert saved.status_code == 201, saved.data
    rec = saved.json()
    assert rec["red_flag"] == (tolerance <= initial_threshold)
    assert rec["settings_version"] == settings_version and rec["form_version"] == 2
    if "restq" in a:
        assert rec["restq"]["answers"] == a["restq"]["answers"]
    else:
        assert rec["restq"] is None
    body["answers"]["q6_1"] = True
    assert athlete.post("/api/assessments/", body, format="json").status_code == 409


def test_late_record_keeps_profile_and_other_draft(athlete):
    before = athlete.get("/api/profile/").json()
    old = str(uuid4())
    new = str(uuid4())
    for identifier in (old, new):
        assert athlete.put("/api/assessments/draft/", {"data": {"client_uuid": identifier}}, format="json").status_code == 200
    assert athlete.patch("/api/profile/", {
        "sport": None, "sport_custom": "Бег", "trainings_per_week": 9, "season_period": "camp",
    }, format="json").status_code == 200
    response = athlete.post("/api/assessments/", {
        "client_uuid": old, "profile_context": before["assessment_context"],
        "filled_at": (timezone.now() - timedelta(hours=1)).isoformat(), "answers": answers(),
    }, format="json")
    assert response.status_code == 201, response.data
    assert response.json()["sport"]["name"] == before["sport_name"]
    profile = athlete.get("/api/profile/").json()
    assert profile["trainings_per_week"] == 9 and profile["season_period"] == "camp"
    assert athlete.get("/api/assessments/draft/", {"client_uuid": new}).status_code == 200
    assert athlete.get("/api/assessments/draft/", {"client_uuid": old}).status_code == 404


def test_draft_rejects_stale_revision(athlete):
    uid = str(uuid4())
    path = "/api/assessments/draft/"
    draft = athlete.put(path, {"data": {"client_uuid": uid, "step": 2}}, format="json").json()
    body = {"data": {"client_uuid": uid, "step": 4}, "revision": draft["updated_at"]}
    assert athlete.put(path, body, format="json").status_code == 200
    body["data"]["step"] = 3
    assert athlete.put(path, body, format="json").status_code == 409
    assert athlete.get(path).json()["data"]["step"] == 4


def test_delete_older_draft_keeps_newer_and_rejects_stale_writes(athlete):
    path = "/api/assessments/draft/"
    old_uid = str(uuid4())
    newer_uid = str(uuid4())
    old = athlete.put(path, {"data": {"client_uuid": old_uid, "step": 1}}, format="json").json()
    edited = athlete.put(path, {
        "data": {"client_uuid": old_uid, "step": 2}, "revision": old["updated_at"],
    }, format="json").json()
    assert athlete.put(path, {"data": {"client_uuid": newer_uid, "step": 3}}, format="json").status_code == 200

    def delete_at(revision):
        query = urlencode({"client_uuid": old_uid, "revision": revision})
        return athlete.delete(f"{path}?{query}")

    assert delete_at(old["updated_at"]).status_code == 409
    assert athlete.get(path, {"client_uuid": old_uid}).json()["data"]["step"] == 2
    assert delete_at(edited["updated_at"]).status_code == 204
    assert delete_at(edited["updated_at"]).status_code == 204
    assert athlete.get(path, {"client_uuid": old_uid}).status_code == 404
    assert athlete.get(path).json()["data"]["client_uuid"] == newer_uid
    late_save = athlete.put(path, {
        "data": {"client_uuid": old_uid, "step": 2}, "revision": edited["updated_at"],
    }, format="json")
    assert late_save.status_code == 409 and late_save.json()["code"] == "draft_missing"
    assert athlete.get(path, {"client_uuid": old_uid}).status_code == 404


def test_local_birthday_and_period_export(athlete):
    moment = datetime(2026, 5, 9, 21, 30, tzinfo=utc_zone.utc)
    with patch("django.utils.timezone.now", return_value=moment):
        assert post_assessment(athlete).json()["age"] == 28
        assert athlete.get("/api/profile/").json()["age"] == 28
        data = athlete.get("/api/export/data/", {"from": "2026-05-10", "to": "2026-05-10"}).json()
    assert len(data["assessments"]) == 1
    assert data["profile"]["total_experience"] == 20
    assert data["profile"]["sport_experience"] == 18


def test_missing_device_is_not_success(athlete):
    assert post_assessment(athlete).status_code == 201
    ReminderSchedule.objects.update(next_notify_at=timezone.now() - timedelta(minutes=1))
    assert send_due_reminders() == 0


def test_account_deletion_can_resume(athlete):
    from django.db import OperationalError
    from apps.accounts.models import AccountDeletion, User
    from apps.accounts.services import delete_account, process_account_deletion
    from apps.pii.models import Identity

    user = User.objects.get(role="athlete")
    code = user.code
    with patch("apps.accounts.services.process_account_deletion", side_effect=OperationalError):
        with pytest.raises(OperationalError):
            delete_account(user)
    assert not User.objects.get(code=code).is_active
    assert Identity.objects.filter(code=code).exists()
    assert AccountDeletion.objects.filter(code=code).exists()
    process_account_deletion(code)
    process_account_deletion(code)
    assert not User.objects.filter(code=code).exists()
    assert not Identity.objects.filter(code=code).exists()


def test_parallel_identical_sync_creates_one_record(athlete):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from django.db import connections
    from rest_framework.test import APIClient

    body = {"client_uuid": str(uuid4()), "answers": answers()}
    start = Barrier(2, timeout=5)

    def send():
        client = APIClient()
        client.credentials(**athlete._credentials)
        try:
            start.wait()
            response = client.post("/api/assessments/", body, format="json")
            return response.status_code, response.json().get("id")
        finally:
            connections.close_all()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: send(), range(2)))
    assert sorted(status for status, _ in results) == [200, 201]
    assert results[0][1] == results[1][1]


def test_push_retry_and_acceptance(athlete):
    from apps.reminders.models import DeviceToken

    assert post_assessment(athlete).status_code == 201
    schedule = ReminderSchedule.objects.get()
    DeviceToken.objects.create(user=schedule.user, token="test-subscription", platform="web", subscription={"example": True})
    due = timezone.now() - timedelta(minutes=1)
    ReminderSchedule.objects.update(next_notify_at=due, due_date=timezone.now().astimezone(ZoneInfo(schedule.timezone)).date())
    with patch("apps.reminders.tasks.notify_moment", return_value=due), patch("apps.reminders.tasks.send_web_push", return_value="retry"):
        assert send_due_reminders() == 0
    schedule.refresh_from_db()
    assert schedule.stage == 0 and schedule.next_notify_at > due
    ReminderSchedule.objects.update(next_notify_at=due)
    with patch("apps.reminders.tasks.send_web_push", return_value="accepted"):
        assert send_due_reminders() == 1
    schedule.refresh_from_db()
    assert schedule.stage == 1


def test_complete_rejects_changed_draft_on_second_device(athlete):
    uid = str(uuid4())
    path = "/api/assessments/draft/"
    draft = athlete.put(path, {"data": {"client_uuid": uid, "step": 2}}, format="json").json()
    revision = draft["updated_at"]
    athlete.put(path, {"data": {"client_uuid": uid, "step": 5}, "revision": revision}, format="json")
    response = athlete.post("/api/assessments/", {
        "client_uuid": uid, "form_version": 2, "draft_revision": revision, "answers": answers(),
    }, format="json")
    assert response.status_code == 409
    assert athlete.get(path).json()["data"]["step"] == 5
