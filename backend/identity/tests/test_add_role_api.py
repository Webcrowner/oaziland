import pytest
from rest_framework.test import APIClient
from identity.models import User, LandlordProfile


def _client():
    user = User.objects.create_user(username="adder", phone="+237699999888", password="TestPassword123!")
    client = APIClient()
    client.force_authenticate(user)
    return user, client


@pytest.mark.django_db
def test_add_role_is_additive_and_requires_sign_in():
    assert APIClient().post("/api/auth/roles/", {"role": "agent"}, format="json").status_code == 401

    user, client = _client()
    LandlordProfile.objects.create(user=user)
    resp = client.post("/api/auth/roles/", {"role": "agent"}, format="json")
    assert resp.status_code == 200
    assert resp.data["is_agent"] is True and resp.data["is_landlord"] is True


@pytest.mark.django_db
def test_student_needs_institution_and_driver_starts_unverified():
    user, client = _client()
    bad = client.post("/api/auth/roles/", {"role": "student"}, format="json")
    assert bad.status_code == 400 and bad.data["code"] == "school_required"
    ok = client.post("/api/auth/roles/", {"role": "student", "institution_name": "UB"}, format="json")
    assert ok.data["is_student"] is True and user.student_profile.institution_name == "UB"

    assert client.post("/api/auth/roles/", {"role": "driver"}, format="json").status_code == 400
    driver = client.post("/api/auth/roles/", {"role": "driver", "license_number": "CM-123"}, format="json")
    assert driver.data["is_driver"] is True and user.driver_profile.is_verified is False


@pytest.mark.django_db
def test_profile_flags_agency_owners():
    from identity.services import grant_role
    user, client = _client()
    assert client.get("/api/auth/me/").data["is_agency"] is False
    grant_role(user, "agency")
    assert client.get("/api/auth/me/").data["is_agency"] is True


@pytest.mark.django_db
def test_admin_and_agency_roles_cannot_be_self_assigned():
    user, client = _client()
    for role in ("admin", "agency", "nonsense"):
        assert client.post("/api/auth/roles/", {"role": role}, format="json").status_code == 400
    assert not user.is_staff
