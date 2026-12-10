"""
marketplace — expanded listings beyond real estate: warehouses, stores,
businesses, and cars (for sale or rent), plus ride bookings. A separate
hierarchy from property.PropertyAsset (a car or a business-for-sale
isn't real estate), but reusing the SAME design patterns already
established: polymorphic ownership (student_hostels.OwnerProfile,
reused rather than duplicated), a generic composed condition object
(mirroring property.VerificationBadge's genericity), and transactions
settling through the existing Booking/PaymentEscrow rather than a
parallel payment system.
"""
import uuid
from django.conf import settings
from django.db import models
from django.utils import timezone


class ListerRole(models.TextChoices):
    """WHO actually posted the listing — distinct from WHO OWNS it
    (OwnerProfile). A tenant with sublet rights can list a property they
    don't own; an agency can list on behalf of an owner they represent."""
    OWNER = "OWNER", "Owner"
    TENANT_SUBLET = "TENANT_SUBLET", "Tenant (Sublet Rights)"
    AGENT = "AGENT", "Agent"
    AGENCY = "AGENCY", "Agency"
    PLATFORM = "PLATFORM", "Oaziland (official)"


class PriceBasis(models.TextChoices):
    SALE = "SALE", "Sale"
    RENT_NIGHTLY = "RENT_NIGHTLY", "Rent — Nightly"
    RENT_WEEKLY = "RENT_WEEKLY", "Rent — Weekly"
    RENT_MONTHLY = "RENT_MONTHLY", "Rent — Monthly"
    RENT_ANNUAL = "RENT_ANNUAL", "Rent — Annual"
    PER_TRIP = "PER_TRIP", "Per Trip"


class AvailabilityStatus(models.TextChoices):
    AVAILABLE = "AVAILABLE", "Available"
    UNDER_OFFER = "UNDER_OFFER", "Under Offer"
    UNAVAILABLE = "UNAVAILABLE", "Unavailable"


class MarketplaceListingBase(models.Model):
    """The shared concrete base every category extends via multi-table
    inheritance — the SAME pattern property.PropertyAsset already uses
    for House/Land/Shop/etc. Every category shares owner, lister, price,
    location, and availability; each subclass adds only what's genuinely
    category-specific."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey("student_hostels.OwnerProfile", on_delete=models.PROTECT, related_name="marketplace_listings")
    lister_user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="marketplace_listings_posted")
    lister_role = models.CharField(max_length=20, choices=ListerRole.choices)
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    price_basis = models.CharField(max_length=15, choices=PriceBasis.choices)
    price_xaf = models.DecimalField(max_digits=14, decimal_places=2)
    # Refundable security deposit for rentals, held separately from the rent and returned when the rental ends.
    security_deposit_xaf = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    quarter = models.ForeignKey("geo.Quarter", on_delete=models.SET_NULL, null=True, blank=True)
    latitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    longitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    availability_status = models.CharField(max_length=15, choices=AvailabilityStatus.choices, default=AvailabilityStatus.AVAILABLE)
    # Set when an admin confirms a report; the lister cannot make the listing available again.
    removed_by_moderation = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    # Listings drop off the marketplace LISTING_LIFETIME_DAYS after their last renewal, like Jiji or Leboncoin ads,
    # so buyers don't keep finding things that were sold long ago. The lister renews with one tap.
    renewed_at = models.DateTimeField(default=timezone.now)
    expiry_reminded_at = models.DateTimeField(null=True, blank=True)
    # Detail-page views by people other than the lister (at most one per viewer per day).
    view_count = models.PositiveIntegerField(default=0)
    # Buyers may propose a lower price (the lister can switch this off).
    allow_offers = models.BooleanField(default=True)
    # A paid "TOP" boost: shown first, with a badge, until this moment (see marketplace/boosts.py).
    boosted_until = models.DateTimeField(null=True, blank=True)
    # A flash sale (goods only): between sale_starts_at and sale_ends_at buyers pay sale_price_xaf instead of price_xaf.
    sale_price_xaf = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    sale_starts_at = models.DateTimeField(null=True, blank=True)
    sale_ends_at = models.DateTimeField(null=True, blank=True)

    def on_sale(self, now=None) -> bool:
        now = now or timezone.now()
        return bool(
            self.sale_price_xaf is not None and self.sale_ends_at and self.sale_ends_at > now
            and (self.sale_starts_at is None or self.sale_starts_at <= now)
        )

    def current_price_xaf(self, now=None):
        """What a buyer pays for one unit right now: the sale price while a flash sale runs, else the listed price."""
        return self.sale_price_xaf if self.on_sale(now) else self.price_xaf

    class Meta:
        db_table = "marketplace_listings"
        indexes = [
            models.Index(fields=["availability_status", "quarter"]),
            # Public browsing: live listings, newest / recently renewed first; TOP boosts first.
            models.Index(fields=["availability_status", "removed_by_moderation", "-renewed_at"], name="idx_mkt_listing_live_renewed"),
            models.Index(fields=["availability_status", "-created_at"], name="idx_mkt_listing_live_created"),
            models.Index(fields=["boosted_until"], name="idx_mkt_listing_boosted"),
        ]


class WarehouseListing(MarketplaceListingBase):
    size_sqm = models.DecimalField(max_digits=10, decimal_places=2)

    class Meta:
        db_table = "warehouse_listings"


class StoreListing(MarketplaceListingBase):
    size_sqm = models.DecimalField(max_digits=10, decimal_places=2)
    frontage_meters = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)

    class Meta:
        db_table = "store_listings"


class BusinessListing(MarketplaceListingBase):
    """A going concern — includes_goodwill/includes_inventory as
    explicit flags per the spec, since whether these are part of the
    sale materially changes what's actually being sold."""
    size_sqm = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    seating_capacity = models.PositiveIntegerField(null=True, blank=True)
    includes_goodwill = models.BooleanField(default=False)
    includes_inventory = models.BooleanField(default=False)
    annual_revenue_xaf = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)

    class Meta:
        db_table = "business_listings"


