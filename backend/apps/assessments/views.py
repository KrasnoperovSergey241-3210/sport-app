import hashlib
import json
import uuid
from datetime import date, timedelta

from django.db import IntegrityError, transaction
from django.db.models import Q
from django.db.models.functions import TruncDate
from django.utils import timezone
from django.utils.dateparse import parse_date
from rest_framework import status
from rest_framework.pagination import PageNumberPagination
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.audit import audit
from apps.core.errors import DomainError
from apps.core.models import SettingsVersion
from apps.core.utils import jsonable, request_zone
from apps.core.permissions import IsAthlete
from apps.core.settings_service import get_active_settings
from apps.profiles.models import AthleteProfile, ProfileChange
from apps.profiles.serializers import ProfileChangeSerializer
from apps.profiles.services import get_names
from apps.reminders.services import get_schedule, tz_of

from .context import check_rules_context
from .models import AssessmentDraft, SelfAssessment
from .presenters import assessment_dict
from .serializers import AnswersSerializer, CompleteSerializer
from .services import complete_assessment


def _qs(user):
    return SelfAssessment.objects.filter(user=user).select_related("restq", "settings_version")


def _parse_day(value):
    try:
        return parse_date(value) if value else None
    except ValueError:
        raise ValidationError({"date": ["Некорректная дата"]})


def _filter_period(qs, request):
    d_from, d_to = (_parse_day(request.query_params.get(key)) for key in ("from", "to"))
    if d_from or d_to:
        zone = request_zone(request)
        qs = qs.alias(legacy_date=TruncDate("filled_at", tzinfo=zone))
    for day, comparison in ((d_from, "gte"), (d_to, "lte")):
        if day:
            qs = qs.filter(Q(**{f"local_date__{comparison}": day}) |
                           Q(local_date__isnull=True, **{f"legacy_date__{comparison}": day}))
    return qs


def _repeat_response(existing, request_hash, payload):
    if existing.request_hash:
        matches = existing.request_hash == request_hash
    else:
        serializer = CompleteSerializer(data=payload, context={"cfg": existing.settings_version.data})
        matches = serializer.is_valid()
        if matches:
            submitted = jsonable(serializer.validated_data["answers"])
            stored = dict(existing.answers)
            if existing.restq_filled:
                stored["restq"] = {"timing": existing.restq.timing, "answers": existing.restq.answers}
            matches = stored == submitted and serializer.validated_data.get("filled_at", existing.filled_at) == existing.filled_at
    if not matches:
        raise DomainError("Под этим идентификатором уже сохранены другие ответы", "assessment_conflict", 409)
    return Response(assessment_dict(existing, full=True))


class AssessmentPagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = "page_size"
    max_page_size = 100


