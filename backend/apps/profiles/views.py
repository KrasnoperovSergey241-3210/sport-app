from django.utils import timezone
from rest_framework.generics import ListAPIView
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.assessments.context import profile_context
from apps.core.audit import audit
from apps.core.errors import DomainError
from apps.core.permissions import IsAthlete
from apps.core.utils import request_zone
from apps.pii.models import Identity

from .models import AthleteProfile, ProfileChange, Sport
from .serializers import AvatarSerializer, NAME_FIELDS, ProfileChangeSerializer, ProfileSerializer, SeasonSerializer, SportSerializer
from .services import apply_profile_update, get_names, set_names


class SportListView(ListAPIView):
    """Справочник с поиском по названию: GET /api/sports/?q=бег"""

    permission_classes = [IsAthlete]
    serializer_class = SportSerializer
    pagination_class = None

    def get_queryset(self):
        qs = Sport.objects.filter(is_active=True)
        q = self.request.query_params.get("q", "").strip()
        return qs.filter(name__icontains=q) if q else qs


class ProfileView(APIView):
    permission_classes = [IsAthlete]

    def _profile(self, user):
        return AthleteProfile.objects.select_related("sport").get(user=user)

    def _response(self, request, p, names):
        data = ProfileSerializer(p, context={"names": names, "local_today": timezone.now().astimezone(request_zone(request)).date()}).data
        data["assessment_context"] = profile_context(p, request.user)
        data["avatar"] = Identity.objects.filter(code=request.user.code).values_list("avatar", flat=True).first() or ""
        return Response(data, headers={"Cache-Control": "private, no-store"})

    def get(self, request):
        p = self._profile(request.user)
        audit(request, "read", "profile", request.user.code)
        return self._response(request, p, get_names(request.user))

    def put(self, request):
        return self._save(request, partial=False)

    def patch(self, request):
        return self._save(request, partial=True)

    def _save(self, request, partial):
        p = self._profile(request.user)
        s = ProfileSerializer(p, data=request.data, partial=partial, context={
            "local_today": timezone.now().astimezone(request_zone(request)).date(),
        })
        s.is_valid(raise_exception=True)
        data = dict(s.validated_data)
        names = {k: data.pop(k) for k in NAME_FIELDS if k in data}
        set_names(request.user, names)
        p = apply_profile_update(request.user, data)
        audit(request, "update", "profile", request.user.code, fields=sorted(list(data) + list(names)))
        return self._response(request, p, get_names(request.user))


class ProfileAvatarView(APIView):
    permission_classes = [IsAthlete]

    def put(self, request):
        serializer = AvatarSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        avatar = serializer.validated_data["avatar"]
        if not Identity.objects.filter(code=request.user.code).update(avatar=avatar):
            raise DomainError("Профиль не найден", "profile_missing", 404)
        audit(request, "update", "profile", request.user.code, fields=["avatar"])
        return Response({"avatar": avatar}, headers={"Cache-Control": "private, no-store"})


class SeasonView(APIView):
    """Смена периода сезона в одно касание (с записью в историю)."""

    permission_classes = [IsAthlete]

    def put(self, request):
        s = SeasonSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        p = apply_profile_update(request.user, {"season_period": s.validated_data["season_period"]})
        audit(request, "update", "profile", request.user.code, fields=["season_period"])
        return Response({"season_period": p.season_period})

    patch = put


class ProfileHistoryView(ListAPIView):
    permission_classes = [IsAthlete]
    serializer_class = ProfileChangeSerializer
    pagination_class = None

    def get_queryset(self):
        return ProfileChange.objects.filter(user=self.request.user)