class CarBodyType(models.TextChoices):
    SEDAN = "SEDAN", "Sedan"
    HATCHBACK = "HATCHBACK", "Hatchback"
    SUV = "SUV", "SUV / 4x4"
    PICKUP = "PICKUP", "Pick-up"
    WAGON = "WAGON", "Station wagon"
    COUPE = "COUPE", "Coupe"
    CONVERTIBLE = "CONVERTIBLE", "Convertible"
    VAN = "VAN", "Van"
    MINIBUS = "MINIBUS", "Minibus"
    BUS = "BUS", "Bus"
    TRUCK = "TRUCK", "Truck"
    OTHER = "OTHER", "Other"


class FuelType(models.TextChoices):
    PETROL = "PETROL", "Petrol"
    DIESEL = "DIESEL", "Diesel"
    HYBRID = "HYBRID", "Hybrid"
    ELECTRIC = "ELECTRIC", "Electric"
    GAS = "GAS", "Gas (LPG)"


class Transmission(models.TextChoices):
    MANUAL = "MANUAL", "Manual"
    AUTOMATIC = "AUTOMATIC", "Automatic"


class Drivetrain(models.TextChoices):
    FWD = "FWD", "Front-wheel drive"
    RWD = "RWD", "Rear-wheel drive"
    AWD = "AWD", "All-wheel drive"
    FOUR_WD = "4WD", "4x4"


class VehicleCondition(models.TextChoices):
    """How the car reached the seller — in Cameroon a car 'venant' (just imported, foreign used) sells very
    differently from one already driven locally."""
    NEW = "NEW", "New"
    FOREIGN_USED = "FOREIGN_USED", "Foreign used"
    LOCALLY_USED = "LOCALLY_USED", "Locally used"


class DriverOption(models.TextChoices):
    SELF_DRIVE = "SELF_DRIVE", "Self-drive only"
    WITH_DRIVER = "WITH_DRIVER", "With driver only"
    EITHER = "EITHER", "Self-drive or with driver"


class FuelPolicy(models.TextChoices):
    SAME_LEVEL = "SAME_LEVEL", "Return with the same fuel level"
    FULL_TO_FULL = "FULL_TO_FULL", "Full to full"
    INCLUDED = "INCLUDED", "Fuel included"


CAR_FEATURES = (
    "AIR_CONDITIONING", "BLUETOOTH", "REVERSE_CAMERA", "PARKING_SENSORS", "NAVIGATION", "LEATHER_SEATS",
    "SUNROOF", "CRUISE_CONTROL", "KEYLESS_ENTRY", "ALLOY_WHEELS", "POWER_WINDOWS", "THIRD_ROW_SEATS",
    "TOW_HITCH", "ROOF_RACK", "CHILD_SEAT", "USB_CHARGER",
)


class CarListing(MarketplaceListingBase):
    """For sale OR for rent — price_basis (inherited) distinguishes these; the car's own specs live in the
    composed VehicleSpec below. A rental car is priced per day (price_basis RENT_NIGHTLY) and booked for chosen
    dates, so the rental terms below only apply when it is for rent."""
    price_negotiable = models.BooleanField(default=False)
    driver_option = models.CharField(max_length=12, choices=DriverOption.choices, default=DriverOption.SELF_DRIVE)
    driver_fee_per_day_xaf = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    weekly_discount_pct = models.PositiveSmallIntegerField(default=0)
    monthly_discount_pct = models.PositiveSmallIntegerField(default=0)
    min_rental_days = models.PositiveSmallIntegerField(default=1)
    max_rental_days = models.PositiveSmallIntegerField(null=True, blank=True)
    # Blank means unlimited kilometres.
    daily_km_limit = models.PositiveIntegerField(null=True, blank=True)
    extra_km_fee_xaf = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    fuel_policy = models.CharField(max_length=15, choices=FuelPolicy.choices, blank=True)
    min_driver_age = models.PositiveSmallIntegerField(null=True, blank=True)
    min_licence_years = models.PositiveSmallIntegerField(null=True, blank=True)
    insurance_included = models.BooleanField(default=False)
    delivery_available = models.BooleanField(default=False)
    delivery_fee_xaf = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    out_of_town_allowed = models.BooleanField(default=True)
    # Off: each booking is a request the owner accepts or declines (the payment waits in escrow meanwhile).
    instant_book = models.BooleanField(default=True)

    class Meta:
        db_table = "car_listings"


