import pytest
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from geo.models import Country, Region, Division, Subdivision, VillageOrDistrict, Quarter
from guest_houses.tests.test_review_and_agent import _admin, _user
from identity.models import AgentProfile
from notifications.models import Notification

HOTEL_ROOM = {"category": "STANDARD", "capacity": 2, "base_rate_xaf": "30000", "name": "Standard"}
VENUE_SPACE = {"space_name": "Main Hall", "capacity_theatre": 200, "base_price_per_hour_xaf": "25000"}


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def quarter(db):
    country = Country.objects.create(name="Cameroon", iso_code="CMR")
    region = Region.objects.create(country=country, name="Littoral")
    division = Division.objects.create(region=region, name="Wouri")
    subdivision = Subdivision.objects.create(division=division, name="Douala I")
    village = VillageOrDistrict.objects.create(subdivision=subdivision, name="Bonanjo")
    return Quarter.objects.create(village_or_district=village, name="Bonanjo")


def _agent(name, phone):
    agent = _user(name, phone)
    AgentProfile.objects.create(user=agent, agent_commission_percent=5)
    return agent


CASES = {
    "hotels": {"body": {"name": "Hôtel", "room_types": [HOTEL_ROOM]}, "kind": "hotel"},
    "venues": {"body": {"spaces": [VENUE_SPACE]}, "kind": "venue"},
}


@pytest.mark.django_db
@pytest.mark.parametrize("endpoint", ["hotels", "venues"])
def test_an_agent_lists_a_place_for_a_landlord_who_stays_the_owner(quarter, endpoint):
    agent = _agent(f"ap_agent_{endpoint}", "+237699860001" if endpoint == "hotels" else "+237699860011")
    landlord = _user(f"ap_landlord_{endpoint}", "+237699860002" if endpoint == "hotels" else "+237699860012", kyc=False)
    body = {"quarter": str(quarter.id), "landlord": landlord.username, **CASES[endpoint]["body"]}

    response = _client(agent).post(f"/api/{endpoint}/", body, format="json")

    assert response.status_code == 201, response.data
    assert str(response.data["owner"]) == str(landlord.id) and str(response.data["listed_by"]) == str(agent.id)
    assert response.data["my_access"] == "agent" and response.data["verified"] is False
    assert Notification.objects.filter(recipient=landlord, notification_type="PLACE_LISTED_FOR_YOU").exists()
    assert _client(landlord).get(f"/api/{endpoint}/?mine=1").data[0]["my_access"] == "owner"
    assert _client(agent).get(f"/api/{endpoint}/?mine=1").data[0]["id"] == response.data["id"]


@pytest.mark.django_db
@pytest.mark.parametrize("endpoint", ["hotels", "venues"])
def test_listing_for_a_landlord_needs_an_agent_and_a_real_account(quarter, endpoint):
    suffix = "1" if endpoint == "hotels" else "2"
    plain = _user(f"ap_plain_{endpoint}", f"+23769986003{suffix}")
    agent = _agent(f"ap_agent2_{endpoint}", f"+23769986004{suffix}")
    base = {"quarter": str(quarter.id), **CASES[endpoint]["body"]}

    assert _client(plain).post(f"/api/{endpoint}/", {**base, "landlord": agent.username}, format="json").status_code == 400
    assert _client(agent).post(f"/api/{endpoint}/", {**base, "landlord": "nobody-here"}, format="json").status_code == 400
    assert _client(agent).post(f"/api/{endpoint}/", {**base, "landlord": agent.username}, format="json").status_code == 400


@pytest.mark.django_db
@pytest.mark.parametrize("endpoint", ["hotels", "venues"])
def test_the_listing_agent_can_manage_but_only_the_owner_can_remove_them(quarter, endpoint):
    suffix = "1" if endpoint == "hotels" else "2"
    agent = _agent(f"ap_agent3_{endpoint}", f"+23769986005{suffix}")
    landlord = _user(f"ap_landlord3_{endpoint}", f"+23769986006{suffix}", kyc=False)
    stranger = _user(f"ap_stranger_{endpoint}", f"+23769986007{suffix}")
    place_id = _client(agent).post(
        f"/api/{endpoint}/", {"quarter": str(quarter.id), "landlord": landlord.username, **CASES[endpoint]["body"]}, format="json",
    ).data["id"]
    location = {"latitude": "4.05", "longitude": "9.70"}

    assert _client(agent).post(f"/api/{endpoint}/{place_id}/set-location/", location, format="json").status_code == 200
    assert _client(stranger).post(f"/api/{endpoint}/{place_id}/set-location/", location, format="json").status_code == 403
    assert _client(agent).post(f"/api/{endpoint}/{place_id}/remove-agent/").status_code == 403

    removed = _client(landlord).post(f"/api/{endpoint}/{place_id}/remove-agent/")
    assert removed.status_code == 200 and removed.data["listed_by"] is None
    assert Notification.objects.filter(recipient=agent, notification_type="PLACE_ACCESS_REMOVED").exists()
    assert _client(agent).post(f"/api/{endpoint}/{place_id}/set-location/", location, format="json").status_code == 403
    assert _client(landlord).post(f"/api/{endpoint}/{place_id}/remove-agent/").status_code == 400


@pytest.mark.django_db
def test_the_admin_still_reviews_an_agent_listed_hotel(quarter):
    agent = _agent("ap_agent4", "+237699860081")
    _user("ap_landlord4", "+237699860082", kyc=False)
    hotel_id = _client(agent).post("/api/hotels/", {"quarter": str(quarter.id), "landlord": "ap_landlord4", **CASES["hotels"]["body"]}, format="json").data["id"]

    assert APIClient().get("/api/hotels/").data["count"] == 0
    assert _client(_admin()).post(f"/api/hotels/{hotel_id}/verify/").data["verified"] is True
    assert APIClient().get("/api/hotels/").data["count"] == 1
