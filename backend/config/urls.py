from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

from apps.core.views import health, readiness

admin.site.site_header = "Самоконтроль спортсменов — администрирование"
admin.site.site_title = "Администрирование"

urlpatterns = [
    path("healthz", health),
    path("readyz", readiness),
    path("admin/", admin.site.urls),
    path("api/", include("apps.accounts.urls")),
    path("api/", include("apps.core.urls")),
    path("api/", include("apps.profiles.urls")),
    path("api/", include("apps.assessments.urls")),
    path("api/", include("apps.reminders.urls")),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema")),
]