class CarBlockedPeriod(models.Model):
    """Days the owner keeps a rental car off the calendar (servicing, personal use). Like a booking, the period
    runs from starts_on up to but not including ends_on."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    car = models.ForeignKey(CarListing, on_delete=models.CASCADE, related_name="blocked_periods")
    starts_on = models.DateField()
    ends_on = models.DateField()
    note = models.CharField(max_length=120, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "car_blocked_periods"
        ordering = ["starts_on"]


class GoodsCategory(models.TextChoices):
    ELECTRONICS = "ELECTRONICS", "Electronics"
    PHONES = "PHONES", "Phones & Tablets"
    FASHION = "FASHION", "Fashion & Beauty"
    HOME = "HOME", "Home & Furniture"
    APPLIANCES = "APPLIANCES", "Appliances"
    FOOD = "FOOD", "Food & Farm Produce"
    BUILDING = "BUILDING", "Building Materials"
    TOOLS = "TOOLS", "Tools & Machinery"
    VEHICLE_PARTS = "VEHICLE_PARTS", "Vehicle Parts"
    BABY = "BABY", "Baby & Kids"
    SPORTS = "SPORTS", "Sports & Leisure"
    OTHER = "OTHER", "Other"


class GoodsCondition(models.TextChoices):
    NEW = "NEW", "New"
    LIKE_NEW = "LIKE_NEW", "Like new"
    USED = "USED", "Used"


class GoodsListing(MarketplaceListingBase):
    """An everyday item for sale — a phone, a sofa, a sack of rice. Always a sale (never a rental), so the
    price basis is fixed by the serializer; the item's own details are the category, condition and quantity (units in
    stock: each paid order takes its units, and the listing is sold out at 0),
    plus category-specific attributes (a phone's storage, a dress's size…) checked by goods_attributes.py.

    How the buyer gets it: any mix of pickup, delivery by the seller (for a fee, to the areas they name) and
    shipping by courier or bus agency (for a fee). The buyer picks one at checkout and the fee is paid into
    escrow with the price."""
    item_category = models.CharField(max_length=20, choices=GoodsCategory.choices, default=GoodsCategory.OTHER)
    condition = models.CharField(max_length=10, choices=GoodsCondition.choices, default=GoodsCondition.USED)
    quantity = models.PositiveIntegerField(default=1)
    attributes = models.JSONField(default=dict, blank=True)
    pickup_available = models.BooleanField(default=True)
    seller_delivery = models.BooleanField(default=False)
    seller_delivery_fee_xaf = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    seller_delivery_areas = models.CharField(max_length=200, blank=True)
    courier_shipping = models.BooleanField(default=False)
    courier_fee_xaf = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    courier_note = models.CharField(max_length=200, blank=True)
    # The "was" price shown struck through next to the price (display only, must be above the price).
    compare_at_price_xaf = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)

    class Meta:
        db_table = "goods_listings"

    def live_variants(self) -> list:
        """The variants buyers can choose from (uses the prefetch when the list was loaded with one)."""
        return [v for v in self.variants.all() if v.is_active]

    def has_variants(self) -> bool:
        return bool(self.live_variants())


class GoodsVariant(models.Model):
    """One purchasable version of a goods listing (Red / XL): its own stock, optional price difference and SKU.
    While a listing has live variants its quantity is the sum of their stock, so the sold-out and browse logic keep
    working unchanged; every sale takes units from both."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    listing = models.ForeignKey(GoodsListing, on_delete=models.CASCADE, related_name="variants")
    options = models.JSONField(default=dict, blank=True)
    label = models.CharField(max_length=120)
    sku = models.CharField(max_length=40, blank=True)
    # Added to the listing's current price (flash sales included); may be negative for a cheaper version.
    price_delta_xaf = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    quantity = models.PositiveIntegerField(default=0)
    photo_url = models.URLField(max_length=500, blank=True)
    position = models.PositiveSmallIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "goods_variants"
        ordering = ["position", "label"]
        constraints = [models.UniqueConstraint(fields=["listing", "label"], name="uq_goods_variant_label")]

    def unit_price_xaf(self, now=None):
        return self.listing.current_price_xaf(now) + self.price_delta_xaf


class DeliveryMethod(models.TextChoices):
    PICKUP = "PICKUP", "Pickup"
    SELLER = "SELLER", "Seller delivers"
    COURIER = "COURIER", "Courier / agency"


class OfferStatus(models.TextChoices):
    PENDING = "PENDING", "Waiting for the seller"
    COUNTERED = "COUNTERED", "Seller made a counter-offer"
    ACCEPTED = "ACCEPTED", "Accepted, waiting for payment"
    PAID = "PAID", "Paid"
    DECLINED = "DECLINED", "Declined"
    WITHDRAWN = "WITHDRAWN", "Withdrawn"
    EXPIRED = "EXPIRED", "Expired"


