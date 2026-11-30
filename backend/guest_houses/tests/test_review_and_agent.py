import pytest
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from geo.models import Country, Region, Division, Subdivision, VillageOrDistrict, Quarter
from hotels.models import RoomType
from identity.models import AdminProfile, AgentProfile, KYCProfile, MfaMethod, User, VerificationStatus
from notifications.models import Notification
from property.models import GuestHouseLodge

ROOM_TYPE = {"name": "Double", "category": "STANDARD", "capacity": 2, "base_rate_xaf": "25000", "room_count": 2}


def _client(user=None):
    client = APIClient()
    if user is not None:
        client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


def _user(name, phone, kyc=True):
    user = User.objects.create(username=name, phone=phone)
    if kyc:
        KYCProfile.objects.create(
            user=user, legal_full_name=name, date_of_birth="1990-01-01", national_id_number=f"CM-{user.id}",
            residential_address="Kribi", kyc_status=VerificationStatus.VERIFIED,
        )
        MfaMethod.objects.create(user=user, mfa_type="SMS_OTP", destination=user.phone, verified=True)
    return user


def _admin():
    admin = _user("gh_admin", "+237699880099", kyc=False)
    AdminProfile.objects.create(user=admin, permissions=[])
    return admin


@pytest.fixture
def quarter(db):
    country = Country.objects.create(name="Cameroon", iso_code="CMR")
    region = Region.objects.create(country=country, name="Sud")
    division = Division.objects.create(region=region, name="Océan")
    subdivision = Subdivision.objects.create(division=division, name="Kribi I")
    village = VillageOrDistrict.objects.create(subdivision=subdivision, name="Kribi Centre")
    return Quarter.objects.create(village_or_district=village, name="Kribi Beach")


def _create(client, quarter, **extra):
    response = client.post(
        "/api/guest-houses/", {"quarter": str(quarter.id), "name": "Auberge", "room_types": [ROOM_TYPE], **extra}, format="json",
    )
    assert response.status_code == 201, response.data
    return response.data


@pytest.mark.django_db
def test_a_new_guest_house_waits_for_review_and_is_hidden_from_the_public(quarter):
    owner = _user("gh_rev_owner", "+237699880001")
    created = _create(_client(owner), quarter)

    assert created["verified"] is False and created["my_access"] == "owner"
    assert APIClient().get("/api/guest-houses/").data["count"] == 0
    assert APIClient().get(f"/api/guest-houses/{created['id']}/").status_code == 404
    assert _client(owner).get("/api/guest-houses/?mine=1").data[0]["id"] == created["id"]
    assert _client(owner).get(f"/api/guest-houses/{created['id']}/").status_code == 200


@pytest.mark.django_db
def test_an_unreviewed_guest_house_cannot_be_booked_until_an_admin_approves_it(quarter):
    owner = _user("gh_book_owner", "+237699880002")
    guest = _user("gh_book_guest", "+237699880003")
    created = _create(_client(owner), quarter)
    room_type = RoomType.objects.get(guest_house_id=created["id"])
    stay = {"room_type": str(room_type.id), "check_in": "2099-03-01", "check_out": "2099-03-03", "guests": 2}

    assert _client(guest).post("/api/reservations/", stay, format="json").status_code in (400, 409)

    admin = _client(_admin())
    approved = admin.post(f"/api/guest-houses/{created['id']}/verify/")
    assert approved.status_code == 200 and approved.data["verified"] is True
    assert APIClient().get("/api/guest-houses/").data["count"] == 1
    assert Notification.objects.filter(recipient=owner, notification_type="GUEST_HOUSE_REVIEWED").exists()

    assert admin.post(f"/api/guest-houses/{created['id']}/unverify/").data["verified"] is False
    assert APIClient().get("/api/guest-houses/").data["count"] == 0


