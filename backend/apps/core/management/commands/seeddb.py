import secrets
import uuid
from datetime import datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connections, transaction
from django.utils import timezone

from apps.accounts.models import User
from apps.assessments.models import AssessmentDraft, SelfAssessment
from apps.assessments.services import complete_assessment
from apps.assessments.scoring import RESTQ_ITEMS, YESNO_FLAG_QUESTIONS, answer_key
from apps.core.settings_service import get_active_settings
from apps.pii.models import Identity
from apps.profiles.models import AthleteProfile, ProfileChange
from apps.profiles.services import apply_profile_update
from apps.reminders.models import ReminderSchedule


NAMESPACE = uuid.UUID("0c5d2f70-0e91-4f90-8c68-4f4fdc1e0a01")
PASSWORD_LENGTH = 24
ZONE = ZoneInfo("Europe/Moscow")


def stable_uuid(name):
    return uuid.uuid5(NAMESPACE, name)


def make_answers(
    *,
    tolerance=5,
    season="preparation",
    trainings=6,
    hours="12.0",
    restq=False,
    bp_measured=True,
    hrv=None,
):
    answers = {
        "season_period": season,
        "trainings_per_week": trainings,
        "hours_per_week": float(Decimal(hours)),
        "tolerance": tolerance,
        "q4_4": "none",
        "bp": (
            {"measured": True, "sbp": 118, "dbp": 74, "pulse": 64}
            if bp_measured
            else {"measured": False}
        ),
        "hrv": hrv or {"has_device": False},
    }
    for question in YESNO_FLAG_QUESTIONS:
        answers[answer_key(question)] = False
    if restq:
        answers["restq"] = {
            "timing": "before",
            "answers": {str(number): 3 for number in range(1, RESTQ_ITEMS + 1)},
        }
    return answers


def local_moment(day, hour=9):
    return datetime.combine(day, time(hour, 0), tzinfo=ZONE)