class MarketplaceOffer(models.Model):
    """A buyer's price proposal on a listing, like "Make offer" on Leboncoin or Facebook Marketplace. The seller
    accepts, declines or counters; once a price is agreed the buyer has a short window to pay exactly that price
    through escrow, and meanwhile nobody else can buy the item. For rentals the price is per rental period (per
    day for a car rented by the day)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    listing = models.ForeignKey(MarketplaceListingBase, on_delete=models.CASCADE, related_name="offers")
    buyer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="marketplace_offers")
    amount_xaf = models.DecimalField(max_digits=14, decimal_places=2)
    counter_amount_xaf = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    message = models.CharField(max_length=500, blank=True)
    status = models.CharField(max_length=10, choices=OfferStatus.choices, default=OfferStatus.PENDING)
    created_at = models.DateTimeField(auto_now_add=True)
    responded_at = models.DateTimeField(null=True, blank=True)
    accepted_at = models.DateTimeField(null=True, blank=True)
    # Set on acceptance: the buyer must pay before this, or the offer expires and the item is free again.
    pay_by = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "marketplace_offers"
        ordering = ["-created_at"]
        indexes = [
            models.Index(fields=["listing", "status"]),
            # The expiry sweep scans open offers by status.
            models.Index(fields=["status", "pay_by"], name="idx_mkt_offer_status_payby"),
        ]

    @property
    def agreed_amount_xaf(self):
        return self.counter_amount_xaf if self.counter_amount_xaf is not None else self.amount_xaf


class VehicleSpec(models.Model):
    """A composed value object, not inherited — per the spec's explicit
    instruction. Kept as its own table (not flat fields on CarListing)
    so the same VehicleSpec shape could later be reused elsewhere (e.g.
    a RideBooking's vehicle) without duplicating the field list."""
    car_listing = models.OneToOneField(CarListing, on_delete=models.CASCADE, related_name="vehicle_spec")
    make = models.CharField(max_length=100)
    model = models.CharField(max_length=100)
    year = models.PositiveSmallIntegerField()
    mileage_km = models.PositiveIntegerField(null=True, blank=True)
    engine_size_cc = models.PositiveIntegerField(null=True, blank=True)
    trim = models.CharField(max_length=60, blank=True)
    body_type = models.CharField(max_length=12, choices=CarBodyType.choices, blank=True)
    fuel_type = models.CharField(max_length=10, choices=FuelType.choices, blank=True)
    transmission = models.CharField(max_length=10, choices=Transmission.choices, blank=True)
    drivetrain = models.CharField(max_length=5, choices=Drivetrain.choices, blank=True)
    exterior_color = models.CharField(max_length=30, blank=True)
    interior_color = models.CharField(max_length=30, blank=True)
    doors = models.PositiveSmallIntegerField(null=True, blank=True)
    seats = models.PositiveSmallIntegerField(null=True, blank=True)
    vehicle_condition = models.CharField(max_length=15, choices=VehicleCondition.choices, blank=True)
    # Paperwork buyers in Cameroon ask about first: customs cleared (dédouané) and the carte grise in the seller's name.
    customs_cleared = models.BooleanField(null=True, blank=True)
    registration_in_seller_name = models.BooleanField(null=True, blank=True)
    previous_owners = models.PositiveSmallIntegerField(null=True, blank=True)
    accident_free = models.BooleanField(null=True, blank=True)
    service_history = models.BooleanField(null=True, blank=True)
    features = models.JSONField(default=list, blank=True)
    # Chassis number (VIN). Only its last 6 characters are ever shown to anyone but the lister.
    vin = models.CharField(max_length=17, blank=True)

    class Meta:
        db_table = "vehicle_specs"


class MarketplaceMedia(models.Model):
    class MediaType(models.TextChoices):
        PHOTO = "PHOTO", "Photo"
        VIDEO = "VIDEO", "Video"

    listing = models.ForeignKey(MarketplaceListingBase, on_delete=models.CASCADE, related_name="media")
    media_type = models.CharField(max_length=10, choices=MediaType.choices)
    file_url = models.URLField()
    order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        db_table = "marketplace_media"
        ordering = ["order"]


class ListingCondition(models.Model):
    """A flexible, OPTIONAL condition set attachable to ANY listing
    (marketplace OR the existing property.Listing) — structured key-
    value pairs for filtering (min_lease_months, deposit_required,
    pet_policy, mileage_cap_km, driver_required, insurance_required,
    viewing_appointment_only, no_subletting) plus a free-text clause.

    WHY a generic (content_type, id) reference instead of a FK per
    listing type: this needs to attach to property.Listing AND every
    marketplace subclass alike — a separate FK field per type would mean
    a schema change every time a new listing category is added, exactly
    the problem the catalogue's generic Amenity pattern also avoids."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    target_content_type = models.CharField(max_length=50)  # e.g. "marketplace.WarehouseListing"
    target_id = models.UUIDField()
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True)
    structured_conditions = models.JSONField(default=dict)
    free_text_clause = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "listing_conditions"
        indexes = [models.Index(fields=["target_content_type", "target_id"])]


class MarketplaceOrderStatus(models.TextChoices):
    PAYMENT_PENDING = "PAYMENT_PENDING", "Payment pending"
    PAID = "PAID", "Paid into escrow"
    HANDED_OVER = "HANDED_OVER", "Handed over"
    COMPLETED = "COMPLETED", "Completed"
    CANCELLED = "CANCELLED", "Cancelled"
    DISPUTED = "DISPUTED", "Disputed"


class ShipmentStatus(models.TextChoices):
    IN_TRANSIT = "IN_TRANSIT", "On its way"
    OUT_FOR_DELIVERY = "OUT_FOR_DELIVERY", "Out for delivery"
    DELIVERED = "DELIVERED", "Delivered"


class DepositStatus(models.TextChoices):
    NONE = "NONE", "No deposit"
    HELD = "HELD", "Held"
    CLAIMED = "CLAIMED", "Claimed by the seller"
    RETURNED = "RETURNED", "Returned to the renter"
    FORFEITED = "FORFEITED", "Paid to the seller"
    SPLIT = "SPLIT", "Split between the seller and the renter"


class MarketplaceOrder(models.Model):
    """A buyer's purchase (or first rental period) of one marketplace listing. The money sits in the
    shared PaymentEscrow until the buyer confirms they got what they paid for, so neither side has to
    trust the other. Settles through the same Booking/escrow machinery as every other transaction.

    A rental with a security deposit is paid in one charge, then split on confirmation: the rent stays in
    `booking`'s escrow, and the deposit gets its own booking and escrow so it can be returned or paid to the
    seller independently of the rent."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    listing = models.ForeignKey(MarketplaceListingBase, on_delete=models.PROTECT, related_name="orders")
    buyer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="marketplace_orders")
    booking = models.OneToOneField("transactions.Booking", on_delete=models.PROTECT, related_name="marketplace_order")
    amount_xaf = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=15, choices=MarketplaceOrderStatus.choices, default=MarketplaceOrderStatus.PAYMENT_PENDING)
    handed_over_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    # Rentals only: the rental runs from the handover for one period of the listing's price basis.
    rental_starts_on = models.DateField(null=True, blank=True)
    rental_ends_on = models.DateField(null=True, blank=True)
    relisted_at = models.DateTimeField(null=True, blank=True)
    deposit_xaf = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    deposit_status = models.CharField(max_length=10, choices=DepositStatus.choices, default=DepositStatus.NONE)
    deposit_booking = models.OneToOneField(
        "transactions.Booking", on_delete=models.PROTECT, null=True, blank=True, related_name="marketplace_deposit_order",
    )
    deposit_settled_at = models.DateTimeField(null=True, blank=True)
    # Car rentals booked for chosen dates: the rental dates are fixed at booking and the listing stays on the
    # market for other dates instead of going under offer.
    booked_dates = models.BooleanField(default=False)
    rental_days = models.PositiveSmallIntegerField(null=True, blank=True)
    with_driver = models.BooleanField(default=False)
    delivery_requested = models.BooleanField(default=False)
    price_breakdown = models.JSONField(default=dict, blank=True)
    # A booking request on a car without instant booking: the owner must accept it before the handover.
    needs_approval = models.BooleanField(default=False)
    owner_approved_at = models.DateTimeField(null=True, blank=True)
    # Bought at a negotiated price.
    offer = models.ForeignKey("MarketplaceOffer", on_delete=models.SET_NULL, null=True, blank=True, related_name="orders")
    # Goods only: how the buyer gets the item. The fee is part of amount_xaf and goes to the seller with the price.
    delivery_method = models.CharField(max_length=10, choices=DeliveryMethod.choices, blank=True)
    # Goods: how many units the buyer ordered, and how many are still taken out of the listing's stock for this order
    # (put back, and set to 0, if the order is cancelled or refunded; kept once the sale completes).
    quantity = models.PositiveIntegerField(default=1)
    stock_taken = models.PositiveIntegerField(default=0)
    delivery_fee_xaf = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    delivery_address = models.CharField(max_length=300, blank=True)
    # A seller's coupon applied to this order: the discount comes off the item price (not delivery) and the seller bears it.
    coupon = models.ForeignKey("MarketplaceCoupon", on_delete=models.SET_NULL, null=True, blank=True, related_name="orders")
    discount_xaf = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    # Bought through the cart: all of one seller's items share one payment (charged on the lead order) and are then
    # split into one order and escrow per item.
    checkout = models.ForeignKey("MarketplaceCheckout", on_delete=models.SET_NULL, null=True, blank=True, related_name="orders")
    checkout_lead = models.BooleanField(default=False)
    # Goods with options: which version was bought (the label is kept in case the seller later renames or removes it).
    variant = models.ForeignKey("GoodsVariant", on_delete=models.SET_NULL, null=True, blank=True, related_name="orders")
    variant_label = models.CharField(max_length=120, blank=True)
    # Goods delivered by the seller or sent with a courier: where the parcel is. Blank until the seller posts the first update.
    courier_name = models.CharField(max_length=80, blank=True)
    tracking_number = models.CharField(max_length=60, blank=True)
    shipment_status = models.CharField(max_length=20, choices=ShipmentStatus.choices, blank=True)
    shipped_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    # A photo of the delivered parcel (a URL already produced by /api/media/upload/) and a free note ("left with the guard").
    delivery_proof_url = models.URLField(max_length=500, blank=True)
    delivery_note = models.CharField(max_length=300, blank=True)
    # The tracking timeline: [{"status", "note", "at"}], oldest first.
    shipment_events = models.JSONField(default=list, blank=True)

    class Meta:
        db_table = "marketplace_orders"
        ordering = ["-created_at"]
        indexes = [
            # Buyers' / sellers' order lists and the scheduled settlement sweep filter by status and these dates.
            models.Index(fields=["buyer", "-created_at"], name="idx_mkt_order_buyer_created"),
            models.Index(fields=["status", "created_at"], name="idx_mkt_order_status_created"),
            models.Index(fields=["status", "handed_over_at"], name="idx_mkt_order_status_handover"),
            models.Index(fields=["status", "rental_ends_on"], name="idx_mkt_order_status_rentend"),
        ]


