from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import NotAuthenticated


class BrowserSessionAuthentication(SessionAuthentication):
    def authenticate(self, request):
        user = request._request.user
        if not user.is_authenticated or not user.is_active or user.role != user.Role.ATHLETE:
            return None
        expected = request.headers.get("X-Sport-Account")
        if expected and expected != str(user.code):
            raise NotAuthenticated("В этом браузере уже открыт другой аккаунт.", code="session_changed")
        return super().authenticate(request)
