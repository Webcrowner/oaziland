"""
A venue owner manages the venue's bookable spaces after posting: add one, edit its capacities and hourly price,
or remove it — never leaving the venue with none, and never removing a space that has bookings.
"""
from datetime import date, time
from decimal import Decimal

import pytest
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from geo.models import Country, Region, Division, Subdivision, VillageOrDistrict, Quarter
from identity.models import User
from events.models import EventType
from events.services import create_event_booking
from monetization.models import PlatformFeePolicy, TransactionCategory


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def quarter(db):
    country = Country.objects.create(name="Cameroon", iso_code="CMR")
    region = Region.objects.create(country=country, name="Centre")
    division = Division.objects.create(region=region, name="Mfoundi")
    subdivision = Subdivision.objects.create(division=division, name="Yaoundé I")
    village = VillageOrDistrict.objects.create(subdivision=subdivision, name="Bastos District")
    return Quarter.objects.create(village_or_district=village, name="Bastos")


@pytest.fixture
def owner(db):
    return User.objects.create(username="space_owner", phone="+237699888801")


@pytest.fixture
def venue_id(owner, quarter):
    response = _client(owner).post("/api/venues/", {
        "quarter": str(quarter.id), "spaces": [{"space_name": "Main Hall", "capacity_theatre": 200, "base_price_per_hour_xaf": "25000"}],
    }, format="json")
    return response.data["id"]


@pytest.mark.django_db
def test_a_bad_space_rejects_the_whole_venue_and_leaves_nothing_behind(owner, quarter):
    from events.models import Venue, VenueSpace

    response = _client(owner).post("/api/venues/", {"quarter": str(quarter.id), "spaces": [
        {"space_name": "Fine", "base_price_per_hour_xaf": "1000"},
        {"space_name": "Broken", "base_price_per_hour_xaf": "abc"},
    ]}, format="json")

    assert response.status_code == 400
    assert response.data["detail"]
    assert Venue.objects.count() == 0 and VenueSpace.objects.count() == 0


@pytest.mark.django_db
def test_a_venue_space_without_a_price_is_rejected(owner, quarter):
    response = _client(owner).post("/api/venues/", {"quarter": str(quarter.id), "spaces": [{"space_name": "Free hall"}]}, format="json")

    assert response.status_code == 400


@pytest.mark.django_db
def test_owner_adds_and_removes_a_photo_of_one_space(owner, venue_id):
    client = _client(owner)
    space_id = client.get(f"/api/venues/{venue_id}/").data["spaces"][0]["id"]

    added = client.post(f"/api/venues/{venue_id}/space-photos/", {"space": space_id, "url": "https://example.com/hall.jpg"}, format="json")
    assert added.status_code == 200
    photos = added.data["spaces"][0]["photos"]
    assert [p["url"] for p in photos] == ["https://example.com/hall.jpg"]

    removed = client.post(f"/api/venues/{venue_id}/space-photos/", {"space": space_id, "remove": photos[0]["id"]}, format="json")
    assert removed.status_code == 200 and removed.data["spaces"][0]["photos"] == []


@pytest.mark.django_db
@pytest.mark.parametrize("payload", [{"url": "not-a-url"}, {"url": ""}, {"remove": 999999}, {"remove": "abc"}])
def test_bad_space_photo_requests_are_rejected(owner, venue_id, payload):
    client = _client(owner)
    space_id = client.get(f"/api/venues/{venue_id}/").data["spaces"][0]["id"]

    response = client.post(f"/api/venues/{venue_id}/space-photos/", {"space": space_id, **payload}, format="json")

    assert response.status_code == 400 and response.data["detail"]


@pytest.mark.django_db
def test_only_the_owner_can_add_space_photos_and_only_to_their_own_spaces(owner, quarter, venue_id):
    client = _client(owner)
    space_id = client.get(f"/api/venues/{venue_id}/").data["spaces"][0]["id"]
    stranger = _client(User.objects.create(username="photo_stranger", phone="+237699888805"))
    assert stranger.post(f"/api/venues/{venue_id}/space-photos/", {"space": space_id, "url": "https://example.com/x.jpg"}, format="json").status_code in (403, 404)

    other = client.post("/api/venues/", {"quarter": str(quarter.id), "spaces": [{"space_name": "Other", "base_price_per_hour_xaf": "9000"}]}, format="json")
    foreign = other.data["spaces"][0]["id"]
    assert client.post(f"/api/venues/{venue_id}/space-photos/", {"space": foreign, "url": "https://example.com/x.jpg"}, format="json").status_code == 400


@pytest.mark.django_db
def test_a_space_holds_at_most_twelve_photos(owner, venue_id):
    client = _client(owner)
    space_id = client.get(f"/api/venues/{venue_id}/").data["spaces"][0]["id"]
    for i in range(12):
        assert client.post(f"/api/venues/{venue_id}/space-photos/", {"space": space_id, "url": f"https://example.com/{i}.jpg"}, format="json").status_code == 200

    assert client.post(f"/api/venues/{venue_id}/space-photos/", {"space": space_id, "url": "https://example.com/13.jpg"}, format="json").status_code == 400


