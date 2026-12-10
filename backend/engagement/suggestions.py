"""
engagement.suggestions — the suggestion box: which wording people see and whether it is open.

An admin switches the box on or off and can rewrite the title, the message above the form and the thank-you line,
in English and French. Anything left blank falls back to the built-in wording below, and a blank French text falls
back to the English one, so the box is never empty.
"""

DEFAULTS = {
    "title": {"en": "Suggestion box", "fr": "Boîte à suggestions"},
    "message": {
        "en": "Tell us what we could improve, an idea you would love to see, or something that is not working. We read every message.",
        "fr": "Dites-nous ce que nous pouvons améliorer, une idée que vous aimeriez voir, ou ce qui ne fonctionne pas. Nous lisons chaque message.",
    },
    "thank_you": {
        "en": "Thank you! Your suggestion has been sent to the Oaziland team.",
        "fr": "Merci ! Votre suggestion a été envoyée à l'équipe Oaziland.",
    },
}
TEXT_FIELDS = ("title", "message", "thank_you")
MIN_LENGTH = 5
MAX_LENGTH = 2000


def _pick(row, field: str, language: str) -> str:
    """The admin's text in this language, else their English text, else the built-in wording."""
    language = "fr" if language == "fr" else "en"
    return (
        (getattr(row, f"{field}_{language}") or "").strip()
        or (getattr(row, f"{field}_en") or "").strip()
        or DEFAULTS[field][language]
    )


def is_enabled() -> bool:
    from .models import SuggestionBoxSettings
    return bool(SuggestionBoxSettings.get_settings().is_enabled)


def public_box(language: str = "en") -> dict:
    """What the apps show: whether the box is open and the wording in the visitor's language."""
    from .models import SuggestionBoxSettings
    row = SuggestionBoxSettings.get_settings()
    return {"enabled": bool(row.is_enabled), **{field: _pick(row, field, language) for field in TEXT_FIELDS}}


def admin_box() -> dict:
    """The admin's view: every stored text as typed (blank when using the built-in wording), the built-in
    wording to show as placeholders, and how many suggestions are waiting."""
    from .models import Suggestion, SuggestionBoxSettings
    row = SuggestionBoxSettings.get_settings()
    return {
        "enabled": bool(row.is_enabled),
        **{f"{field}_{lang}": getattr(row, f"{field}_{lang}") for field in TEXT_FIELDS for lang in ("en", "fr")},
        "defaults": DEFAULTS,
        "open_count": Suggestion.objects.filter(resolved=False).count(),
        "updated_at": row.updated_at,
    }
