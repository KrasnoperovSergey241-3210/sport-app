from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, override_settings


class SeedDatabaseCommandTests(SimpleTestCase):
    @override_settings(SEEDDB_ENABLED=False, SEEDDB_ENVIRONMENT="test")
    def test_seeddb_refuses_without_explicit_enable_flag(self):
        with self.assertRaises(CommandError):
            call_command("seeddb")
