from datetime import timedelta
from decimal import Decimal
from django.db import transaction
from django.utils import timezone

from .models import AuctionStatus, AvailabilityStatus, MarketplaceAuction, MarketplaceBid

PAY_WINDOW_HOURS = 24
ANTI_SNIPE_EXTEND_SECONDS = 120


class AuctionError(Exception):
    pass


def _notify_user(user_id, title: str, body: str, metadata: dict | None = None):
    if not user_id:
        return
    try:
        from notifications.services import send_notification
        send_notification(user_id=user_id, title=title, body=body, metadata=metadata or {})
    except Exception:
        # Notifications must never block bidding or auction settlement.
        pass


def create_auction(
    *,
    listing,
    seller,
    starting_bid_xaf: Decimal,
    ends_at,
    starts_at=None,
    min_increment_xaf: Decimal = Decimal("500"),
    reserve_price_xaf: Decimal | None = None,
    anti_snipe_seconds: int = 60,
) -> MarketplaceAuction:
    if listing.lister_user_id != seller.id:
        raise AuctionError("Only the listing owner can start an auction.")
    if listing.availability_status != AvailabilityStatus.AVAILABLE or listing.removed_by_moderation:
        raise AuctionError("Only an available listing can be put up for auction.")
    if hasattr(listing, "auction"):
        raise AuctionError("This listing already has an auction.")
    now = timezone.now()
    starts_at = starts_at or now
    if ends_at <= starts_at or ends_at <= now:
        raise AuctionError("Auction end time must be in the future.")
    if starting_bid_xaf <= 0 or min_increment_xaf <= 0:
        raise AuctionError("Starting bid and minimum increment must be positive.")
    if reserve_price_xaf is not None and reserve_price_xaf < starting_bid_xaf:
        raise AuctionError("Reserve price cannot be lower than the starting bid.")

    status = AuctionStatus.LIVE if starts_at <= now else AuctionStatus.SCHEDULED
    return MarketplaceAuction.objects.create(
        listing=listing,
        starting_bid_xaf=starting_bid_xaf,
        reserve_price_xaf=reserve_price_xaf,
        min_increment_xaf=min_increment_xaf,
        starts_at=starts_at,
        ends_at=ends_at,
        anti_snipe_seconds=anti_snipe_seconds,
        status=status,
    )


def place_bid(*, auction_id, bidder, amount_xaf: Decimal) -> tuple[MarketplaceAuction, MarketplaceBid]:
    """Atomically place a bid on a live auction, enforcing minimum increments and anti-snipe extension."""
    now = timezone.now()
    previous_bidder_id = None

    with transaction.atomic():
        auction = (
            MarketplaceAuction.objects
            .select_for_update()
            .select_related("listing")
            .filter(id=auction_id)
            .first()
        )
        if not auction:
            raise AuctionError("Auction not found.")
        if auction.status == AuctionStatus.SCHEDULED and auction.starts_at <= now:
            auction.status = AuctionStatus.LIVE
        if auction.status != AuctionStatus.LIVE:
            raise AuctionError("This auction is not open for bidding.")
        if now < auction.starts_at:
            raise AuctionError("This auction has not started yet.")
        if now >= auction.ends_at:
            raise AuctionError("This auction has already ended.")
        if auction.listing.lister_user_id == bidder.id:
            raise AuctionError("You cannot bid on your own listing.")
        if auction.listing.availability_status != AvailabilityStatus.AVAILABLE or auction.listing.removed_by_moderation:
            raise AuctionError("This listing is no longer available.")

        min_required = auction.minimum_next_bid_xaf()
        if amount_xaf < min_required:
            raise AuctionError(f"Bid must be at least {min_required:,.0f} XAF.")

        if auction.highest_bidder_id and auction.highest_bidder_id != bidder.id:
            previous_bidder_id = auction.highest_bidder_id

        bid = MarketplaceBid.objects.create(
            auction=auction,
            bidder=bidder,
            amount_xaf=amount_xaf,
        )
        auction.highest_bid_xaf = amount_xaf
        auction.highest_bidder = bidder
        auction.bid_count = auction.bid_count + 1

        # Anti-sniping: extend closing time when a bid lands in the final seconds.
        if auction.anti_snipe_seconds and (auction.ends_at - now).total_seconds() <= auction.anti_snipe_seconds:
            auction.ends_at = auction.ends_at + timedelta(seconds=ANTI_SNIPE_EXTEND_SECONDS)

        auction.save(update_fields=["highest_bid_xaf", "highest_bidder", "bid_count", "ends_at", "status"])

    if previous_bidder_id:
        _notify_user(
            previous_bidder_id,
            "You've been outbid",
            f"Someone placed a higher bid of {amount_xaf:,.0f} XAF on {auction.listing.title}.",
            {"listing_id": str(auction.listing_id), "auction_id": str(auction.id)},
        )

    return auction, bid