@pytest.mark.django_db
def test_mine_lists_every_venue_the_caller_owns_unpaginated_and_nobody_elses(owner, quarter):
    client = _client(owner)
    for i in range(25):
        client.post("/api/venues/", {"quarter": str(quarter.id), "spaces": [{"space_name": f"Hall {i}", "base_price_per_hour_xaf": "1000"}]}, format="json")
    stranger = User.objects.create(username="mine_stranger", phone="+237699888804")
    _client(stranger).post("/api/venues/", {"quarter": str(quarter.id), "spaces": [{"space_name": "Not mine", "base_price_per_hour_xaf": "1000"}]}, format="json")

    mine = client.get("/api/venues/?mine=1")

    assert mine.status_code == 200
    assert isinstance(mine.data, list) and len(mine.data) == 25
    assert all(str(v["owner"]) == str(owner.id) for v in mine.data)
    assert APIClient().get("/api/venues/?mine=1").data == []


@pytest.mark.django_db
def test_owner_adds_a_second_space(owner, venue_id):
    response = _client(owner).post(f"/api/venues/{venue_id}/spaces/", {
        "space_name": "Garden", "capacity_banquet": 120, "base_price_per_hour_xaf": "15000", "catering_policy": "BYOC",
    }, format="json")

    assert response.status_code == 200
    spaces = {s["space_name"]: s for s in response.data["spaces"]}
    assert set(spaces) == {"Main Hall", "Garden"}
    assert spaces["Garden"]["capacity_banquet"] == 120
    assert spaces["Garden"]["catering_policy"] == "BYOC"


@pytest.mark.django_db
def test_owner_updates_only_the_fields_sent(owner, venue_id):
    client = _client(owner)
    space_id = client.get(f"/api/venues/{venue_id}/").data["spaces"][0]["id"]

    response = client.post(f"/api/venues/{venue_id}/spaces/", {"space": space_id, "base_price_per_hour_xaf": "30000", "capacity_banquet": ""}, format="json")

    assert response.status_code == 200
    space = response.data["spaces"][0]
    assert Decimal(space["base_price_per_hour_xaf"]) == Decimal("30000")
    assert space["space_name"] == "Main Hall"
    assert space["capacity_theatre"] == 200


@pytest.mark.django_db
@pytest.mark.parametrize("payload", [
    {"space_name": "", "base_price_per_hour_xaf": "1000"},
    {"space_name": "Hall", "base_price_per_hour_xaf": "abc"},
    {"space_name": "Hall", "base_price_per_hour_xaf": "0"},
    {"space_name": "Hall", "base_price_per_hour_xaf": "1000", "capacity_theatre": "-5"},
    {"space_name": "Hall", "base_price_per_hour_xaf": "1000", "catering_policy": "NOPE"},
])
def test_invalid_space_details_are_rejected_with_a_message(owner, venue_id, payload):
    response = _client(owner).post(f"/api/venues/{venue_id}/spaces/", payload, format="json")

    assert response.status_code == 400
    assert response.data["detail"]


@pytest.mark.django_db
def test_only_the_owner_can_manage_spaces(venue_id):
    stranger = User.objects.create(username="space_stranger", phone="+237699888802")
    client = _client(stranger)

    assert client.post(f"/api/venues/{venue_id}/spaces/", {"space_name": "Hijack", "base_price_per_hour_xaf": "1"}, format="json").status_code in (403, 404)
    assert client.post(f"/api/venues/{venue_id}/delete-space/", {"space": "x"}, format="json").status_code in (403, 404)


@pytest.mark.django_db
def test_a_space_of_another_venue_cannot_be_edited_through_this_one(owner, quarter, venue_id):
    other = _client(owner).post("/api/venues/", {"quarter": str(quarter.id), "spaces": [{"space_name": "Other", "base_price_per_hour_xaf": "9000"}]}, format="json")
    foreign_space = other.data["spaces"][0]["id"]

    response = _client(owner).post(f"/api/venues/{venue_id}/spaces/", {"space": foreign_space, "space_name": "Stolen"}, format="json")

    assert response.status_code == 400


@pytest.mark.django_db
def test_owner_removes_a_space_but_never_the_last_one(owner, venue_id):
    client = _client(owner)
    added = client.post(f"/api/venues/{venue_id}/spaces/", {"space_name": "Garden", "base_price_per_hour_xaf": "15000"}, format="json")
    garden = next(s["id"] for s in added.data["spaces"] if s["space_name"] == "Garden")
    main = next(s["id"] for s in added.data["spaces"] if s["space_name"] == "Main Hall")

    removed = client.post(f"/api/venues/{venue_id}/delete-space/", {"space": garden}, format="json")
    assert removed.status_code == 200
    assert [s["space_name"] for s in removed.data["spaces"]] == ["Main Hall"]

    last = client.post(f"/api/venues/{venue_id}/delete-space/", {"space": main}, format="json")
    assert last.status_code == 400


@pytest.mark.django_db
def test_a_space_with_bookings_cannot_be_removed(owner, venue_id):
    from events.models import VenueSpace

    client = _client(owner)
    added = client.post(f"/api/venues/{venue_id}/spaces/", {"space_name": "Garden", "base_price_per_hour_xaf": "15000"}, format="json")
    garden = next(s["id"] for s in added.data["spaces"] if s["space_name"] == "Garden")
    PlatformFeePolicy.objects.get_or_create(category=TransactionCategory.PROPERTY_BOOKING, defaults={"fee_percent": Decimal("5.0")})
    organiser = User.objects.create(username="space_organiser", phone="+237699888803")
    create_event_booking(
        organiser=organiser, venue_space=VenueSpace.objects.get(pk=garden), event_type=EventType.CONFERENCE,
        event_date=date(2031, 9, 1), start_time=time(9, 0), end_time=time(12, 0), guest_count=30,
    )

    response = client.post(f"/api/venues/{venue_id}/delete-space/", {"space": garden}, format="json")

    assert response.status_code == 409
    assert VenueSpace.objects.filter(pk=garden).exists()
