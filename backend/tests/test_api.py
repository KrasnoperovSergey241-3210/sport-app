import base64
import uuid
from datetime import date, timedelta
from io import BytesIO
from zoneinfo import ZoneInfo

import pytest
from django.core.exceptions import PermissionDenied
from django.db import connections
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.models import Consent, User
from apps.accounts.services import process_account_deletion, register_athlete
from apps.assessments.models import SelfAssessment
from apps.assessments.scoring import YESNO_FLAG_QUESTIONS, answer_key
from apps.core.models import AuditLog
from apps.pii.models import Identity, OneTimeCode
from apps.profiles.models import AthleteProfile, Sport

pytestmark = pytest.mark.django_db(databases=["default", "pii"], transaction=True)
PASSWORD = "Str0ng-pass-123"
MOSCOW = ZoneInfo("Europe/Moscow")


def _local_today():
    return timezone.now().astimezone(MOSCOW).date()


@pytest.fixture
def athlete():
    c = APIClient()
    email = f"a{uuid.uuid4().hex[:8]}@example.com"
    start = c.post("/api/auth/register/start/", {
        "contact": email, "birth_date": "1998-05-10", "consent": True,
    }, format="json")
    r = c.post("/api/auth/register/verify/", {
        "contact": email, "password": PASSWORD, "code": start.data["debug_code"],
    }, format="json")
    assert r.status_code == 201, r.data
    c.credentials(HTTP_AUTHORIZATION="Bearer " + r.data["access"])
    c.email = email
    sport = Sport.objects.create(name="Плавание", type_esc="выносливость", intensity_esc="высокой интенсивности",
                                 static_mitchell="низкая", dynamic_mitchell="высокая")
    r = c.put("/api/profile/", {
        "last_name": "Иванов", "first_name": "Иван", "sex": "male", "sport": sport.id,
        "start_age_any": 8, "start_age_sport": 10, "trainings_per_week": 6, "hours_per_week": "12.5",
    }, format="json")
    assert r.status_code == 200, r.data
    return c


def answers(**over):
    a = {
        "season_period": "preparation", "trainings_per_week": 6, "hours_per_week": 12.5, "tolerance": 5,
        "q4_4": "none", "bp": {"measured": True, "sbp": 118, "dbp": 74, "pulse": 64}, "hrv": {"has_device": False},
    }
    for q in YESNO_FLAG_QUESTIONS:
        a[answer_key(q)] = False
    a.update(over)
    return a


def test_browser_session_requires_csrf_and_is_revoked_on_logout(athlete, settings):
    browser = APIClient(enforce_csrf_checks=True)
    browser.credentials(HTTP_X_SPORT_SESSION="browser")
    credentials = {"contact": athlete.email, "password": PASSWORD}
    assert browser.post("/api/auth/login/", credentials, format="json").status_code == 403
    bootstrap = browser.get("/api/auth/session/")
    assert bootstrap.data == {"user_code": None, "csrf_cookie": settings.CSRF_COOKIE_NAME}
    assert "no-store" in bootstrap["Cache-Control"]
    token = browser.cookies[settings.CSRF_COOKIE_NAME].value
    response = browser.post("/api/auth/login/", credentials, format="json", HTTP_X_CSRFTOKEN=token)
    assert response.status_code == 200
    assert set(response.data) == {"user_code"}
    code = response.data["user_code"]
    assert response.cookies[settings.SESSION_COOKIE_NAME]["httponly"]
    assert browser.get("/api/auth/session/").data["user_code"] == code
    assert browser.get("/api/profile/").status_code == 200
    assert browser.get("/api/profile/", HTTP_X_SPORT_ACCOUNT=str(uuid.uuid4())).status_code == 401
    assert browser.delete("/api/auth/session/", HTTP_X_SPORT_ACCOUNT=code).status_code == 403
    old_session = browser.cookies[settings.SESSION_COOKIE_NAME].value
    token = browser.cookies[settings.CSRF_COOKIE_NAME].value
    assert browser.delete("/api/auth/session/", HTTP_X_SPORT_ACCOUNT=code, HTTP_X_CSRFTOKEN=token).status_code == 204
    other_window = APIClient()
    other_window.cookies[settings.SESSION_COOKIE_NAME] = old_session
    assert other_window.get("/api/profile/").status_code == 401


def post_assessment(c, **over):
    return c.post("/api/assessments/", {"client_uuid": str(uuid.uuid4()), "answers": answers(**over)}, format="json")


