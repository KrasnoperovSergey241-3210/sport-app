from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.utils import timezone

from apps.core.errors import DomainError
from apps.core.utils import age_on, jsonable
from apps.profiles.models import AthleteProfile
from apps.profiles.services import apply_profile_update
from apps.reminders.services import get_schedule, schedule_next, tz_of

from .context import read_profile_context
from .models import AssessmentDraft, RestqResult, SelfAssessment
from .scoring import evaluate, kerdo_class, kerdo_index, next_due_days, restq_score


@transaction.atomic
def complete_assessment(user, data: dict, settings_obj, request_hash):
    """Сохранить завершённую самооценку. Все расчёты выполняются на сервере по исходным ответам."""
    cfg = settings_obj.data
    answers = jsonable(data["answers"])
    profile = AthleteProfile.objects.select_for_update(of=("self",)).select_related("sport").get(user=user)
    original = read_profile_context(data.get("profile_context"), user)
    matching_draft = AssessmentDraft.objects.filter(user=user, client_uuid=data["client_uuid"])
    if data["form_version"] >= 2:
        synced = matching_draft.filter(expires_at__gt=timezone.now()).first()
        if synced and data.get("draft_revision") != synced.updated_at.isoformat():
            raise DomainError("Черновик изменён на другом устройстве. Проверьте сохранённые ответы.", "draft_conflict", 409)
    if not profile.is_complete:
        raise DomainError("Сначала заполните профиль", "profile_incomplete", 409)

    filled_at = data.get("filled_at") or timezone.now()
    zone = data.get("timezone") or get_schedule(user).timezone
    local_date = filled_at.astimezone(tz_of(zone)).date()
    is_latest = not SelfAssessment.objects.filter(user=user, filled_at__gt=filled_at).exists()

    profile_matches = (original["revision"] == profile.updated_at.isoformat() if original
                       else not data.get("filled_at") or profile.updated_at <= filled_at)
    if is_latest and profile_matches:
        profile = apply_profile_update(
            user,
            {
                "season_period": answers["season_period"],
                "trainings_per_week": answers["trainings_per_week"],
                "hours_per_week": Decimal(str(answers["hours_per_week"])),
            },
            changed_at=filled_at,
        )

    ev = evaluate(answers, cfg)
    due = local_date + timedelta(days=next_due_days(ev.red_flag, ev.urgent, cfg))

    bp, hrv, th = answers["bp"], answers["hrv"], cfg["thresholds"]
    kerdo = klass = None
    if bp["measured"]:
        kerdo = kerdo_index(bp["dbp"], bp["pulse"])
        klass = kerdo_class(kerdo, th["kerdo_low"], th["kerdo_high"])

    restq = answers.get("restq")
    stored = {k: v for k, v in answers.items() if k != "restq"}

    rec = SelfAssessment.objects.create(
        user=user,
        client_uuid=data["client_uuid"],
        filled_at=filled_at,
        local_date=local_date,
        filled_timezone=zone,
        form_version=data["form_version"],
        request_hash=request_hash,
        age=age_on(date.fromisoformat(original["birth_date"]) if original else profile.birth_date, local_date),
        sport=original["sport"] if original else profile.sport_snapshot(),
        trainings_per_week=answers["trainings_per_week"],
        hours_per_week=Decimal(str(answers["hours_per_week"])),
        season_period=answers["season_period"],
        tolerance=answers["tolerance"],
        restq_filled=bool(restq),
        bp_measured=bp["measured"],
        sbp=bp.get("sbp"),
        dbp=bp.get("dbp"),
        pulse=bp.get("pulse"),
        kerdo_index=kerdo,
        kerdo_class=klass or "",
        hrv_has_device=hrv["has_device"],
        hrv_value=hrv.get("value"),
        hrv_metric=hrv.get("metric", ""),
        hrv_device=hrv.get("device", ""),
        hrv_date=hrv.get("date"),
        hrv_conditions=hrv.get("conditions", ""),
        answers=stored,
        red_flag=ev.red_flag,
        urgent=ev.urgent,
        reasons=ev.reasons,
        next_due_date=due,
        settings_version=settings_obj,
    )
    if restq:
        res = restq_score(restq["answers"])
        RestqResult.objects.create(
            assessment=rec,
            timing=restq["timing"],
            answers=restq["answers"],
            scales=res["scales"],
            blocks=res["blocks"],
            total_stress=res["total_stress"],
            total_recovery=res["total_recovery"],
            balance=res["balance"],
        )

    matching_draft.delete()
    if is_latest:
        schedule_next(user, due, cfg)
    return rec
