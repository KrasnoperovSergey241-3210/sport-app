from unittest.mock import Mock, patch

import pytest
from firebase_admin import messaging
from google.auth.exceptions import DefaultCredentialsError

from apps.reminders.push import send_push


def test_no_delivery_without_devices_or_provider(settings):
    settings.PUSH_BACKEND = "console"
    assert send_push([], "title", "body") == "no_devices"
    assert send_push(["token"], "title", "body") == "disabled"


@pytest.mark.parametrize("count, expected", [(0, "retry"), (1, "accepted")])
def test_fcm_result(settings, count, expected):
    settings.PUSH_BACKEND = "fcm"
    with patch("firebase_admin.get_app"), patch.object(messaging, "send_each_for_multicast") as send:
        send.return_value = Mock(success_count=count)
        assert send_push(["a", "b"], "title", "body") == expected
        assert send.call_args.args[0].tokens == ["a", "b"]


def test_fcm_credentials_error(settings, caplog):
    settings.PUSH_BACKEND = "fcm"
    with patch("firebase_admin.get_app", side_effect=ValueError), patch(
        "firebase_admin.initialize_app", side_effect=DefaultCredentialsError("private-details")
    ):
        assert send_push(["token"], "title", "body") == "retry"
    assert "private-details" not in caplog.text
