from django.core import signing

from apps.core.errors import DomainError

FORM_VERSION = 2
PROFILE_SALT = "sport.assessment.profile.v1"


def profile_context(profile, user):
    return signing.dumps({
        "user": str(user.code),
        "revision": profile.updated_at.isoformat(),
        "birth_date": profile.birth_date.isoformat(),
        "sport": profile.sport_snapshot(),
    }, salt=PROFILE_SALT)


def read_profile_context(token, user):
    if not token:
        return None
    try:
        data = signing.loads(token, salt=PROFILE_SALT)
        if data["user"] == str(user.code):
            return data
    except signing.BadSignature:
        pass
    raise DomainError("Не удалось подтвердить исходный профиль анкеты", "profile_context_invalid", 409)


def rules_context(version):
    return signing.dumps({"version": version, "form": FORM_VERSION}, salt="sport.assessment.rules.v1")


def check_rules_context(token, version, form):
    try:
        if token and signing.loads(token, salt="sport.assessment.rules.v1", max_age=90 * 86400) == {
            "version": version, "form": form,
        }:
            return
    except (signing.BadSignature, TypeError):
        pass
    raise DomainError("Не удалось подтвердить версию правил анкеты", "settings_conflict", 409)