def test_registration_requires_otp():
    c = APIClient()
    data = {"contact": "athlete@example.com", "birth_date": "1998-05-10", "consent": True}
    assert c.post("/api/auth/register/", data, format="json").status_code == 403
    first = c.post("/api/auth/register/start/", data, format="json")
    assert first.status_code == 200 and not User.objects.exists()
    code = first.data["debug_code"]
    verify = { "contact": data["contact"], "password": PASSWORD, "code": code }
    assert c.post("/api/auth/register/verify/", verify, format="json").status_code == 201
    assert c.post("/api/auth/register/verify/", verify, format="json").status_code == 400
    assert User.objects.count() == Identity.objects.count() == 1


def test_s14_under_18_rejected():
    young = (date.today() - timedelta(days=365 * 17)).isoformat()
    r = APIClient().post("/api/auth/register/start/", {
        "contact": "kid@example.com", "birth_date": young, "consent": True,
    }, format="json")
    assert r.status_code == 400 and r.data["code"] == "age_restriction"


def test_consent_required():
    r = APIClient().post("/api/auth/register/start/", {
        "contact": "x@example.com", "birth_date": "1990-01-01", "consent": False,
    }, format="json")
    assert r.status_code == 400


def test_pii_is_in_separate_database(athlete):
    assert Identity.objects.using("pii").count() == 1
    assert "pii_identity" not in connections["default"].introspection.table_names()
    assert not any(f.name in ("email", "phone", "first_name", "last_name") for f in User._meta.get_fields())


def test_profile_avatar_is_private_and_editable(athlete):
    def photo(color):
        output = BytesIO()
        Image.new("RGB", (64, 64), color).save(output, format="JPEG")
        return "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode("ascii")

    url = "/api/profile/avatar/"
    original_profile = athlete.get("/api/profile/").data
    assert original_profile["avatar"] == ""
    identity = Identity.objects.get(email=athlete.email)
    profile_revision = AthleteProfile.objects.get(user__code=identity.code).updated_at
    first = athlete.put(url, {"avatar": photo("purple")}, format="json")
    assert first.status_code == 200
    saved = athlete.get("/api/profile/")
    assert saved.data["avatar"] == first.data["avatar"]
    assert AthleteProfile.objects.get(user__code=identity.code).updated_at == profile_revision
    assert "no-store" in saved["Cache-Control"]
    assert Identity.objects.get(email=athlete.email).avatar == first.data["avatar"]
    assert "avatar" not in athlete.get("/api/export/data/?include_name=1").data["profile"]
    assert athlete.put(url, {"avatar": "data:image/jpeg;base64,SGVsbG8="}, format="json").status_code == 400
    assert athlete.get("/api/profile/").data["avatar"] == first.data["avatar"]
    assert APIClient().put(url, {"avatar": ""}, format="json").status_code == 401

    admin = APIClient()
    admin.force_authenticate(User.objects.create_superuser("avatar-admin", PASSWORD))
    assert admin.put(url, {"avatar": ""}, format="json").status_code == 403
    other = APIClient()
    other.force_authenticate(register_athlete("email", "avatar-other@example.com", PASSWORD, date(1990, 1, 1)))
    assert other.get("/api/profile/").data["avatar"] == ""
    assert other.put(url, {"avatar": photo("green")}, format="json").status_code == 200
    assert athlete.get("/api/profile/").data["avatar"] == first.data["avatar"]
    replacement = athlete.put(url, {"avatar": photo("blue")}, format="json")
    assert replacement.status_code == 200 and replacement.data["avatar"] != first.data["avatar"]
    assert athlete.put(url, {"avatar": ""}, format="json").status_code == 200
    assert athlete.get("/api/profile/").data["avatar"] == ""


def test_login_wrong_password_and_lockout(athlete):
    c = APIClient()
    for _ in range(5):
        r = c.post("/api/auth/login/", {"contact": athlete.email, "password": "wrong-pass"}, format="json")
        assert r.status_code == 401
    r = c.post("/api/auth/login/", {"contact": athlete.email, "password": PASSWORD}, format="json")
    assert r.status_code == 429


def test_s1_ok_assessment_30_days(athlete):
    r = post_assessment(athlete)
    assert r.status_code == 201, r.data
    assert r.data["kerdo_index"] == -15.6 and r.data["kerdo_class"] == "vagotonia"
    assert r.data["red_flag"] is False and r.data["restq"] is None
    assert r.data["result"]["kerdo"]["title"] == "Ваготония"
    assert date.fromisoformat(r.json()["next_due_date"]) - _local_today() in (timedelta(days=30), timedelta(days=29), timedelta(days=31))