class ReturnKind(models.TextChoices):
    REFUND = "REFUND", "Full refund"
    PARTIAL_REFUND = "PARTIAL_REFUND", "Partial refund"
    REPLACEMENT = "REPLACEMENT", "Replacement"


class ReturnReason(models.TextChoices):
    NOT_AS_DESCRIBED = "NOT_AS_DESCRIBED", "Not as described"
    DAMAGED = "DAMAGED", "Damaged or broken"
    WRONG_ITEM = "WRONG_ITEM", "Wrong item"
    MISSING_PARTS = "MISSING_PARTS", "Missing parts"
    NOT_WORKING = "NOT_WORKING", "Does not work"
    OTHER = "OTHER", "Other"


class ReturnStatus(models.TextChoices):
    REQUESTED = "REQUESTED", "Waiting for the seller"
    ACCEPTED = "ACCEPTED", "Accepted"
    REJECTED = "REJECTED", "Rejected by the seller"
    ESCALATED = "ESCALATED", "Sent to support"
    WITHDRAWN = "WITHDRAWN", "Withdrawn"
    CLOSED = "CLOSED", "Closed"


class MarketplaceReturnRequest(models.Model):
    """A buyer asking for a refund, a partial refund or a replacement while the payment is still held in escrow (after
    the handover, before they confirm). The seller accepts or rejects; a rejected or unanswered request can go to
    support as a dispute. While one is open the payment is not released automatically."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    order = models.ForeignKey(MarketplaceOrder, on_delete=models.CASCADE, related_name="return_requests")
    kind = models.CharField(max_length=15, choices=ReturnKind.choices)
    reason = models.CharField(max_length=20, choices=ReturnReason.choices)
    description = models.TextField()
    evidence_urls = models.JSONField(default=list, blank=True)
    # PARTIAL_REFUND only: what the buyer asks to get back.
    requested_amount_xaf = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=10, choices=ReturnStatus.choices, default=ReturnStatus.REQUESTED)
    seller_note = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    responded_at = models.DateTimeField(null=True, blank=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "marketplace_return_requests"
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["status", "created_at"], name="idx_mkt_return_status")]


class CouponKind(models.TextChoices):
    PERCENT = "PERCENT", "Percentage off"
    FIXED = "FIXED", "Fixed amount off"


class MarketplaceCoupon(models.Model):
    """A discount code a seller creates for their own shop. The discount comes off the price of the items in the order
    (never the delivery fee) and is paid by the seller: the buyer is simply charged less, and the platform fee is taken
    on what was charged."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    seller = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="marketplace_coupons")
    code = models.CharField(max_length=30)
    kind = models.CharField(max_length=8, choices=CouponKind.choices)
    value = models.DecimalField(max_digits=14, decimal_places=2)
    min_order_xaf = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    max_uses = models.PositiveIntegerField(null=True, blank=True)
    uses = models.PositiveIntegerField(default=0)
    starts_at = models.DateTimeField(null=True, blank=True)
    expires_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "marketplace_coupons"
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["seller", "code"], name="uq_mkt_coupon_seller_code")]


