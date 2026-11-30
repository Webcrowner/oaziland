"""The small public card shown beside a listing: name, photo, member since and which roles are verified."""
import datetime

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from engagement.models import VerificationRequest, VerificationRequestStatus
from identity.models import LandlordProfile, User


def _landlord(username="card_landlord", phone="+237699300001"):
    user = User.objects.create_user(
        username=username, phone=phone, password="TestPassword123!", first_name="Paul", last_name="Mbarga",
        profile_image_url="https://example.com/paul.jpg",
    )
    LandlordProfile.objects.create(user=user)
    return user


@pytest.mark.django_db
def test_unknown_user_is_a_404():
    assert APIClient().get("/api/users/00000000-0000-0000-0000-000000000000/lister-card/").status_code == 404


@pytest.mark.django_db
def test_the_card_has_the_public_facts_and_nothing_private():
    user = _landlord()
    User.objects.filter(pk=user.pk).update(date_joined=timezone.make_aware(datetime.datetime(2026, 3, 14, 9, 30)))

    response = APIClient().get(f"/api/users/{user.pk}/lister-card/")  # anyone, signed in or not

    assert response.status_code == 200
    assert response.data == {
        "user_id": str(user.pk),
        "full_name": "Paul Mbarga",
        "profile_image_url": "https://example.com/paul.jpg",
        "member_since": "2026-03-14",
        "verified_roles": [],
    }
    assert "phone" not in response.data and "email" not in response.data


@pytest.mark.django_db
def test_a_role_is_verified_only_once_an_admin_has_approved_it():
    user = _landlord("card_verified", "+237699300002")
    request = VerificationRequest.objects.create(
        requester=user, request_type="LANDLORD_VERIFICATION", subject_content_type="identity.User", subject_id=user.pk,
    )
    assert APIClient().get(f"/api/users/{user.pk}/lister-card/").data["verified_roles"] == []

    request.status = VerificationRequestStatus.APPROVED
    request.save()

    assert APIClient().get(f"/api/users/{user.pk}/lister-card/").data["verified_roles"] == ["landlord"]


@pytest.mark.django_db
def test_a_name_falls_back_to_the_username_and_a_missing_photo_is_empty():
    user = User.objects.create_user(username="just_a_username", phone="+237699300003", password="TestPassword123!")

    data = APIClient().get(f"/api/users/{user.pk}/lister-card/").data

    assert data["full_name"] == "just_a_username"
    assert data["profile_image_url"] == ""