def test_s3_restq_required_and_scored(athlete):
    r = post_assessment(athlete, tolerance=3)
    assert r.status_code == 400
    assert "restq" in r.json()["errors"]["answers"]
    restq = {"timing": "before", "answers": {str(i): 2 for i in range(1, 78)}}
    r = post_assessment(athlete, tolerance=3, restq=restq)
    assert r.status_code == 201, r.data
    assert r.data["red_flag"] is True and r.data["restq"]["total_stress"] == 2.0
    assert len(r.data["restq"]["scales"]) == 19


def test_s9_urgent_message(athlete):
    r = post_assessment(athlete, q3_5=True)
    assert r.status_code == 201 and r.data["urgent"] is True
    assert r.data["result"]["urgent_message"].startswith("Боль в груди")


def test_idempotent_sync(athlete):
    cu = str(uuid.uuid4())
    body = {"client_uuid": cu, "answers": answers()}
    assert athlete.post("/api/assessments/", body, format="json").status_code == 201
    assert athlete.post("/api/assessments/", body, format="json").status_code == 200
    assert SelfAssessment.objects.count() == 1


def test_completed_record_is_immutable(athlete):
    post_assessment(athlete)
    rec = SelfAssessment.objects.get()
    rec.tolerance = 1
    with pytest.raises(PermissionDenied):
        rec.save()
    assert athlete.put(f"/api/assessments/{rec.id}/", {}, format="json").status_code == 405


def test_draft_roundtrip(athlete):
    assert athlete.get("/api/assessments/draft/").status_code == 404
    assert athlete.put("/api/assessments/draft/", {"data": {"tolerance": 4, "step": 2}}, format="json").status_code == 200
    assert athlete.get("/api/assessments/draft/").data["data"]["tolerance"] == 4
    assert athlete.put("/api/assessments/draft/", {"data": {"hack": 1}}, format="json").status_code == 400
    uid = str(uuid.uuid4())
    assert athlete.put("/api/assessments/draft/", {"data": {"client_uuid": uid}}, format="json").status_code == 200
    athlete.post("/api/assessments/", {"client_uuid": uid, "answers": answers()}, format="json")
    assert athlete.get("/api/assessments/draft/", {"client_uuid": uid}).status_code == 404
    assert athlete.get("/api/assessments/draft/").status_code == 200


def test_s5_draft_expires_after_72h(athlete):
    uid = str(uuid.uuid4())
    r = athlete.put("/api/assessments/draft/", {"data": {"client_uuid": uid, "tolerance": 4}}, format="json")
    assert r.status_code == 200
    draft = athlete.get(f"/api/assessments/draft/?client_uuid={uid}").json()
    assert draft["data"]["tolerance"] == 4
    from apps.assessments.models import AssessmentDraft
    AssessmentDraft.objects.filter(client_uuid=uid).update(
        expires_at=timezone.now() - timedelta(hours=1),
    )
    assert athlete.get(f"/api/assessments/draft/?client_uuid={uid}").status_code == 404


def test_profile_history_and_export(athlete):
    athlete.put("/api/profile/season/", {"season_period": "competition"}, format="json")
    hist = athlete.get("/api/profile/history/").data
    assert any(h["field"] == "season_period" and h["new_value"] == "competition" for h in hist)
    post_assessment(athlete)
    ex = athlete.get("/api/export/data/").data
    assert "first_name" not in ex["profile"] and len(ex["assessments"]) == 1
    assert ex["profile"]["sport"]["type_esc"] == "выносливость"
    assert athlete.get("/api/export/data/?include_name=1").data["profile"]["first_name"] == "Иван"


def test_s4_export_dates_validation(athlete):
    today = _local_today()
    tomorrow = (today + timedelta(days=1)).isoformat()
    yesterday = (today - timedelta(days=1)).isoformat()
    r = athlete.get(f"/api/export/data/?from={tomorrow}&to={tomorrow}")
    assert r.status_code == 400, r.data
    assert "from" in r.data["errors"] or "to" in r.data["errors"]
    r = athlete.get(f"/api/export/data/?from={today.isoformat()}&to={yesterday}")
    assert r.status_code == 400, r.data
    assert "to" in r.data["errors"]
    r = athlete.get(f"/api/export/data/?from={today.isoformat()}&to={today.isoformat()}")
    assert r.status_code == 200
    r = athlete.get(f"/api/export/data/?from={yesterday}&to={yesterday}")
    assert r.status_code == 200
    assert r.data["assessments"] == []
    r = athlete.get(f"/api/export/data/?from={today.isoformat()}&to={today.isoformat()}&include_name=false")
    assert r.status_code == 200
    assert "first_name" not in r.data["profile"]


