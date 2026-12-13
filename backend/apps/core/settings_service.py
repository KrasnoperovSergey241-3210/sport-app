import copy
import re
from string import Formatter

from django.db import IntegrityError, transaction

from .default_settings import DEFAULT_SETTINGS
from .models import SettingsVersion


def get_active_settings() -> SettingsVersion:
    """Действующая версия настроек; при первом обращении создаётся версия 1 из значений по умолчанию."""
    obj = SettingsVersion.objects.filter(is_active=True).order_by("-version").first()
    if obj:
        return obj
    try:
        with transaction.atomic():
            obj = SettingsVersion.objects.filter(is_active=True).order_by("-version").first()
            if obj:
                return obj
            last = SettingsVersion.objects.order_by("-version").first()
            return SettingsVersion.objects.create(
                version=(last.version + 1) if last else 1,
                data=copy.deepcopy(DEFAULT_SETTINGS),
                is_active=True,
                comment="Начальная версия",
            )
    except IntegrityError:
        obj = SettingsVersion.objects.filter(is_active=True).order_by("-version").first()
        if obj:
            return obj
        raise



def validate_settings(data: dict):
    """Проверяет типы, диапазоны и допустимые параметры шаблонов."""
    if not isinstance(data, dict):
        raise ValueError("Настройки должны быть JSON-объектом")
    for section in DEFAULT_SETTINGS:
        if not isinstance(data.get(section), dict):
            raise ValueError(f"Нет раздела «{section}»")
    th = data["thresholds"]
    bounds = {"tolerance_flag_max": (1, 5), "sbp_max": (60, 250), "dbp_max": (40, 150)}
    for key, (low, high) in bounds.items():
        value = th.get(key)
        if type(value) is not int or not low <= value <= high:
            raise ValueError(f"thresholds.{key} вне диапазона")
    for key in ("kerdo_low", "kerdo_high"):
        value = th.get(key)
        if type(value) not in (int, float) or not -100 <= value <= 100:
            raise ValueError(f"thresholds.{key} вне диапазона")
    if th["kerdo_low"] >= th["kerdo_high"]:
        raise ValueError("Нижняя граница Кердо должна быть меньше верхней")

    rem = data["reminders"]
    if any(type(rem.get(key)) is not int or not 1 <= rem[key] <= 365 for key in ("normal_days", "flag_days")):
        raise ValueError("Сроки должны быть целыми числами от 1 до 365")
    if rem["flag_days"] > rem["normal_days"]:
        raise ValueError("Срок при красном флаге не должен быть больше обычного")
    offsets = rem.get("offsets_days")
    if (not isinstance(offsets, list) or not offsets or offsets[0] != 0
            or any(type(day) is not int or not 0 <= day <= 365 for day in offsets)
            or offsets != sorted(set(offsets))):
        raise ValueError("Смещения начинаются с 0 и возрастают без повторов")
    if not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", str(rem.get("default_time"))):
        raise ValueError("Время напоминания задаётся в формате ЧЧ:ММ")
    ttl = data["drafts"].get("ttl_hours")
    if type(ttl) is not int or not 1 <= ttl <= 24 * 90:
        raise ValueError("Некорректный срок хранения черновика")

    templates = {"texts.reasons.2.1": {"score"}, "texts.reasons.bp": {"sbp", "dbp"},
                 "texts.flag": {"days", "day_word"}, "texts.ok": {"days", "day_word"},
                 "texts.reasons.3.4": {"sbp", "dbp"}}

    def check_texts(actual, defaults, prefix):
        if not isinstance(actual, dict):
            raise ValueError(f"{prefix} должен быть объектом")
        for key, default in defaults.items():
            name = f"{prefix}.{key}"
            value = actual.get(key)
            if isinstance(default, dict):
                check_texts(value, default, name)
            elif not isinstance(value, str) or not value.strip():
                raise ValueError(f"Нет текста {name}")
            elif name in templates:
                fields = set()
                for _, field, spec, conv in Formatter().parse(value):
                    if field is not None:
                        if field not in templates[name] or spec or conv:
                            raise ValueError(f"Недопустимый параметр шаблона {name}")
                        fields.add(field)
                if name in {"texts.reasons.2.1", "texts.reasons.bp"} and fields != templates[name]:
                    raise ValueError(f"Пропущен параметр шаблона {name}")
    check_texts(data["texts"], DEFAULT_SETTINGS["texts"], "texts")
    for days_key, message_key in (("normal_days", "ok"), ("flag_days", "flag")):
        if rem[days_key] != DEFAULT_SETTINGS["reminders"][days_key]:
            if "{days}" not in data["texts"][message_key]:
                raise ValueError(f"texts.{message_key} должен содержать параметр {{days}} при смене срока")
    if any(th[key] != DEFAULT_SETTINGS["thresholds"][key] for key in ("sbp_max", "dbp_max")):
        reason = data["texts"]["reasons"]["3.4"]
        if "{sbp}" not in reason or "{dbp}" not in reason:
            raise ValueError("Причина 3.4 должна использовать настроенные пороги {sbp} и {dbp}")
