import logging
from datetime import timedelta

from celery import shared_task
from django.db import transaction
from django.utils import timezone

from apps.core.settings_service import get_active_settings

from .models import ReminderSchedule
from .push import send_push, send_web_push
from .services import notify_moment

log = logging.getLogger(__name__)


@shared_task
def send_due_reminders():
    cfg = get_active_settings().data
    default_offsets = cfg["reminders"]["offsets_days"]
    texts = cfg["texts"]
    sent = 0
    with transaction.atomic():
        due = (
            ReminderSchedule.objects.select_for_update(skip_locked=True)
            .select_related("user")
            .filter(next_notify_at__lte=timezone.now(), user__is_active=True)
            .order_by("next_notify_at")[:100]
        )
        for sch in due:
            offsets = sch.offsets_days or default_offsets
            accepted = False
            retry = False
            devices = list(sch.user.devices.all())
            for device in devices:
                if not device.subscription:
                    continue
                outcome = send_web_push(device.subscription)
                if outcome == "expired":
                    device.delete()
                accepted |= outcome == "accepted"
                retry |= outcome == "retry"
            legacy = [device.token for device in devices if not device.subscription]
            if legacy:
                outcome = send_push(legacy, texts["push_title"], texts["push_body"])
                accepted |= outcome == "accepted"
                retry |= outcome == "retry"
            if retry and not accepted:
                now = timezone.now()
                stage_time = notify_moment(sch, offsets, sch.stage) or now
                window_end = stage_time + timedelta(days=1)
                if now + timedelta(minutes=15) < window_end:
                    sch.next_notify_at = now + timedelta(minutes=15)
                    sch.save(update_fields=["next_notify_at"])
                    log.warning("Push provider unavailable, reminder will be retried")
                    continue
            if not accepted:
                log.info("Reminder skipped, no device accepted delivery")
            sch.stage += 1
            sch.next_notify_at = notify_moment(sch, offsets, sch.stage)
            sch.save(update_fields=["stage", "next_notify_at"])
            sent += int(accepted)
    return sent


@shared_task
def purge_expired():
    from apps.assessments.models import AssessmentDraft
    from apps.pii.models import OneTimeCode

    now = timezone.now()
    AssessmentDraft.objects.filter(expires_at__lte=now).delete()
    OneTimeCode.objects.filter(expires_at__lte=now - timedelta(days=1)).delete()


@shared_task
def retry_account_deletions():
    from apps.accounts.models import AccountDeletion
    from apps.accounts.services import process_account_deletion

    for code in AccountDeletion.objects.order_by("created_at").values_list("code", flat=True)[:100]:
        process_account_deletion(code)
