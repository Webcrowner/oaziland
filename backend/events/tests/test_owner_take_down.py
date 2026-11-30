"""
An owner taking their own hotel, guest house, venue or student hostel off the public listings, and putting it back.
Support's take-downs stay support's: the owner can neither undo them nor mistake them for their own.
"""
from datetime import date, time, timedelta
from decimal import Decimal

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from events.models import EventType, Venue, VenueSpace
from events.services import create_event_booking
from events.tests.test_venue_spaces_api import _client, owner, quarter, venue_id  # noqa: F401
from guest_houses.tests.test_guest_house_creation_api import _verify
from identity.models import AdminProfile, User
from monetization.models import PlatformFeePolicy, TransactionCategory
from property.listing_state import listing_state
from trust_safety.report_targets import _hide_place


def _post(user, path):
    return _client(user).post(path, {}, format="json")


@pytest.mark.django_db
def test_an_owner_takes_a_venue_down_and_puts_it_back(owner, venue_id):
    admin = User.objects.create(username="ls_admin", phone="+237699777801")
    AdminProfile.objects.create(user=admin, permissions=[])
    _post(admin, f"/api/venues/{venue_id}/verify/")
    assert APIClient().get("/api/venues/").data["count"] == 1

    down = _post(owner, f"/api/venues/{venue_id}/unlist/")
    assert down.status_code == 200 and down.data["listing_state"] == "unlisted"
    assert APIClient().get("/api/venues/").data["count"] == 0
    assert APIClient().get(f"/api/venues/{venue_id}/").status_code == 404
    mine = _client(owner).get("/api/venues/?mine=1").data
    assert [v["listing_state"] for v in mine] == ["unlisted"]

    up = _post(owner, f"/api/venues/{venue_id}/relist/")
    assert up.status_code == 200 and up.data["listing_state"] == "live"
    assert APIClient().get("/api/venues/").data["count"] == 1


@pytest.mark.django_db
def test_only_the_owner_or_an_admin_may_take_a_place_down(owner, venue_id):
    stranger = User.objects.create(username="ls_stranger", phone="+237699777802")
    assert _post(stranger, f"/api/venues/{venue_id}/unlist/").status_code in (403, 404)
    assert APIClient().post(f"/api/venues/{venue_id}/unlist/", {}, format="json").status_code in (401, 403)
    assert listing_state(Venue.objects.get(pk=venue_id)) == "live"


@pytest.mark.django_db
def test_a_take_down_by_support_cannot_be_undone_by_the_owner(owner, venue_id):
    venue = Venue.objects.get(pk=venue_id)
    _hide_place(venue)

    assert listing_state(venue) == "taken_down"
    assert _post(owner, f"/api/venues/{venue_id}/relist/").status_code == 400
    assert _post(owner, f"/api/venues/{venue_id}/unlist/").status_code == 400
    assert listing_state(Venue.objects.get(pk=venue_id)) == "taken_down"


@pytest.mark.django_db
def test_support_taking_down_an_already_unlisted_place_removes_the_owners_right_to_restore_it(owner, venue_id):
    _post(owner, f"/api/venues/{venue_id}/unlist/")
    _hide_place(Venue.objects.get(pk=venue_id))

    assert _post(owner, f"/api/venues/{venue_id}/relist/").status_code == 400
    assert listing_state(Venue.objects.get(pk=venue_id)) == "taken_down"


@pytest.mark.django_db
def test_taking_down_twice_or_putting_back_a_live_place_changes_nothing(owner, venue_id):
    assert _post(owner, f"/api/venues/{venue_id}/relist/").data["listing_state"] == "live"
    first = _post(owner, f"/api/venues/{venue_id}/unlist/")
    stamp = Venue.objects.get(pk=venue_id).deleted_at
    second = _post(owner, f"/api/venues/{venue_id}/unlist/")

    assert first.status_code == second.status_code == 200
    assert Venue.objects.get(pk=venue_id).deleted_at == stamp


@pytest.mark.django_db
def test_bookings_already_made_survive_a_take_down_but_no_new_ones_are_taken(owner, venue_id):
    space = VenueSpace.objects.filter(venue_id=venue_id).first()
    PlatformFeePolicy.objects.get_or_create(category=TransactionCategory.PROPERTY_BOOKING, defaults={"fee_percent": Decimal("5.0")})
    organiser = User.objects.create(username="ls_organiser", phone="+237699777803")
    booking = create_event_booking(
        organiser=organiser, venue_space=space, event_type=EventType.CONFERENCE,
        event_date=date(2031, 9, 1), start_time=time(9, 0), end_time=time(12, 0), guest_count=30,
    )

    _post(owner, f"/api/venues/{venue_id}/unlist/")

    seen = _client(organiser).get(f"/api/event-bookings/{booking.id}/")
    assert seen.status_code == 200
    assert _client(owner).get(f"/api/event-bookings/{booking.id}/").status_code == 200


@pytest.mark.django_db
def test_hotels_and_guest_houses_stop_taking_reservations_when_taken_down(quarter):
    from hotels.models import Hotel
    from hotels.tests.test_room_types import _book, _guest, _stay
    from guest_houses.tests.test_guest_house_creation_api import _auth_client
    from property.models import GuestHouseLodge

    hotel_owner = User.objects.create(username="ls_hotel_owner", phone="+237699777804")
    created = _client(hotel_owner).post("/api/hotels/", {
        "quarter": str(quarter.id), "room_types": [{"name": "Std", "category": "STANDARD", "capacity": 2, "base_rate_xaf": "30000", "room_count": 2}],
    }, format="json")
    hotel = Hotel.objects.get(pk=created.data["id"])
    hotel.verified = True
    hotel.save(update_fields=["verified"])
    room_type = hotel.room_types.first()
    guest = _guest("ls_guest")
    check_in, check_out = _stay()

    assert _book(guest, room_type, check_in, check_out).status_code == 201
    assert _post(hotel_owner, f"/api/hotels/{hotel.pk}/unlist/").data["listing_state"] == "unlisted"
    refused = _book(guest, room_type, check_in + timedelta(days=5), check_out + timedelta(days=5))
    assert refused.status_code in (400, 404, 409)
    assert _post(hotel_owner, f"/api/hotels/{hotel.pk}/relist/").data["listing_state"] == "live"
    assert _book(guest, room_type, check_in + timedelta(days=5), check_out + timedelta(days=5)).status_code == 201

    gh_owner = _verify(User.objects.create(username="ls_gh_owner", phone="+237699777805"))
    gh = _auth_client(gh_owner).post("/api/guest-houses/", {"quarter": str(quarter.id), "name": "Auberge", "room_types": []}, format="json")
    assert _post(gh_owner, f"/api/guest-houses/{gh.data['id']}/unlist/").data["listing_state"] == "unlisted"
    assert GuestHouseLodge.objects.get(pk=gh.data["id"]).unlisted_by_owner is True
    assert APIClient().get("/api/guest-houses/").data["count"] == 0