class AssessmentListCreateView(APIView):
    permission_classes = [IsAthlete]

    def get(self, request):
        """История: GET /api/assessments/?from=2026-01-01&to=2026-11-21 (новые — первыми)."""
        records = _filter_period(_qs(request.user), request).order_by("-filled_at", "-id")
        pagination = AssessmentPagination() if "page" in request.query_params else None
        rows = pagination.paginate_queryset(records, request) if pagination else records
        items = [assessment_dict(row) for row in rows]
        audit(request, "read_list", "assessment", request.user.code, count=len(items))
        return pagination.get_paginated_response(items) if pagination else Response(items)

    def post(self, request):
        """Завершить самооценку. Повторная отправка того же client_uuid безопасна (вернёт ту же запись)."""
        payload = request.data
        if not isinstance(payload, dict):
            raise ValidationError({"data": ["Ожидается объект"]})
        try:
            cu = uuid.UUID(str(payload.get("client_uuid")))
        except ValueError:
            raise ValidationError({"client_uuid": ["Некорректный идентификатор"]})
        canonical = {**payload, "client_uuid": str(cu)}
        request_hash = hashlib.sha256(json.dumps(canonical, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        existing = _qs(request.user).filter(client_uuid=cu).first()
        if existing:
            return _repeat_response(existing, request_hash, payload)
        cfg = get_active_settings()
        version = payload.get("settings_version")
        if version is not None:
            if type(version) is not int:
                raise ValidationError({"settings_version": ["Ожидается номер версии"]})
            token = payload.get("rules_context")
            if version != cfg.version or token:
                check_rules_context(token, version, payload.get("form_version", 1))
            cfg = SettingsVersion.objects.filter(version=version).first()
            if cfg is None:
                raise DomainError("Версия правил недоступна. Исходные ответы остались на устройстве.", "settings_conflict", 409)
        s = CompleteSerializer(data=payload, context={"cfg": cfg.data})
        s.is_valid(raise_exception=True)
        try:
            rec = complete_assessment(request.user, s.validated_data, cfg, request_hash)
        except IntegrityError:
            existing = _qs(request.user).filter(client_uuid=cu).first()
            if existing is None:
                raise
            return _repeat_response(existing, request_hash, payload)
        rec = _qs(request.user).get(pk=rec.pk)
        audit(request, "create", "assessment", rec.id, red_flag=rec.red_flag, urgent=rec.urgent)
        return Response(assessment_dict(rec, full=True), status=status.HTTP_201_CREATED)


class AssessmentDetailView(APIView):
    """Просмотр записи только для чтения (включая результаты RESTQ-Sport). PUT/PATCH/DELETE не существуют."""

    permission_classes = [IsAthlete]

    def get(self, request, pk):
        rec = _qs(request.user).filter(pk=pk).first()
        if not rec:
            raise NotFound("Запись не найдена")
        audit(request, "read", "assessment", rec.id)
        return Response(assessment_dict(rec, full=True))


class DraftView(APIView):
    """Черновик (72 часа): GET — продолжить, PUT {"data": {...}} — сохранить, DELETE — сбросить."""

    permission_classes = [IsAthlete]
    MAX_BYTES = 200_000
    EXTRA_KEYS = {"step", "client_uuid", "started_at", "context"}

    def _uuid(self, value):
        try:
            return uuid.UUID(str(value)) if value else None
        except ValueError:
            raise ValidationError({"client_uuid": ["Некорректный идентификатор"]})

    def _response(self, draft):
        return Response({"data": draft.data, "updated_at": draft.updated_at.isoformat(), "expires_at": draft.expires_at})

    def get(self, request):
        drafts = AssessmentDraft.objects.filter(user=request.user, expires_at__gt=timezone.now())
        if identifier := self._uuid(request.query_params.get("client_uuid")):
            drafts = drafts.filter(client_uuid=identifier)
        draft = drafts.order_by("-updated_at", "-pk").first()
        if not draft:
            raise NotFound("Черновика нет")
        return self._response(draft)

    @transaction.atomic
    def put(self, request):
        data = request.data.get("data")
        if not isinstance(data, dict):
            raise ValidationError({"data": ["Ожидается объект"]})
        if len(json.dumps(data)) > self.MAX_BYTES:
            raise ValidationError({"data": ["Слишком большой черновик"]})
        allowed = set(AnswersSerializer().fields) | self.EXTRA_KEYS
        unknown = sorted(set(data) - allowed)
        if unknown:
            raise ValidationError({"data": [f"Неизвестные поля: {', '.join(unknown)}"]})
        identifier = self._uuid(data.get("client_uuid"))
        # Та же блокировка, что при завершении анкеты.
        AthleteProfile.objects.select_for_update().get(user=request.user)
        if identifier and SelfAssessment.objects.filter(user=request.user, client_uuid=identifier).exists():
            raise DomainError("Эта анкета уже завершена", "draft_completed", 409)
        drafts = AssessmentDraft.objects.filter(user=request.user, client_uuid=identifier)
        draft = drafts.first()
        if draft and draft.expires_at <= timezone.now():
            draft.delete()
            draft = None
        if draft and draft.data == data:
            return self._response(draft)
        if identifier and draft and request.data.get("revision") != draft.updated_at.isoformat():
            raise DomainError("Черновик изменён на другом устройстве", "draft_conflict", 409)
        if identifier and not draft and request.data.get("revision"):
            raise DomainError("Черновик был удалён или истёк", "draft_missing", 409)
        ttl = get_active_settings().data["drafts"]["ttl_hours"]
        draft, _ = drafts.update_or_create(defaults={
            "user": request.user, "client_uuid": identifier, "data": data,
            "expires_at": timezone.now() + timedelta(hours=ttl),
        })
        return self._response(draft)

    @transaction.atomic
    def delete(self, request):
        identifier = self._uuid(request.query_params.get("client_uuid"))
        AthleteProfile.objects.select_for_update().get(user=request.user)
        drafts = AssessmentDraft.objects.filter(user=request.user, client_uuid=identifier)
        revision = request.query_params.get("revision")
        if revision and (draft := drafts.first()) and draft.updated_at.isoformat() != revision:
            raise DomainError("Черновик изменён на другом устройстве", "draft_conflict", 409)
        drafts.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class HomeView(APIView):
    """Данные главного экрана (ТЗ п. 5.3)."""

    permission_classes = [IsAthlete]

    def get(self, request):
        user = request.user
        profile = AthleteProfile.objects.get(user=user)
        names = get_names(user)
        zone = tz_of(get_schedule(user).timezone)
        today = timezone.now().astimezone(zone).date()
        last = _qs(user).first()
        since = today - timedelta(days=183)
        series = _qs(user).annotate(legacy_date=TruncDate("filled_at", tzinfo=zone)).filter(
            Q(local_date__gte=since) | Q(local_date__isnull=True, legacy_date__gte=since)
        ).order_by("filled_at")
        data = {
            "first_name": names["first_name"],
            "season_period": profile.season_period,
            "profile_complete": profile.is_complete,
            "last_assessment": None,
            "next_assessment": None,
            "tolerance_6m": [
                {"date": r.filled_at, "local_date": r.local_date or r.legacy_date, "tolerance": r.tolerance}
                for r in series
            ],
        }
        if last:
            data["last_assessment"] = {
                "id": str(last.id),
                "filled_at": last.filled_at,
                "local_date": last.local_date,
                "filled_timezone": last.filled_timezone,
                "red_flag": last.red_flag,
                "urgent": last.urgent,
                "reasons": [r["text"] for r in last.reasons],
            }
            left = (last.next_due_date - today).days
            data["next_assessment"] = {"date": last.next_due_date, "days_left": left, "overdue": left < 0}
        return Response(data)


class ExportDataView(APIView):
    """Данные для выгрузки в Excel (файл формирует клиент, ТЗ п. 5.7).

    GET /api/export/data/?from=&to=&include_name=1 — ФИО отдаются только при include_name=1.
    """

    permission_classes = [IsAthlete]

    def get(self, request):
        user = request.user
        include_name = request.query_params.get("include_name") in ("1", "true", "True")
        p = AthleteProfile.objects.select_related("sport").get(user=user)
        local_today = timezone.now().astimezone(request_zone(request)).date()
        age = p.age(local_today)
        profile = {
            "user_code": str(user.code),
            "sex": p.sex,
            "birth_date": p.birth_date,
            "sport": p.sport_snapshot(),
            "start_age_any": p.start_age_any,
            "start_age_sport": p.start_age_sport,
            "total_experience": None if p.start_age_any is None else age - p.start_age_any,
            "sport_experience": None if p.start_age_sport is None else age - p.start_age_sport,
            "trainings_per_week": p.trainings_per_week,
            "hours_per_week": None if p.hours_per_week is None else float(p.hours_per_week),
        }
        if include_name:
            profile.update(get_names(user))
        items = [assessment_dict(r, full=True) for r in _filter_period(_qs(user), request)]
        changes_qs = ProfileChange.objects.filter(user=user).alias(
            day=TruncDate("changed_at", tzinfo=request_zone(request))
        )
        for field, lookup in (("from", "gte"), ("to", "lte")):
            if day := _parse_day(request.query_params.get(field)):
                changes_qs = changes_qs.filter(**{f"day__{lookup}": day})
        changes = ProfileChangeSerializer(changes_qs, many=True).data
        audit(request, "export", "assessment", user.code, include_name=include_name, count=len(items))
        return Response(
            {
                "exported_at": timezone.now(),
                "profile": profile,
                "profile_changes": changes,
                "assessments": items,
            }
        )
