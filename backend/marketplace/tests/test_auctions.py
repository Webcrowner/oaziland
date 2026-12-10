"""Marketplace live auctions: creation, atomic bidding, anti-sniping, expiry, and deals feed integration."""
import pytest
from datetime import timedelta
from django.utils import timezone

from marketplace.auctions import close_expired_auctions
from marketplace.models import AuctionStatus, MarketplaceAuction
from marketplace.tests.test_marketplace_api import _auth_client, quarter  # noqa: F401
from marketplace.tests.test_marketplace_orders import deal, fee_policy  # noqa: F401

AUCTIONS = "/api/marketplace-auctions/"


@pytest.mark.django_db
def test_auction_bidding_anti_snipe_and_deals_feed(deal):
    seller, buyer, listing_id = deal
    seller_client, buyer_client = _auth_client(seller), _auth_client(buyer)
    ends_at = (timezone.now() + timedelta(seconds=30)).isoformat()

    # Non-owner cannot start an auction.
    assert buyer_client.post(AUCTIONS, {
        "listing_id": listing_id, "starting_bid_xaf": "10000", "min_increment_xaf": "500", "ends_at": ends_at,
    }, format="json").status_code == 400

    created = seller_client.post(AUCTIONS, {
        "listing_id": listing_id, "starting_bid_xaf": "10000", "min_increment_xaf": "500", "ends_at": ends_at,
    }, format="json")
    assert created.status_code == 201, created.data
    auction_id = created.data["id"]

    # Seller cannot bid on their own listing; bid below starting price is rejected.
    assert seller_client.post(f"{AUCTIONS}{auction_id}/bid/", {"amount_xaf": "10000"}, format="json").status_code == 400
    assert buyer_client.post(f"{AUCTIONS}{auction_id}/bid/", {"amount_xaf": "9000"}, format="json").status_code == 400

    # First valid bid at starting_bid_xaf triggers anti-snipe extension (ends_at was 30s away <= 60s).
    first = buyer_client.post(f"{AUCTIONS}{auction_id}/bid/", {"amount_xaf": "10000"}, format="json")
    assert first.status_code == 200, first.data
    assert first.data["auction"]["bid_count"] == 1
    assert first.data["auction"]["is_leading"] is True
    assert first.data["auction"]["minimum_next_bid_xaf"] == "10500.00"
    assert first.data["auction"]["ends_at"] > ends_at

    # Next bid below minimum increment (10200 < 10500) is rejected.
    assert buyer_client.post(f"{AUCTIONS}{auction_id}/bid/", {"amount_xaf": "10200"}, format="json").status_code == 400

    # Deals feed returns the live auction under deal_type=auction.
    feed = buyer_client.get("/api/marketplace-feed/?on_sale=1&ordering=ending_soon&deal_type=auction")
    assert feed.status_code == 200
    ids = [item["id"] for item in feed.data["results"]]
    assert str(listing_id) in ids


@pytest.mark.django_db
def test_close_expired_auctions_marks_winner_unpaid(deal):
    seller, buyer, listing_id = deal
    seller_client, buyer_client = _auth_client(seller), _auth_client(buyer)
    ends_at = (timezone.now() + timedelta(minutes=5)).isoformat()

    created = seller_client.post(AUCTIONS, {
        "listing_id": listing_id, "starting_bid_xaf": "5000", "min_increment_xaf": "500", "ends_at": ends_at,
    }, format="json")
    auction_id = created.data["id"]
    assert buyer_client.post(f"{AUCTIONS}{auction_id}/bid/", {"amount_xaf": "6000"}, format="json").status_code == 200

    # Fast-forward past ends_at and run the closer.
    MarketplaceAuction.objects.filter(pk=auction_id).update(ends_at=timezone.now() - timedelta(seconds=5))
    closed = close_expired_auctions()
    assert closed == 1

    auction = MarketplaceAuction.objects.get(pk=auction_id)
    assert auction.status == AuctionStatus.WON_UNPAID
    assert auction.pay_by is not None

    # Regular offers are blocked while an auction is WON_UNPAID.
    assert buyer_client.post("/api/marketplace-offers/", {
        "category": "warehouses", "listing_id": listing_id, "amount_xaf": "5500",
    }, format="json").status_code == 400

    # Non-winner cannot checkout the won auction; winner can.
    assert seller_client.post(f"{AUCTIONS}{auction_id}/checkout/", {"phone_number": "+237699400001"}, format="json").status_code == 400
    paid = buyer_client.post(f"{AUCTIONS}{auction_id}/checkout/", {"phone_number": "+237699400002"}, format="json")
    assert paid.status_code == 201, paid.data
    assert paid.data["amount_xaf"] == "6000.00"
