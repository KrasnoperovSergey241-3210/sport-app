import base64
import binascii
from urllib.parse import urlsplit

from django.conf import settings
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from rest_framework import serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.core.permissions import IsAthlete
from apps.core.settings_service import get_active_settings

from .models import DeviceToken
from .services import get_schedule, reschedule_current


class ReminderSettingsSerializer(serializers.Serializer):
    notify_time = serializers.TimeField(format="%H:%M", input_formats=["%H:%M", "%H:%M:%S"])
    timezone = serializers.CharField(max_length=64)

    def validate_timezone(self, v):
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            raise serializers.ValidationError("Неизвестный часовой пояс (пример: Europe/Moscow)")
        return v


class ReminderSettingsView(APIView):
    """Время напоминаний (экран «Настройки»). По умолчанию 09:00 местного времени."""

    permission_classes = [IsAthlete]

    def _out(self, sch):
        return {
            "notify_time": sch.notify_time.strftime("%H:%M"),
            "timezone": sch.timezone,
            "due_date": sch.due_date,
            "web_push_key": settings.WEB_PUSH_PUBLIC_KEY,
        }

    def get(self, request):
        return Response(self._out(get_schedule(request.user)))

    def put(self, request):
        s = ReminderSettingsSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        sch = get_schedule(request.user)
        sch.notify_time = s.validated_data["notify_time"]
        sch.timezone = s.validated_data["timezone"]
        reschedule_current(sch, get_active_settings().data)
        return Response(self._out(sch))


class DeviceSerializer(serializers.Serializer):
    token = serializers.CharField(max_length=800, required=False)
    subscription = serializers.DictField(required=False)
    platform = serializers.ChoiceField(choices=DeviceToken.Platform.choices)


    def validate(self, data):
        if "subscription" not in data:
            if data["platform"] == "web" or not data.get("token"):
                raise serializers.ValidationError("Требуется подписка браузера")
            return data
        sub = data["subscription"]
        endpoint = sub.get("endpoint")
        try:
            if not isinstance(endpoint, str) or not endpoint.isascii() or len(endpoint) > 800:
                raise ValueError
            url = urlsplit(endpoint)
            host = url.hostname or ""
            allowed = any(host == item or (item.startswith(".") and host.endswith(item)) for item in settings.WEB_PUSH_HOSTS)
            if (url.scheme != "https" or not allowed or url.username or url.password or url.port not in (443, None)
                    or url.netloc not in (host, f"{host}:443") or not url.path.startswith("/")
                    or url.fragment or "\\" in endpoint or any(ord(char) <= 32 for char in endpoint)):
                raise ValueError
            keys = sub["keys"]
            clean = {}
            for name, length in (("p256dh", 65), ("auth", 16)):
                key = keys[name]
                if not isinstance(key, str) or len(key) > 92:
                    raise ValueError
                decoded = base64.b64decode(key + "=" * (-len(key) % 4), altchars=b"-_", validate=True)
                if len(decoded) != length or (name == "p256dh" and decoded[0] != 4):
                    raise ValueError
                clean[name] = key
            if data["platform"] != "web":
                raise ValueError
        except (ValueError, KeyError, TypeError, binascii.Error):
            raise serializers.ValidationError("Некорректная или неподдерживаемая подписка браузера")
        return {"platform": "web", "token": endpoint, "subscription": {"endpoint": endpoint, "keys": clean}}


class DeviceView(APIView):
    """Регистрация push-токена устройства. DELETE {token} — при выходе из аккаунта."""

    permission_classes = [IsAthlete]

    def post(self, request):
        s = DeviceSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        DeviceToken.objects.update_or_create(
            token=s.validated_data["token"],
            defaults={"user": request.user, "platform": s.validated_data["platform"],
                      "subscription": s.validated_data.get("subscription")},
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def delete(self, request):
        DeviceToken.objects.filter(user=request.user, token=request.data.get("token", "")).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