class MarketplaceCheckout(models.Model):
    """One cart checkout with one seller: a single payment covering several items (see marketplace/cart.py)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    buyer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="marketplace_checkouts")
    seller = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    total_xaf = models.DecimalField(max_digits=14, decimal_places=2)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "marketplace_checkouts"


class CartItem(models.Model):
    """A goods listing in a buyer's cart. Prices are never stored: the cart always shows what the listing costs now."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="marketplace_cart")
    listing = models.ForeignKey(GoodsListing, on_delete=models.CASCADE, related_name="cart_items")
    variant = models.ForeignKey(GoodsVariant, on_delete=models.CASCADE, null=True, blank=True, related_name="cart_items")
    quantity = models.PositiveIntegerField(default=1)
    added_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "marketplace_cart_items"
        ordering = ["added_at"]
        constraints = [
            models.UniqueConstraint(fields=["user", "listing"], condition=models.Q(variant__isnull=True), name="uq_mkt_cart_user_listing"),
            models.UniqueConstraint(fields=["user", "listing", "variant"], condition=models.Q(variant__isnull=False), name="uq_mkt_cart_user_listing_variant"),
        ]


class ShopProfile(models.Model):
    """The public face of a seller's shop: name, banner, policies, an announcement and vacation mode. Sellers without
    one still have a storefront, built from their name."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="shop_profile")
    name = models.CharField(max_length=80, blank=True)
    tagline = models.CharField(max_length=140, blank=True)
    description = models.TextField(blank=True, max_length=2000)
    logo_url = models.URLField(max_length=500, blank=True)
    banner_url = models.URLField(max_length=500, blank=True)
    shipping_policy = models.TextField(blank=True, max_length=1500)
    return_policy = models.TextField(blank=True, max_length=1500)
    announcement = models.CharField(max_length=200, blank=True)
    # Vacation mode hides the shop's listings from browsing and pauses buying, offers and carts until it is switched
    # off (or on_vacation_until passes).
    on_vacation = models.BooleanField(default=False)
    vacation_message = models.CharField(max_length=200, blank=True)
    vacation_until = models.DateField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "marketplace_shop_profiles"

    def vacation_active(self, today=None) -> bool:
        today = today or timezone.localdate()
        return self.on_vacation and (self.vacation_until is None or self.vacation_until >= today)


class RideStatus(models.TextChoices):
    REQUESTED = "REQUESTED", "Requested"
    ACCEPTED = "ACCEPTED", "Accepted"
    IN_PROGRESS = "IN_PROGRESS", "In Progress"
    COMPLETED = "COMPLETED", "Completed"
    CANCELLED = "CANCELLED", "Cancelled"


class RideCategory(models.TextChoices):
    """The real gap this closes: every ride previously used one
    single fare formula regardless of vehicle — no way to choose a
    cheaper moto-taxi over a car, or a comfort tier, the way Yango
    (the real ride-hailing app Cameroonians actually use day to day)
    already lets riders choose. VAN and TRUCK exist specifically for
    CARGO rides — see TransportType below — not for passenger trips."""
    MOTO = "MOTO", "Moto (motorcycle taxi)"
    STANDARD = "STANDARD", "Standard Car"
    COMFORT = "COMFORT", "Comfort"
    VAN = "VAN", "Van"
    TRUCK = "TRUCK", "Truck"


class LuggageSize(models.TextChoices):
    SMALL = "SMALL", "Small (backpack, handbag)"
    MEDIUM = "MEDIUM", "Medium (cabin suitcase)"
    LARGE = "LARGE", "Large (big suitcase, sack)"
    BULKY = "BULKY", "Bulky (several large items)"


class TransportType(models.TextChoices):
    """Per the founder's own explicit real-estate use case: Rides
    isn't only for moving people — a landlord or agent regularly
    needs to move building materials, furniture, or documents between
    properties, sometimes with no passenger involved at all. Modeled
    as a real, distinct request type rather than overloading
    cargo_description onto a passenger trip."""
    PASSENGER = "PASSENGER", "Passenger"
    CARGO = "CARGO", "Cargo / Building Materials"


class RideCancelReason(models.TextChoices):
    """Why a ride ended before it started. NO_DRIVER_FOUND is set by the system when a request expires."""
    CHANGED_PLANS = "CHANGED_PLANS", "Plans changed"
    WAITED_TOO_LONG = "WAITED_TOO_LONG", "Waited too long"
    DRIVER_ASKED_TO_CANCEL = "DRIVER_ASKED_TO_CANCEL", "Driver asked me to cancel"
    DRIVER_NOT_MOVING = "DRIVER_NOT_MOVING", "Driver isn't moving towards me"
    WRONG_PICKUP = "WRONG_PICKUP", "Wrong pickup or destination"
    FOUND_OTHER_TRANSPORT = "FOUND_OTHER_TRANSPORT", "Found other transport"
    OTHER = "OTHER", "Other"
    NO_DRIVER_FOUND = "NO_DRIVER_FOUND", "No driver accepted in time"
    # Set by the system when an accepted trip never gets going, or gets going and is never paid.
    TRIP_NEVER_STARTED = "TRIP_NEVER_STARTED", "The trip never started"
    TRIP_ABANDONED = "TRIP_ABANDONED", "The trip was never completed or paid"


class RideReleaseReason(models.TextChoices):
    """Why an assigned driver pulled out of an accepted ride."""
    RIDER_UNREACHABLE = "RIDER_UNREACHABLE", "Rider unreachable"
    PICKUP_TOO_FAR = "PICKUP_TOO_FAR", "Pickup is too far"
    VEHICLE_PROBLEM = "VEHICLE_PROBLEM", "Vehicle problem"
    LOAD_DOES_NOT_FIT = "LOAD_DOES_NOT_FIT", "Luggage or load won't fit"
    SAFETY_CONCERN = "SAFETY_CONCERN", "Safety concern"
    OTHER = "OTHER", "Other"


class DriverProfile(models.Model):
    """A real, admin-verified driver registration — the actual gap
    this closes: previously ANY signed-in user could accept a ride
    and become its driver, with no vetting at all. Mirrors the exact
    verified-by-default-False pattern just built for Hotel/Venue —
    only a verified driver can accept a real ride (see accept_ride())."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="driver_profile")
    license_number = models.CharField(max_length=50)
    is_verified = models.BooleanField(default=False)
    # Where the driver last reported being; online drivers only see open requests near them.
    is_online = models.BooleanField(default=False)
    last_latitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    last_longitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "driver_profiles"