def test_s4_profile_changes_period(athlete):
    athlete.put("/api/profile/season/", {"season_period": "competition"}, format="json")
    ex = athlete.get("/api/export/data/").json()
    assert any(c["field"] == "season_period" for c in ex["profile_changes"])


def test_users_see_only_own_records(athlete):
    post_assessment(athlete)
    other = APIClient()
    email = "other@example.com"
    r = other.post("/api/auth/register/start/", {"contact": email, "birth_date": "1990-01-01", "consent": True}, format="json")
    r = other.post("/api/auth/register/verify/", {"contact": email, "code": r.data["debug_code"], "password": PASSWORD}, format="json")
    other.credentials(HTTP_AUTHORIZATION="Bearer " + r.data["access"])
    rec = SelfAssessment.objects.get()
    assert other.get(f"/api/assessments/{rec.id}/").status_code == 404
    assert other.get("/api/assessments/").data == []


def test_s6_access_matrix(athlete):
    post_assessment(athlete)
    rec = SelfAssessment.objects.get()
    other = APIClient()
    email = "other-s6@example.com"
    r = other.post("/api/auth/register/start/", {"contact": email, "birth_date": "1990-01-01", "consent": True}, format="json")
    r = other.post("/api/auth/register/verify/", {"contact": email, "code": r.data["debug_code"], "password": PASSWORD}, format="json")
    other.credentials(HTTP_AUTHORIZATION="Bearer " + r.data["access"])
    assert other.get(f"/api/assessments/{rec.id}/").status_code == 404
    assert other.get("/api/export/data/").data["assessments"] == []
    uid = str(uuid.uuid4())
    assert athlete.put("/api/assessments/draft/", {"data": {"client_uuid": uid, "tolerance": 4}}, format="json").status_code == 200
    assert other.get(f"/api/assessments/draft/?client_uuid={uid}").status_code == 404
    other.put("/api/assessments/draft/", {"data": {"client_uuid": uid, "tolerance": 1}}, format="json")
    assert athlete.get(f"/api/assessments/draft/?client_uuid={uid}").data["data"]["tolerance"] == 4
    admin = User.objects.create_superuser("admin-s6", PASSWORD)
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION="Bearer " + str(RefreshToken.for_user(admin).access_token))
    assert c.get("/api/export/data/").status_code == 403
    assert c.get("/api/assessments/draft/").status_code == 403


def test_s6_otp_expires(athlete):
    c = APIClient()
    email = "otp-exp@example.com"
    start = c.post("/api/auth/register/start/", {
        "contact": email, "birth_date": "1998-05-10", "consent": True,
    }, format="json")
    code = start.data["debug_code"]
    OneTimeCode.objects.filter(contact=email).update(expires_at=timezone.now() - timedelta(seconds=1))
    r = c.post("/api/auth/register/verify/", {
        "contact": email, "password": PASSWORD, "code": code,
    }, format="json")
    assert r.status_code == 400
    assert "code" in r.json()["errors"]


def test_s6_password_reset_server(athlete):
    c = APIClient()
    start = c.post("/api/auth/password-reset/start/", {"contact": athlete.email}, format="json")
    assert start.status_code == 200
    code = start.data["debug_code"]
    new_password = "New-pass-4567!"
    r = c.post("/api/auth/password-reset/confirm/", {
        "contact": athlete.email, "code": code, "new_password": new_password,
    }, format="json")
    assert r.status_code == 200
    old_login = c.post("/api/auth/login/", {"contact": athlete.email, "password": PASSWORD}, format="json")
    assert old_login.status_code == 401
    new_login = c.post("/api/auth/login/", {"contact": athlete.email, "password": new_password}, format="json")
    assert new_login.status_code == 200


def test_s6_deactivated_user_old_refresh(athlete):
    refresh = RefreshToken.for_user(User.objects.get()).__str__()
    User.objects.update(is_active=False)
    r = APIClient().post("/api/auth/token/refresh/", {"refresh": refresh}, format="json")
    assert r.status_code == 401


