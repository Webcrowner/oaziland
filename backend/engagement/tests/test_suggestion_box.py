"""The suggestion box: an admin switches it on or off and rewrites its wording; signed-in users send suggestions
only while it is on; admins read and resolve what came in."""
import pytest
from rest_framework.test import APIClient

from engagement.models import Suggestion
from identity.models import AdminProfile, User


def _client(user=None):
    client = APIClient()
    if user is not None:
        client.force_authenticate(user)
    return client


def _admin():
    admin = User.objects.create_user(username="sb_admin", phone="+237699993001", email="sb_admin@example.com", password="TestPassword123!")
    AdminProfile.objects.create(user=admin)
    return admin


def _user(name="sb_user", phone="+237699993002"):
    return User.objects.create(username=name, phone=phone)


@pytest.mark.django_db
def test_the_box_is_open_by_default_with_built_in_wording_in_both_languages():
    english = _client().get("/api/suggestion-box/").data
    assert english["enabled"] is True and english["title"] == "Suggestion box" and "improve" in english["message"]
    french = _client().get("/api/suggestion-box/", {"lang": "fr"}).data
    assert french["title"] == "Boîte à suggestions" and french["thank_you"].startswith("Merci")
    assert _client().get("/api/features/").data["suggestion_box"] is True


@pytest.mark.django_db
def test_only_admins_control_the_box_and_the_wording_is_editable():
    admin, person = _admin(), _user()
    patch = {"enabled": False, "title_en": "Tell us everything", "message_fr": "Dites-nous tout.", "thank_you_en": "Cheers!"}
    assert _client(person).patch("/api/admin/suggestion-box/", patch, format="json").status_code == 403
    assert _client().patch("/api/admin/suggestion-box/", patch, format="json").status_code in (401, 403)

    saved = _client(admin).patch("/api/admin/suggestion-box/", patch, format="json")
    assert saved.status_code == 200 and saved.data["enabled"] is False and saved.data["title_en"] == "Tell us everything"
    assert saved.data["defaults"]["title"]["en"] == "Suggestion box"

    closed = _client().get("/api/suggestion-box/").data
    assert closed["enabled"] is False and closed["title"] == "Tell us everything" and closed["thank_you"] == "Cheers!"
    # French falls back to the English text when only English was edited, and to the built-in wording otherwise.
    french = _client().get("/api/suggestion-box/", {"lang": "fr"}).data
    assert french["title"] == "Tell us everything" and french["message"] == "Dites-nous tout."
    assert _client().get("/api/features/").data["suggestion_box"] is False

    # A blank text restores the built-in wording; bad input is refused.
    restored = _client(admin).patch("/api/admin/suggestion-box/", {"title_en": "  "}, format="json")
    assert restored.data["title_en"] == "" and _client().get("/api/suggestion-box/").data["title"] == "Suggestion box"
    assert _client(admin).patch("/api/admin/suggestion-box/", {"enabled": "no"}, format="json").status_code == 400
    assert _client(admin).patch("/api/admin/suggestion-box/", {"title_en": "x" * 201}, format="json").status_code == 400
    assert _client(admin).patch("/api/admin/suggestion-box/", {"is_staff": True}, format="json").status_code == 400


@pytest.mark.django_db
def test_signed_in_users_can_send_a_suggestion_only_while_the_box_is_on():
    admin, person = _admin(), _user()
    sent = _client(person).post("/api/suggestion-box/", {"text": "Add dark mode please", "category": "IDEA"}, format="json")
    assert sent.status_code == 201 and sent.data["detail"].startswith("Thank you")
    assert Suggestion.objects.get().user_id == person.id

    assert _client().post("/api/suggestion-box/", {"text": "I am not signed in"}, format="json").status_code in (401, 403)
    assert _client(person).post("/api/suggestion-box/", {"text": "hey"}, format="json").status_code == 400  # too short
    assert _client(person).post("/api/suggestion-box/", {"text": "x" * 2001}, format="json").status_code == 400
    assert _client(person).post("/api/suggestion-box/", {"text": "A real idea", "category": "NOPE"}, format="json").status_code == 400

    _client(admin).patch("/api/admin/suggestion-box/", {"enabled": False}, format="json")
    refused = _client(person).post("/api/suggestion-box/", {"text": "Another good idea"}, format="json")
    assert refused.status_code == 403 and "closed" in refused.data["detail"]
    assert Suggestion.objects.count() == 1


@pytest.mark.django_db
def test_admins_read_and_resolve_suggestions():
    admin, person = _admin(), _user()
    _client(person).post("/api/suggestion-box/", {"text": "The map is slow", "category": "PROBLEM"}, format="json")
    _client(person).post("/api/suggestion-box/", {"text": "Add a night mode", "category": "IDEA"}, format="json")

    assert _client(person).get("/api/admin/suggestions/").status_code == 403
    listed = _client(admin).get("/api/admin/suggestions/").data
    assert listed["count"] == 2 and listed["results"][0]["text"] == "The map is slow"
    assert listed["results"][0]["user_name"] == "sb_user" and listed["results"][0]["user_phone"] == "+237699993002"
    assert _client(admin).get("/api/admin/suggestions/", {"category": "IDEA"}).data["count"] == 1
    assert _client(admin).get("/api/admin/suggestion-box/").data["open_count"] == 2

    first = listed["results"][0]["id"]
    assert _client(person).post(f"/api/admin/suggestions/{first}/resolve/").status_code == 403
    assert _client(admin).post(f"/api/admin/suggestions/{first}/resolve/").data["resolved"] is True
    assert _client(admin).get("/api/admin/suggestions/").data["count"] == 1
    assert _client(admin).get("/api/admin/suggestions/", {"resolved": "1"}).data["count"] == 1
    assert _client(admin).get("/api/admin/suggestion-box/").data["open_count"] == 1
    assert _client(admin).post(f"/api/admin/suggestions/{first}/reopen/").data["resolved"] is False
    assert _client(admin).get("/api/admin/console-summary/").data["open_suggestions"] == 2