class Vehicle(models.Model):
    """A real registered vehicle tied to a driver — accept_ride()
    requires the accepting driver to name one of their own registered
    vehicles, and that vehicle's category must genuinely match what
    the ride actually needs (a moto can't fulfill a cargo request that
    needs a van or truck)."""
    driver = models.ForeignKey(DriverProfile, on_delete=models.CASCADE, related_name="vehicles")
    vehicle_category = models.CharField(max_length=10, choices=RideCategory.choices)
    make = models.CharField(max_length=50)
    model = models.CharField(max_length=50)
    plate_number = models.CharField(max_length=20)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "vehicles"


class RideBooking(models.Model):
    """Deliberately NOT a Listing subtype — it represents a TRANSACTION
    (like services.ServiceRequest), not a property/item for sale. Settles
    through the existing Booking/PaymentEscrow, never a separate payment
    path — see marketplace/services.py's complete_ride_with_payment()."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    rider = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="rides_as_rider")
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, related_name="rides_as_driver")
    vehicle = models.ForeignKey(Vehicle, on_delete=models.SET_NULL, null=True, blank=True, related_name="rides")
    pickup_description = models.CharField(max_length=255)
    pickup_latitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    pickup_longitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    dropoff_description = models.CharField(max_length=255)
    dropoff_latitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    dropoff_longitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    fare_estimate_xaf = models.DecimalField(max_digits=10, decimal_places=2)
    # Null on rides requested before the distance was stored.
    distance_km = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=15, choices=RideStatus.choices, default=RideStatus.REQUESTED)
    ride_category = models.CharField(max_length=10, choices=RideCategory.choices, default=RideCategory.STANDARD)
    transport_type = models.CharField(max_length=10, choices=TransportType.choices, default=TransportType.PASSENGER)
    has_luggage = models.BooleanField(default=False)
    # What the rider says about their luggage so the driver can judge if it fits: how many bags, how big, and up
    # to 3 photos (URLs from the shared upload pipeline).
    luggage_count = models.PositiveSmallIntegerField(null=True, blank=True)
    luggage_size = models.CharField(max_length=10, choices=LuggageSize.choices, blank=True)
    luggage_photo_urls = models.JSONField(default=list, blank=True)
    cargo_description = models.CharField(max_length=255, blank=True)
    booking = models.OneToOneField("transactions.Booking", on_delete=models.SET_NULL, null=True, blank=True, related_name="ride_booking")
    requested_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    cancellation_reason = models.CharField(max_length=30, choices=RideCancelReason.choices, blank=True)
    cancellation_note = models.CharField(max_length=300, blank=True)
    # The last driver's reason for pulling out, shown to the rider while the request is open again.
    # Cleared when another driver accepts so it never reaches the next driver.
    release_reason = models.CharField(max_length=30, choices=RideReleaseReason.choices, blank=True)
    release_note = models.CharField(max_length=300, blank=True)
    # A new request is first offered to nearby drivers one at a time (see RideOffer). Set once no nearby
    # driver is left to ask; from then on it is listed for every suitable driver to take.
    matching_ended_at = models.DateTimeField(null=True, blank=True)
    # Set when the rider or the driver presses SOS during a trip; admins are alerted.
    sos_raised_at = models.DateTimeField(null=True, blank=True)
    sos_raised_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    sos_latitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    sos_longitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    sos_note = models.CharField(max_length=500, blank=True)
    # An admin marks the SOS handled; pressing SOS again reopens it.
    sos_resolved_at = models.DateTimeField(null=True, blank=True)
    sos_resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        db_table = "ride_bookings"


class RideMessage(models.Model):
    """In-trip private chat between the rider and the assigned driver."""
    ride = models.ForeignKey(RideBooking, on_delete=models.CASCADE, related_name="messages")
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="ride_messages")
    text = models.TextField(max_length=2000)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "ride_messages"
        ordering = ["created_at"]


class RideOfferStatus(models.TextChoices):
    OFFERED = "OFFERED", "Offered"
    ACCEPTED = "ACCEPTED", "Accepted"
    DECLINED = "DECLINED", "Declined"
    EXPIRED = "EXPIRED", "No answer in time"
    WITHDRAWN = "WITHDRAWN", "Withdrawn"


class RideOffer(models.Model):
    """One driver being asked to take one request, for a short time, the way Yango and similar apps dispatch:
    the nearest suitable driver first, then the next. Every answer is kept, so acceptance rates can be
    measured later. A driver is never offered the same request twice."""
    ride = models.ForeignKey(RideBooking, on_delete=models.CASCADE, related_name="offers")
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="ride_offers")
    status = models.CharField(max_length=10, choices=RideOfferStatus.choices, default=RideOfferStatus.OFFERED)
    pickup_distance_km = models.DecimalField(max_digits=6, decimal_places=1, null=True, blank=True)
    offered_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    responded_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "ride_offers"
        ordering = ["offered_at"]
        constraints = [models.UniqueConstraint(fields=["ride", "driver"], name="one_offer_per_driver_per_ride")]
        indexes = [models.Index(fields=["driver", "status"])]


class RideEmergencyContact(models.Model):
    """Someone a user wants told when they press SOS on a ride. One per user, chosen by the user themselves."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="ride_emergency_contact")
    name = models.CharField(max_length=200)
    phone = models.CharField(max_length=20)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ride_emergency_contacts"