def cancel_auction(*, auction: MarketplaceAuction, seller) -> MarketplaceAuction:
    if auction.listing.lister_user_id != seller.id:
        raise AuctionError("Only the seller can cancel this auction.")
    if auction.bid_count > 0:
        raise AuctionError("Cannot cancel an auction that already has bids.")
    if auction.status not in (AuctionStatus.SCHEDULED, AuctionStatus.LIVE):
        raise AuctionError("Only scheduled or live auctions can be cancelled.")
    auction.status = AuctionStatus.CANCELLED
    auction.save(update_fields=["status"])
    return auction


def close_expired_auctions(*, now=None) -> int:
    """Close any LIVE auctions whose ends_at has passed. Returns the number of auctions closed."""
    now = now or timezone.now()
    closed = 0
    # Activate scheduled auctions that reached starts_at.
    MarketplaceAuction.objects.filter(
        status=AuctionStatus.SCHEDULED, starts_at__lte=now, ends_at__gt=now,
    ).update(status=AuctionStatus.LIVE)

    expired_ids = list(
        MarketplaceAuction.objects.filter(status=AuctionStatus.LIVE, ends_at__lte=now).values_list("id", flat=True)
    )
    for auction_id in expired_ids:
        with transaction.atomic():
            auction = (
                MarketplaceAuction.objects
                .select_for_update()
                .select_related("listing")
                .filter(id=auction_id, status=AuctionStatus.LIVE, ends_at__lte=now)
                .first()
            )
            if not auction:
                continue
            met_reserve = auction.highest_bidder_id is not None and (
                auction.reserve_price_xaf is None or auction.highest_bid_xaf >= auction.reserve_price_xaf
            )
            if met_reserve:
                auction.status = AuctionStatus.WON_UNPAID
                auction.pay_by = now + timedelta(hours=PAY_WINDOW_HOURS)
                auction.save(update_fields=["status", "pay_by"])
            else:
                auction.status = AuctionStatus.ENDED
                auction.save(update_fields=["status"])
            closed += 1
        if met_reserve:
            _notify_user(
                auction.highest_bidder_id,
                "You won the auction!",
                f"You won {auction.listing.title} for {auction.highest_bid_xaf:,.0f} XAF. Please complete payment within {PAY_WINDOW_HOURS}h.",
                {"listing_id": str(auction.listing_id), "auction_id": str(auction.id)},
            )
    # Expire WON_UNPAID auctions whose pay_by deadline has passed without an order.
    MarketplaceAuction.objects.filter(
        status=AuctionStatus.WON_UNPAID, pay_by__lte=now, order__isnull=True,
    ).update(status=AuctionStatus.ENDED)

    return closed


def checkout_auction(*, auction_id, buyer, lock_client, payment_gateway, phone_number: str = "", delivery: dict | None = None):
    """Create a MarketplaceOrder for the winning bidder of a WON_UNPAID auction."""
    from .services import place_order, OrderError

    now = timezone.now()
    with transaction.atomic():
        auction = (
            MarketplaceAuction.objects
            .select_for_update()
            .select_related("listing")
            .filter(id=auction_id)
            .first()
        )
        if not auction:
            raise AuctionError("Auction not found.")
        if auction.status != AuctionStatus.WON_UNPAID:
            raise AuctionError("This auction is not awaiting winner payment.")
        if auction.highest_bidder_id != buyer.id:
            raise AuctionError("Only the winning bidder can pay for this auction.")
        if auction.pay_by and auction.pay_by <= now:
            auction.status = AuctionStatus.ENDED
            auction.save(update_fields=["status"])
            raise AuctionError("The payment window for this auction has expired.")
        if auction.order_id is not None:
            return auction.order

    try:
        order = place_order(
            listing=auction.listing,
            buyer=buyer,
            lock_client=lock_client,
            payment_gateway=payment_gateway,
            phone_number=phone_number,
            delivery=delivery,
            quantity=1,
            auction=auction,
        )
    except OrderError as e:
        raise AuctionError(str(e))

    update_fields = ["order"]
    if order.status == "PAID":
        auction.status = AuctionStatus.SETTLED
        update_fields.append("status")
    auction.order = order
    auction.save(update_fields=update_fields)
    return order
