"""
Nobody may rewrite or delete a venue or an event booking with a plain PUT/PATCH/DELETE: everything an owner or
organiser may change has its own action, with its own permission check and money rules.
"""
from datetime import date, time
from decimal import Decimal

import pytest

from events.models import EventType, Venue
from events.services import create_event_booking
from events.tests.test_venue_spaces_api import _client, owner, quarter, venue_id  # noqa: F401
from identity.models import User
from monetization.models import PlatformFeePolicy, TransactionCategory


@pytest.mark.django_db
@pytest.mark.parametrize("who", ["stranger", "owner"])
@pytest.mark.parametrize("method", ["put", "patch", "delete"])
def test_a_venue_cannot_be_rewritten_or_deleted_by_plain_http(owner, venue_id, who, method):
    user = owner if who == "owner" else User.objects.create(username="venue_stranger", phone="+237699888806")
    client = _client(user)

    response = getattr(client, method)(f"/api/venues/{venue_id}/", {"verified": True, "latitude": "1.0"}, format="json")

    assert response.status_code == 405
    venue = Venue.objects.get(pk=venue_id)
    assert venue.verified is False and venue.latitude is None


@pytest.mark.django_db
@pytest.mark.parametrize("method", ["put", "patch", "delete"])
def test_an_event_booking_cannot_be_rewritten_or_deleted_by_plain_http(owner, venue_id, method):
    from events.models import VenueSpace

    space = VenueSpace.objects.filter(venue_id=venue_id).first()
    organiser = User.objects.create(username="booking_organiser", phone="+237699888807")
    PlatformFeePolicy.objects.get_or_create(category=TransactionCategory.PROPERTY_BOOKING, defaults={"fee_percent": Decimal("5.0")})
    booking = create_event_booking(
        organiser=organiser, venue_space=space, event_type=EventType.CONFERENCE,
        event_date=date(2031, 9, 1), start_time=time(9, 0), end_time=time(12, 0), guest_count=30,
    )
    total = booking.total_cost_xaf

    for user in (organiser, owner):
        response = getattr(_client(user), method)(f"/api/event-bookings/{booking.id}/", {"total_cost_xaf": "1", "status": "CONFIRMED"}, format="json")
        assert response.status_code == 405

    booking.refresh_from_db()
    assert booking.total_cost_xaf == total and booking.status == "PENDING"