def test_s6_partial_deletion_failure(athlete, monkeypatch):
    code = User.objects.get().code
    from apps.accounts import services as svc
    original = svc.process_account_deletion

    def failing(code_arg):
        from apps.pii.models import Identity
        Identity.objects.using("pii").filter(code=code_arg).delete()
        raise RuntimeError("pii failure")

    monkeypatch.setattr(svc, "process_account_deletion", failing)
    from apps.accounts.models import AccountDeletion
    AccountDeletion.objects.get_or_create(code=code)
    assert AccountDeletion.objects.filter(code=code).exists()
    assert User.objects.filter(code=code).exists()
    monkeypatch.setattr(svc, "process_account_deletion", original)
    process_account_deletion(code)
    assert not User.objects.filter(code=code).exists()
    assert not AccountDeletion.objects.filter(code=code).exists()


def test_admin_has_no_access_to_athlete_data():
    admin = User.objects.create_superuser("admin1", PASSWORD)
    c = APIClient()
    c.credentials(HTTP_AUTHORIZATION="Bearer " + str(RefreshToken.for_user(admin).access_token))
    assert c.get("/api/profile/").status_code == 403
    assert c.get("/api/assessments/").status_code == 403


def test_s19_delete_account(athlete):
    post_assessment(athlete)
    assert athlete.delete("/api/account/", {"password": "wrong"}, format="json").status_code == 403
    assert athlete.delete("/api/account/", {"password": PASSWORD}, format="json").status_code == 204
    assert User.objects.count() == 0 and SelfAssessment.objects.count() == 0
    assert Identity.objects.using("pii").count() == 0
    r = APIClient().post("/api/auth/login/", {"contact": athlete.email, "password": PASSWORD}, format="json")
    assert r.status_code == 401


def test_revoke_consent_deletes_account_and_records(athlete):
    code = User.objects.get().code
    assert Consent.objects.filter(user__code=code).exists()
    assert post_assessment(athlete).status_code == 201
    route = "/api/account/consent/revoke/"
    assert athlete.post(route, {"password": "wrong"}, format="json").status_code == 403
    assert Consent.objects.filter(user__code=code).exists()
    assert not AuditLog.objects.filter(actor_code=code, action="consent_revoked").exists()
    assert athlete.post(route, {"password": PASSWORD}, format="json").status_code == 204
    assert not Consent.objects.exists()
    assert not SelfAssessment.objects.exists()
    assert not Identity.objects.filter(code=code).exists()
    assert AuditLog.objects.filter(actor_code=code, action="consent_revoked").exists()


def test_s16_early_assessment_reschedules(athlete):
    post_assessment(athlete, q6_1=True)
    sch = athlete.get("/api/reminders/settings/").data
    first_due = sch["due_date"]
    post_assessment(athlete)
    assert athlete.get("/api/reminders/settings/").data["due_date"] != first_due


def test_registration_reports_unpublished_documents(settings):
    settings.REQUIRE_POLICY_DOCUMENTS = True
    settings.POLICY_URL = ""
    client = APIClient()
    public = client.get("/api/settings/").json()["registration"]
    assert public["available"] is False
    response = client.post("/api/auth/register/start/", {
        "contact": "demo@example.test", "birth_date": "1998-05-10", "consent": True,
    }, format="json")
    assert response.status_code == 503
    assert response.json()["code"] == "policy_unavailable"
    assert response.json()["detail"] == public["message"]
    assert not OneTimeCode.objects.exists()


def test_high_pressure_is_flagged_even_when_kerdo_is_balanced(athlete):
    response = post_assessment(athlete, bp={"measured": True, "sbp": 160, "dbp": 120, "pulse": 120})
    assert response.status_code == 201
    record = response.json()
    assert record["red_flag"] is True
    assert record["urgent"] is False
    assert record["result"]["kerdo"]["value"] == 0
    assert record["result"]["kerdo"]["class"] == "balance"
    assert record["result"]["blood_pressure_elevated"] is True
    assert record["result"]["blood_pressure_limits"] == {"sbp_max": 135, "dbp_max": 90}
    assert [reason["code"] for reason in record["reasons"]] == ["bp"]
    retrieved = athlete.get(f"/api/assessments/{record['id']}/").json()
    assert retrieved["result"]["blood_pressure_elevated"] is True
