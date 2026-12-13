from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from django.conf import settings

from apps.accounts.services import registration_blocker
from apps.assessments.context import FORM_VERSION, rules_context

from .settings_service import get_active_settings


class PublicSettingsView(APIView):
    """Действующие пороги, сроки и тексты. Клиент кэширует их для офлайн-режима."""

    permission_classes = [AllowAny]
    authentication_classes = []
    throttle_scope = "auth"

    def get(self, request):
        s = get_active_settings()
        blocker = registration_blocker()
        return Response({
            "version": s.version,
            "form_version": FORM_VERSION,
            "rules_context": rules_context(s.version),
            "policy_version": settings.POLICY_VERSION,
            "data": s.data,
            "registration": {"available": blocker is None, "message": blocker[1] if blocker else None},
            "privacy": {
                "policy_url": settings.POLICY_URL, "consent_url": settings.CONSENT_URL,
                "operator": settings.PRIVACY_OPERATOR, "contact": settings.PRIVACY_CONTACT,
            },
        })


def health(request):
    from django.http import JsonResponse

    return JsonResponse({"status": "ok"})


def readiness(request):
    from django.core.cache import cache
    from django.db import DatabaseError, connections
    from django.http import JsonResponse
    from redis.exceptions import RedisError

    try:
        for name in ("default", "pii"):
            with connections[name].cursor() as cursor:
                cursor.execute("SELECT 1")
        cache.get("sport:ready")
    except (DatabaseError, RedisError, OSError):
        return JsonResponse({"status": "unavailable"}, status=503)
    return JsonResponse({"status": "ready"})