class DriverSos(models.Model):
    """A driver asking for help while NOT on an accepted or running trip (waiting for a request, driving to a pickup,
    stopped between rides). During a trip the SOS is raised on the ride itself (RideBooking.sos_*), which carries
    the rider and route. Pressing again while this one is open updates it instead of creating another."""
    driver = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="driver_sos_alerts")
    latitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    longitude = models.DecimalField(max_digits=10, decimal_places=7, null=True, blank=True)
    note = models.CharField(max_length=500, blank=True)
    raised_at = models.DateTimeField()
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")

    class Meta:
        db_table = "driver_sos_alerts"
        ordering = ["-raised_at"]


class RideIssueCategory(models.TextChoices):
    FARE = "FARE", "Fare or payment problem"
    ROUTE = "ROUTE", "Route or drop-off problem"
    DRIVER_BEHAVIOUR = "DRIVER_BEHAVIOUR", "Driver behaviour"
    RIDER_BEHAVIOUR = "RIDER_BEHAVIOUR", "Rider behaviour"
    VEHICLE = "VEHICLE", "Vehicle didn't match or was unsafe"
    LOST_ITEM = "LOST_ITEM", "Lost item"
    DAMAGE = "DAMAGE", "Damage to luggage or cargo"
    OTHER = "OTHER", "Other"


class RideIssueStatus(models.TextChoices):
    OPEN = "OPEN", "Open"
    RESOLVED = "RESOLVED", "Resolved"


class RideIssueReport(models.Model):
    """A rider or driver reports a problem with a trip for the Oaziland team to look into. It never moves money:
    ride fares are released to the driver when the rider pays, so an admin resolves a report with notes and,
    where needed, follows up through the user tools (warnings, suspension) or a manual wallet adjustment."""
    ride = models.ForeignKey(RideBooking, on_delete=models.CASCADE, related_name="issue_reports")
    reported_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="ride_issue_reports")
    category = models.CharField(max_length=20, choices=RideIssueCategory.choices)
    description = models.TextField(max_length=1000)
    status = models.CharField(max_length=10, choices=RideIssueStatus.choices, default=RideIssueStatus.OPEN)
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+")
    resolution_notes = models.CharField(max_length=1000, blank=True)

    class Meta:
        db_table = "ride_issue_reports"
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["ride", "reported_by"], condition=models.Q(status="OPEN"), name="one_open_ride_issue_per_reporter",
            ),
        ]


class AuctionStatus(models.TextChoices):
    SCHEDULED = "SCHEDULED", "Scheduled"
    LIVE = "LIVE", "Live"
    ENDED = "ENDED", "Ended without winning bid"
    WON_UNPAID = "WON_UNPAID", "Won, awaiting payment"
    SETTLED = "SETTLED", "Settled"
    CANCELLED = "CANCELLED", "Cancelled"


class MarketplaceAuction(models.Model):
    """Timed auction attached to a marketplace listing. Buyers place competing bids; the highest bid above
    any reserve price wins when `ends_at` passes and gets a payment window (`pay_by`)."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    listing = models.OneToOneField(MarketplaceListingBase, on_delete=models.CASCADE, related_name="auction")
    starting_bid_xaf = models.DecimalField(max_digits=14, decimal_places=2)
    reserve_price_xaf = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    min_increment_xaf = models.DecimalField(max_digits=14, decimal_places=2, default=500)
    highest_bid_xaf = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    highest_bidder = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="leading_auctions",
    )
    bid_count = models.PositiveIntegerField(default=0)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    anti_snipe_seconds = models.PositiveIntegerField(default=60)
    status = models.CharField(max_length=15, choices=AuctionStatus.choices, default=AuctionStatus.LIVE)
    pay_by = models.DateTimeField(null=True, blank=True)
    order = models.OneToOneField(
        "MarketplaceOrder", on_delete=models.SET_NULL, null=True, blank=True, related_name="settled_auction",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "marketplace_auctions"
        indexes = [
            models.Index(fields=["status", "ends_at"], name="idx_mkt_auction_status_ends"),
        ]

    def is_live(self, now=None) -> bool:
        now = now or timezone.now()
        return self.status == AuctionStatus.LIVE and self.starts_at <= now < self.ends_at

    def minimum_next_bid_xaf(self):
        if self.highest_bid_xaf is None:
            return self.starting_bid_xaf
        return self.highest_bid_xaf + self.min_increment_xaf


class MarketplaceBid(models.Model):
    """Individual bid placed on a MarketplaceAuction."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    auction = models.ForeignKey(MarketplaceAuction, on_delete=models.CASCADE, related_name="bids")
    bidder = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="marketplace_bids")
    amount_xaf = models.DecimalField(max_digits=14, decimal_places=2)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "marketplace_bids"
        ordering = ["-amount_xaf", "-created_at"]
        indexes = [
            models.Index(fields=["auction", "-amount_xaf", "created_at"], name="idx_mkt_bid_auction_amt"),
        ]
