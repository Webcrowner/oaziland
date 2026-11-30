import pytest
from rest_framework.test import APIClient

from identity.models import AdminProfile, AgentProfile
from notifications.models import Notification
from student_hostels.models import StudentHostel
from student_hostels.tests.test_hostel_rooms import client_for, make_user, post, quarter  # noqa: F401
from student_hostels.tests.test_room_types import SELF_CONTAIN, book, student
from marketplace.tests.test_marketplace_api import _verify


def _lister(name, phone):
    return _verify(make_user(name, phone))


def _create(user, quarter, **extra):
    response = client_for(user).post("/api/student-hostels/", {"quarter": str(quarter.id), "name": "Résidence", **extra}, format="json")
    assert response.status_code == 201, response.data
    return response.data


def _admin():
    admin = make_user("hr_review_admin", "+237699950099")
    AdminProfile.objects.create(user=admin)
    return admin


@pytest.mark.django_db
def test_a_new_hostel_waits_for_review_and_is_hidden_from_students(quarter):
    owner = _lister("hr_rev_owner", "+237699950001")
    created = _create(owner, quarter)

    assert created["verified"] is False
    assert APIClient().get("/api/student-hostels/").data["count"] == 0
    assert APIClient().get(f"/api/student-hostels/{created['id']}/").status_code == 404
    assert client_for(owner).get(f"/api/student-hostels/{created['id']}/").status_code == 200


@pytest.mark.django_db
def test_rooms_cannot_be_booked_until_an_admin_approves_the_hostel(quarter):
    owner = _lister("hr_book_owner", "+237699950002")
    hostel_id = _create(owner, quarter)["id"]
    hostel = StudentHostel.objects.get(pk=hostel_id)
    room_type_id = post(owner, hostel, "room-types", {**SELF_CONTAIN, "room_count": 2}).data["room_types"][0]["id"]
    from student_hostels.models import HostelRoomType
    room_type = HostelRoomType.objects.get(pk=room_type_id)
    _, guest = student("hr_book_guest", "+237699950003")

    assert book(guest, room_type).status_code == 400

    admin = client_for(_admin())
    assert admin.post(f"/api/student-hostels/{hostel_id}/verify/").data["verified"] is True
    assert Notification.objects.filter(recipient=owner, notification_type="HOSTEL_REVIEWED").exists()
    assert APIClient().get("/api/student-hostels/").data["count"] == 1
    assert book(guest, room_type).status_code == 201

    assert admin.post(f"/api/student-hostels/{hostel_id}/unverify/").data["verified"] is False
    assert APIClient().get("/api/student-hostels/").data["count"] == 0


@pytest.mark.django_db
def test_only_an_admin_reviews_and_the_queue_lists_waiting_hostels(quarter):
    owner = _lister("hr_queue_owner", "+237699950004")
    waiting = _create(owner, quarter)

    assert client_for(owner).post(f"/api/student-hostels/{waiting['id']}/verify/").status_code == 403
    assert APIClient().post(f"/api/student-hostels/{waiting['id']}/verify/").status_code in (401, 403)
    queue = client_for(_admin()).get("/api/student-hostels/?verified=false").data
    assert [h["id"] for h in queue["results"]] == [waiting["id"]]


@pytest.mark.django_db
def test_a_hostel_listed_by_an_agent_is_also_waiting_and_both_are_told_on_approval(quarter):
    agent = _lister("hr_rev_agent", "+237699950005")
    AgentProfile.objects.create(user=agent, agent_commission_percent=5)
    landlord = make_user("hr_rev_landlord", "+237699950006")
    created = _create(agent, quarter, landlord="hr_rev_landlord")

    assert created["verified"] is False
    assert client_for(agent).get(f"/api/student-hostels/{created['id']}/").status_code == 200
    client_for(_admin()).post(f"/api/student-hostels/{created['id']}/verify/")
    for who in (agent, landlord):
        assert Notification.objects.filter(recipient=who, notification_type="HOSTEL_REVIEWED").exists()