class Command(BaseCommand):
    help = "Создать синтетические данные на изолированном тестовом стенде"

    def handle(self, *args, **options):
        self._check_environment()
        password = secrets.token_urlsafe(PASSWORD_LENGTH)
        cfg = get_active_settings()

        with transaction.atomic(using="default"):
            empty_user = self._get_user("empty")
            history_user = self._get_user("history")
            overdue_user = self._get_user("overdue")

            self._ensure_identity(empty_user, "seed-empty@example.test")
            self._ensure_identity(history_user, "seed-history@example.test")
            self._ensure_identity(overdue_user, "seed-overdue@example.test")

            self._ensure_profile(empty_user, complete=False)
            history_profile = self._ensure_profile(history_user, complete=True)
            overdue_profile = self._ensure_profile(overdue_user, complete=True)

            self._seed_history(history_user, history_profile, cfg)
            self._seed_overdue(overdue_user, overdue_profile, cfg)

            for user in (empty_user, history_user, overdue_user):
                user.set_password(password)
                user.save(update_fields=["password"])

        self.stdout.write(self.style.SUCCESS("Тестовые данные подготовлены."))
        self.stdout.write(f"Пароль для всех трёх тестовых аккаунтов (действует до следующего make seeddb): {password}")
        self.stdout.write("Данные для входа по электронной почте:")
        self.stdout.write("  seed-empty@example.test — пустой профиль")
        self.stdout.write("  seed-history@example.test — 14 записей, 4 RESTQ")
        self.stdout.write("  seed-overdue@example.test — просроченная запись и свежий черновик")
        self.stdout.write("Ожидаемые количества:")
        self.stdout.write("  accounts.User: 3 синтетических пользователя")
        self.stdout.write("  pii.Identity: 3 синтетические записи")
        self.stdout.write("  история: 14 SelfAssessment, 4 RestqResult")
        self.stdout.write("  дополнительный профиль: 1 SelfAssessment, 1 AssessmentDraft")

    def _check_environment(self):
        allowed = (
            settings.DEBUG
            and getattr(settings, "SEEDDB_ENABLED", False)
            and getattr(settings, "SEEDDB_ENVIRONMENT", "") == "test"
            and settings.DATABASES["default"]["HOST"] == "db"
            and settings.DATABASES["default"]["NAME"] == "sport_main"
            and settings.DATABASES["pii"]["NAME"] == "sport_pii"
            and connections["default"].vendor == "postgresql"
            and connections["pii"].vendor == "postgresql"
        )
        if not allowed:
            raise CommandError(
                "seeddb разрешён только в тестовом Compose-окружении с SEEDDB_ENABLED=True."
            )

    def _get_user(self, role):
        code = stable_uuid(f"user:{role}")
        username = f"seed-{role}"
        user, created = User.objects.get_or_create(
            code=code,
            defaults={"username": username, "role": User.Role.ATHLETE, "is_active": True},
        )
        if user.username != username:
            raise CommandError(f"Конфликт синтетического пользователя {username}.")
        if not user.is_active or user.role != User.Role.ATHLETE:
            raise CommandError(f"Синтетическая учётная запись {username} имеет неожиданный статус.")
        return user

    def _ensure_identity(self, user, email):
        Identity.objects.using("pii").update_or_create(
            code=user.code,
            defaults={
                "last_name": "Тестовый",
                "first_name": user.username,
                "middle_name": "",
                "email": email,
                "phone": None,
            },
        )

    def _ensure_profile(self, user, *, complete):
        defaults = {
            "sex": AthleteProfile.Sex.MALE if complete else "",
            "birth_date": timezone.localdate() - timedelta(days=28 * 365),
            "sport_custom": "Бег" if complete else "",
            "start_age_any": 8 if complete else None,
            "start_age_sport": 10 if complete else None,
            "trainings_per_week": 6 if complete else None,
            "hours_per_week": Decimal("12.0") if complete else None,
            "season_period": AthleteProfile.Season.PREPARATION if complete else "",
        }
        profile, _ = AthleteProfile.objects.get_or_create(user=user, defaults=defaults)
        if complete and not profile.is_complete:
            for field, value in defaults.items():
                setattr(profile, field, value)
            profile.save()
        return profile

    def _seed_history(self, user, profile, cfg):
        today = timezone.localdate()
        days = [0, 0, 1, 29, 31, 89, 91, 179, 181, 364, 366, 395, 250, 150]
        moments = [
            local_moment(today - timedelta(days=offset), 8 if index == 0 else 12 if index == 1 else 9)
            for index, offset in enumerate(days)
        ]
        moments.sort()

        restq_indexes = {1, 5, 8, 12}
        hrv_indexes = {2, 7, 11}
        skipped_bp_index = 4

        for index, moment in enumerate(moments):
            restq = index in restq_indexes
            hrv = (
                {
                    "has_device": True,
                    "value": [42.5, 48.0, 51.2][sorted(hrv_indexes).index(index)],
                    "metric": "rmssd",
                    "device": "Тестовый датчик",
                    "date": moment.date().isoformat(),
                    "conditions": "morning",
                }
                if index in hrv_indexes
                else {"has_device": False}
            )
            client_uuid = stable_uuid(f"assessment:history:{index}")
            if SelfAssessment.objects.filter(user=user, client_uuid=client_uuid).exists():
                continue
            complete_assessment(
                user,
                {
                    "client_uuid": client_uuid,
                    "filled_at": moment,
                    "timezone": "Europe/Moscow",
                    "form_version": 1,
                    "answers": make_answers(
                        tolerance=3 if restq else 5,
                        season="preparation" if index < 7 else "competition",
                        trainings=6 if index < 7 else 5,
                        hours="12.0" if index < 7 else "10.5",
                        restq=restq,
                        bp_measured=index != skipped_bp_index,
                        hrv=hrv,
                    ),
                },
                cfg,
                request_hash=f"seed-history-{index}",
            )

        apply_profile_update(
            user,
            {
                "season_period": AthleteProfile.Season.COMPETITION,
                "hours_per_week": Decimal("10.5"),
                "trainings_per_week": 5,
            },
        )

    def _seed_overdue(self, user, profile, cfg):
        today = timezone.localdate()
        client_uuid = stable_uuid("assessment:overdue:old")
        if not SelfAssessment.objects.filter(user=user, client_uuid=client_uuid).exists():
            complete_assessment(
                user,
                {
                    "client_uuid": client_uuid,
                    "filled_at": local_moment(today - timedelta(days=45), 9),
                    "timezone": "Europe/Moscow",
                    "form_version": 1,
                    "answers": make_answers(),
                },
                cfg,
                request_hash="seed-overdue-old",
            )

        draft_uuid = stable_uuid("draft:overdue:fresh")
        AssessmentDraft.objects.update_or_create(
            user=user,
            client_uuid=draft_uuid,
            defaults={
                "data": {
                    "client_uuid": str(draft_uuid),
                    "step": 2,
                    "answers": {"tolerance": 4},
                    "seeded": True,
                },
                "expires_at": timezone.now() + timedelta(hours=72),
            },
        )
        ReminderSchedule.objects.get_or_create(
            user=user,
            defaults={"timezone": "Europe/Moscow"},
        )
