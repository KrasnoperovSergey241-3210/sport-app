import copy
import uuid

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.assessments.models import SelfAssessment
from apps.assessments.scoring import YESNO_FLAG_QUESTIONS, answer_key
from apps.assessments.services import complete_assessment
from apps.core.default_settings import DEFAULT_SETTINGS
from apps.core.models import AuditLog, SettingsVersion
from apps.core.settings_service import get_active_settings, validate_settings
from apps.profiles.models import AthleteProfile, Sport

pytestmark = pytest.mark.django_db(databases=["default", "pii"], transaction=True)
PASSWORD = "Str0ng-pass-123"


def _new_version(data, comment="", approved_by=""):
    last = SettingsVersion.objects.order_by("-version").first()
    version = (last.version + 1) if last else 1
    SettingsVersion.objects.filter(is_active=True).update(is_active=False)
    obj = SettingsVersion.objects.create(
        version=version, data=data, is_active=True, comment=comment, approved_by=approved_by,
    )
    AuditLog.objects.create(
        action="settings_activated",
        object_type="settings_version",
        object_id=str(obj.version),
        details={"comment": comment, "approved_by": approved_by},
    )
    return obj


def _answers(**over):
    a = {
        "season_period": "preparation", "trainings_per_week": 6, "hours_per_week": 12.5, "tolerance": 5,
        "q4_4": "none", "bp": {"measured": True, "sbp": 118, "dbp": 74, "pulse": 64}, "hrv": {"has_device": False},
    }
    for q in YESNO_FLAG_QUESTIONS:
        a[answer_key(q)] = False
    a.update(over)
    return a


def _payload(answers, **over):
    payload = {
        "client_uuid": uuid.uuid4(),
        "form_version": 1,
        "answers": answers,
    }
    payload.update(over)
    return payload


def test_activate_second_version_changes_threshold_without_rebuild():
    first = get_active_settings()
    assert first.version == 1
    changed = copy.deepcopy(DEFAULT_SETTINGS)
    changed["thresholds"]["sbp_max"] = 140
    changed["thresholds"]["dbp_max"] = 95
    changed["texts"]["reasons"]["3.4"] = "Давление {sbp}/{dbp} выше порога"
    validate_settings(changed)
    second = _new_version(changed, comment="Порог АД 140/95", approved_by="Постановщик 15.12.2026")
    assert second.version == 2 and second.is_active
    assert SettingsVersion.objects.filter(is_active=True).count() == 1
    assert get_active_settings().version == 2
    assert get_active_settings().data["thresholds"]["sbp_max"] == 140
    old = SettingsVersion.objects.get(version=1)
    assert old.is_active is False
    assert old.data["thresholds"]["sbp_max"] == 135


def test_old_record_keeps_previous_result():
    user = User.objects.create_user("s7-athlete", PASSWORD)
    Sport.objects.create(name="Плавание", type_esc="выносливость", intensity_esc="высокой интенсивности",
                         static_mitchell="низкая", dynamic_mitchell="высокая")
    AthleteProfile.objects.create(
        user=user, sex="male", birth_date="1998-05-10", sport_custom="Плавание",
        start_age_any=8, start_age_sport=10, trainings_per_week=6, hours_per_week="12.5",
        season_period="preparation",
    )
    answers = _answers(bp={"measured": True, "sbp": 120, "dbp": 80, "pulse": 64})

    first_cfg = get_active_settings()
    rec1 = complete_assessment(user, _payload(answers), first_cfg, "s7-1")
    assert rec1.red_flag is False
    assert rec1.settings_version.version == 1

    changed = copy.deepcopy(first_cfg.data)
    changed["thresholds"]["sbp_max"] = 110
    changed["thresholds"]["dbp_max"] = 70
    changed["texts"]["reasons"]["3.4"] = "Давление {sbp}/{dbp} выше порога"
    validate_settings(changed)
    _new_version(changed, comment="Строже порог")

    rec2 = complete_assessment(user, _payload(answers), get_active_settings(), "s7-2")
    assert rec2.red_flag is True
    assert rec2.settings_version.version == 2

    stored = SelfAssessment.objects.get(pk=rec1.pk)
    assert stored.red_flag is False
    assert stored.settings_version.version == 1


def test_unavailable_version_returns_conflict():
    client = APIClient()
    user = User.objects.create_user("s7-conflict", PASSWORD)
    client.force_authenticate(user=user)
    response = client.post("/api/assessments/", {
        "client_uuid": uuid.uuid4().hex,
        "settings_version": 999,
        "form_version": 1,
        "answers": _answers(),
    }, format="json")
    assert response.status_code == 409
    assert response.json()["code"] == "settings_conflict"


def test_activation_is_logged():
    first = get_active_settings()
    changed = copy.deepcopy(first.data)
    changed["reminders"]["normal_days"] = 45
    validate_settings(changed)
    second = _new_version(changed, comment="Срок 45 дней")
    assert second.version == 2
    assert SettingsVersion.objects.filter(is_active=True).get().version == 2
    assert SettingsVersion.objects.get(version=1).is_active is False


def test_activation_is_logged_in_audit():
    first = get_active_settings()
    changed = copy.deepcopy(first.data)
    changed["reminders"]["normal_days"] = 45
    validate_settings(changed)
    _new_version(changed, comment="Срок 45 дней")
    assert AuditLog.objects.filter(action="settings_activated", object_id="2").exists()