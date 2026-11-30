"""
Paid "featured" boosts for job postings. For the days bought, the job shows a Featured badge and comes first on the
job board. Prices are the admin-editable BoostPricingTier rows for the JOB_FEATURED placement; the poster pays from
their Oaziland wallet or by Mobile Money, and each purchase is also recorded as an AdCampaign so it shows up with the
platform's other ad revenue. Mirrors marketplace/boosts.py, whose wallet charge and error type it reuses.
"""
from datetime import timedelta

from marketplace.boosts import BoostError, _pay_from_wallet

FEATURE_UNITS = {"DAILY": 30, "MONTHLY": 3}  # unit -> most units in one purchase


def feature_options() -> list[dict]:
    """The featuring units on sale right now with their unit price, for the "Feature this job" dialog."""
    from monetization.models import AdPlacement, BoostPricingTier
    tiers = BoostPricingTier.objects.filter(placement=AdPlacement.JOB_FEATURED, duration_unit__in=FEATURE_UNITS)
    return [
        {"duration_unit": t.duration_unit, "unit_price_xaf": str(t.price_xaf), "max_quantity": FEATURE_UNITS[t.duration_unit]}
        for t in sorted(tiers, key=lambda t: list(FEATURE_UNITS).index(t.duration_unit))
    ]


def feature_job(*, job, user, duration_unit: str, quantity: int, pay_with: str, phone_number: str = "", payment_gateway=None):
    """Charges for the boost, then extends the job's featured period (one bought while another is running adds on
    after it). Returns (job, price)."""
    from django.db import transaction as db_transaction
    from django.utils import timezone
    from monetization.models import (
        AdCampaign, AdPlacement, BoostedContent, BOOST_DURATION_TIMEDELTA, PlatformFeePolicy, TransactionCategory,
    )
    from monetization.services import get_boost_price, purchase_campaign_boost
    from .models import JobPosting
    from .services import job_is_open

    if job.posted_by_id != user.id:
        raise BoostError("Only the job's poster can feature it.")
    if not job_is_open(job):
        raise BoostError("Only an open job can be featured. Reopen it first.")
    if duration_unit not in FEATURE_UNITS or not 1 <= quantity <= FEATURE_UNITS[duration_unit]:
        raise BoostError("Choose a valid length.")
    try:
        price = get_boost_price(placement=AdPlacement.JOB_FEATURED, duration_unit=duration_unit, duration_quantity=quantity)
    except ValueError as e:
        raise BoostError(str(e))
    if pay_with == "MOMO" and not phone_number.strip():
        raise BoostError("Enter the Mobile Money number to charge.")
    if pay_with not in ("WALLET", "MOMO"):
        raise BoostError("Choose how to pay.")

    now = timezone.now()
    length = timedelta(**BOOST_DURATION_TIMEDELTA[duration_unit]) * quantity
    # One transaction for charge + campaign + featured period; the locked row stops two concurrent purchases from
    # losing one extension.
    with db_transaction.atomic():
        locked = JobPosting.objects.select_for_update().only("pk", "featured_until").get(pk=job.pk)
        if pay_with == "WALLET":
            _pay_from_wallet(user, price, f"Featured job: {job.title}"[:255])
            fee = PlatformFeePolicy.fee_for(TransactionCategory.AD_SPEND, price)
            campaign = AdCampaign.objects.create(
                owner=user, placement=AdPlacement.JOB_FEATURED, duration_unit=duration_unit, duration_quantity=quantity,
                budget_xaf=price - fee, starts_at=now, ends_at=now + length,
            )
            campaign.launch()
            BoostedContent.objects.create(campaign=campaign, listing_id=job.pk)
        else:
            try:
                purchase_campaign_boost(
                    owner=user, placement=AdPlacement.JOB_FEATURED, duration_unit=duration_unit, duration_quantity=quantity,
                    payment_gateway=payment_gateway, phone_number=phone_number.strip(), target_listing_id=job.pk,
                )
            except ValueError as e:
                raise BoostError(str(e))
        start = locked.featured_until if locked.featured_until and locked.featured_until > now else now
        JobPosting.objects.filter(pk=job.pk).update(featured_until=start + length)
    job.featured_until = start + length
    return job, price