@pytest.mark.django_db
def test_only_an_admin_can_review_and_the_admin_queue_lists_the_waiting_ones(quarter):
    owner = _user("gh_queue_owner", "+237699880004")
    waiting = _create(_client(owner), quarter)
    GuestHouseLodge.objects.create(owner=owner, quarter=quarter, type="HOUSE", name="Approved", verified=True)

    assert _client(owner).post(f"/api/guest-houses/{waiting['id']}/verify/").status_code == 403
    assert APIClient().post(f"/api/guest-houses/{waiting['id']}/verify/").status_code in (401, 403)
    queue = _client(_admin()).get("/api/guest-houses/?verified=false").data
    assert [g["id"] for g in queue["results"]] == [waiting["id"]]


@pytest.mark.django_db
def test_an_agent_lists_a_guest_house_for_a_landlord_who_stays_the_owner(quarter):
    agent = _user("gh_agent", "+237699880005")
    AgentProfile.objects.create(user=agent, agent_commission_percent=5)
    landlord = _user("gh_landlord", "+237699880006", kyc=False)

    created = _create(_client(agent), quarter, landlord="gh_landlord")

    house = GuestHouseLodge.objects.get(id=created["id"])
    assert house.owner_id == landlord.id and house.listed_by_id == agent.id and house.verified is False
    assert created["my_access"] == "agent"
    assert Notification.objects.filter(recipient=landlord, notification_type="GUEST_HOUSE_LISTED_FOR_YOU").exists()
    assert _client(landlord).get("/api/guest-houses/?mine=1").data[0]["my_access"] == "owner"
    assert _client(agent).get("/api/guest-houses/?mine=1").data[0]["id"] == created["id"]


@pytest.mark.django_db
def test_listing_for_a_landlord_needs_an_agent_and_a_real_account(quarter):
    plain = _user("gh_plain", "+237699880007")
    agent = _user("gh_agent2", "+237699880008")
    AgentProfile.objects.create(user=agent, agent_commission_percent=5)
    body = {"quarter": str(quarter.id), "landlord": "someone"}

    assert _client(plain).post("/api/guest-houses/", {**body, "landlord": "gh_agent2"}, format="json").status_code == 400
    assert _client(agent).post("/api/guest-houses/", body, format="json").status_code == 400
    assert _client(agent).post("/api/guest-houses/", {**body, "landlord": "gh_agent2"}, format="json").status_code == 400
    assert GuestHouseLodge.objects.count() == 0


@pytest.mark.django_db
def test_the_listing_agent_manages_rooms_but_not_the_owners_controls_and_can_be_removed(quarter):
    agent = _user("gh_agent3", "+237699880009")
    AgentProfile.objects.create(user=agent, agent_commission_percent=5)
    landlord = _user("gh_landlord3", "+237699880010", kyc=False)
    stranger = _user("gh_stranger", "+237699880011")
    house_id = _create(_client(agent), quarter, landlord="gh_landlord3")["id"]
    room = {"name": "Suite", "category": "SUITE", "capacity": 3, "base_rate_xaf": "60000", "room_count": 1}

    added = _client(agent).post(f"/api/guest-houses/{house_id}/room-types/", room, format="json")
    assert added.status_code == 200 and len(added.data["room_types"]) == 2
    assert _client(stranger).post(f"/api/guest-houses/{house_id}/room-types/", {**room, "name": "X"}, format="json").status_code == 403
    assert _client(agent).post(f"/api/guest-houses/{house_id}/unlist/").status_code == 403
    assert _client(agent).post(f"/api/guest-houses/{house_id}/remove-agent/").status_code == 403

    removed = _client(landlord).post(f"/api/guest-houses/{house_id}/remove-agent/")
    assert removed.status_code == 200 and removed.data["listed_by"] is None
    assert Notification.objects.filter(recipient=agent, notification_type="GUEST_HOUSE_ACCESS_REMOVED").exists()
    assert _client(agent).post(f"/api/guest-houses/{house_id}/room-types/", {**room, "name": "Y"}, format="json").status_code == 403
    assert _client(landlord).post(f"/api/guest-houses/{house_id}/remove-agent/").status_code == 400
