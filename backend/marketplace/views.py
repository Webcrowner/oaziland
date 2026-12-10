"""
marketplace.views — the real gap this closes: four real listing
categories (warehouses, stores, businesses, cars) and a full ride-
hailing lifecycle all had real, working service functions and models,
but nothing ever exposed any of it. search_marketplace_listings()
already existed and is reused here exactly as written, not
reimplemented at the API layer.
"""
from rest_framework import viewsets, permissions, status
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.pagination import PageNumberPagination
from django.db import transaction as db_transaction
from django.db.models import QuerySet
from django.http import Http404
from rest_framework.exceptions import ValidationError
from decimal import Decimal, InvalidOperation
import logging
import uuid
from rest_framework.views import APIView
from rest_framework.decorators import action
from rest_framework.response import Response
from drf_spectacular.utils import extend_schema
from .models import WarehouseListing, StoreListing, BusinessListing, CarListing, GoodsListing, GoodsCategory, GoodsCondition, RideBooking, RideStatus, ListingCondition, Vehicle, DriverProfile, MarketplaceMedia, MarketplaceOrder, MarketplaceOrderStatus, MarketplaceOffer, PriceBasis, RideEmergencyContact
from .models import RideIssueReport, RideIssueStatus, DriverSos
from .models import CarBodyType, FuelType, Transmission, Drivetrain, VehicleCondition, CarBlockedPeriod
from .serializers import (
    PlaceOrderSerializer, OrderDisputeSerializer, OrderReviewSerializer, ShipmentUpdateSerializer, ReturnRequestSerializer, ReturnResponseSerializer, MarketplaceOrderSerializer, EmergencyContactSerializer, EmergencyContactStatusSerializer, AdminSosRideSerializer, AdminDriverSosSerializer,
    AddMediaSerializer, SetAvailabilitySerializer,
    WarehouseListingSerializer, StoreListingSerializer, BusinessListingSerializer, CarListingSerializer, GoodsListingSerializer,
    CarBlockedPeriodSerializer, CarRentalQuoteSerializer, BoostListingSerializer,
    RideBookingSerializer, RideRequestSerializer, RideQuoteSerializer, RideQuoteResultSerializer, CompleteRideSerializer, RideMessageSerializer, RideSosSerializer,
    RideCancelSerializer, RideReleaseSerializer,
    RideIssueInputSerializer, RideIssueReportSerializer, AdminRideIssueSerializer, AdminRideSerializer, AdminRideDetailSerializer,
    ListingConditionSerializer, AttachConditionSerializer,
    DriverProfileSerializer, DriverRegistrationSerializer, DriverLocationSerializer, VehicleSerializer,
)
from .services import (
    search_marketplace_listings, marketplace_listing_queryset, with_listing_related, MarketplaceFeed, LISTING_ORDERINGS, CAR_ORDERINGS, DEFAULT_NEAR_RADIUS_KM, MAX_NEAR_RADIUS_KM, estimate_ride_fare, request_ride, accept_ride, start_ride, complete_ride_with_payment, attach_condition,
    quote_ride, cancel_ride, release_ride, raise_sos, raise_driver_sos, NotADriverError, RideStateError,
    moderate_listing_text, moderate_listing_photo,
    category_models, place_order, mark_handed_over, approve_rental_request, confirm_receipt, cancel_order, decline_order, dispute_order, return_deposit, claim_deposit,
    OrderError, ListingNotAvailableError, NotPartyToOrderError,
    register_as_driver, register_vehicle, NotARegisteredDriverError, DriverNotVerifiedError, VehicleCategoryMismatchError,
    post_ride_message, NotPartyToRideError,
    report_ride_issue, resolve_ride_issue, RideIssueNotAllowedError,
    update_driver_location, open_rides_for_driver, ride_driver_tracking, DEFAULT_NEARBY_RADIUS_KM,
    advance_ride_matching, current_offer_for, ensure_driver_may_take, decline_ride_offer, RideOfferError, RIDE_OFFER_SECONDS,
    rider_active_ride, rider_has_unpaid_fare,
)
from oaziland.permissions import IsAdminRole, IsKycVerified
import notifications.services as notification_services
from trust_safety.services import ContentBlockedError

MAX_MEDIA_PER_LISTING = 20
logger = logging.getLogger(__name__)
LIVE_ORDER_STATUSES = (
    MarketplaceOrderStatus.PAYMENT_PENDING,
    MarketplaceOrderStatus.PAID,
    MarketplaceOrderStatus.HANDED_OVER,
    MarketplaceOrderStatus.DISPUTED,
)


def _moderate_text(listing_id, title, description):
    try:
        moderate_listing_text(listing_id=listing_id, title=title, description=description)
    except ContentBlockedError as e:
        raise ValidationError({"detail": str(e)})


def _moderate_photo(listing_id, url):
    try:
        moderate_listing_photo(listing_id=listing_id, url=url)
    except ContentBlockedError as e:
        raise ValidationError({"detail": str(e)})


def _get_or_create_owner_profile(user):
    """Every marketplace listing requires a real OwnerProfile
    (student_hostels.OwnerProfile, reused rather than duplicated,
    exactly as the model's own docstring says it should be) — this is
    the one place that auto-provisions one for a first-time lister,
    so creating a listing doesn't require a separate manual setup step
    most users would never know to do first."""
    from student_hostels.models import OwnerProfile, OwnerType
    profile, _ = OwnerProfile.objects.get_or_create(account_user=user, defaults={"owner_type": OwnerType.LANDLORD})
    return profile


def parse_listing_filters(params) -> dict:
    """Validates the browse query string (shared by each category list and the combined feed) into search filters."""
    filters = {}
    for key in ("min_price", "max_price", "min_size_sqm"):
        if key in params:
            try:
                filters[key] = Decimal(params[key])
            except InvalidOperation:
                raise ValidationError({key: "Enter a number."})
    if "quarter_id" in params:
        try:
            filters["quarter_id"] = uuid.UUID(params["quarter_id"])
        except ValueError:
            raise ValidationError({"quarter_id": "Enter a valid id."})
    ordering = params.get("ordering", "newest")
    if ordering not in LISTING_ORDERINGS and ordering not in CAR_ORDERINGS:
        raise ValidationError({"ordering": f"Choose one of: {', '.join([*LISTING_ORDERINGS, *CAR_ORDERINGS])}."})
    filters["ordering"] = ordering
    if params.get("near_lat") or params.get("near_lng"):
        try:
            latitude, longitude = float(params["near_lat"]), float(params["near_lng"])
            radius_km = float(params.get("radius_km") or DEFAULT_NEAR_RADIUS_KM)
        except (KeyError, ValueError):
            raise ValidationError({"near_lat": "Give near_lat and near_lng as numbers (and radius_km as a number)."})
        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180 and 0 < radius_km <= MAX_NEAR_RADIUS_KM):
            raise ValidationError({"near_lat": f"Latitude -90 to 90, longitude -180 to 180 and radius_km above 0 up to {MAX_NEAR_RADIUS_KM}."})
        filters.update(near_lat=latitude, near_lng=longitude, radius_km=radius_km)
    elif ordering == "distance":
        raise ValidationError({"ordering": "Sorting by distance needs near_lat and near_lng."})
    for key in ("min_year", "max_year", "max_mileage_km"):
        if params.get(key):
            try:
                filters[key] = int(params[key])
            except ValueError:
                raise ValidationError({key: "Enter a whole number."})
    if params.get("make", "").strip():
        filters["make"] = params["make"].strip()
    if params.get("model", "").strip():
        filters["model"] = params["model"].strip()
    if params.get("price_basis"):
        if params["price_basis"] not in PriceBasis.values:
            raise ValidationError({"price_basis": "Enter a valid price basis."})
        filters["price_basis"] = params["price_basis"]
    if params.get("item_category"):
        if params["item_category"] not in GoodsCategory.values:
            raise ValidationError({"item_category": "Enter a valid item category."})
        filters["item_category"] = params["item_category"]
        from .goods_attributes import parse_attribute_filters, AttributeError_
        try:
            attributes = parse_attribute_filters(params["item_category"], params)
        except AttributeError_ as e:
            raise ValidationError({"attributes": str(e)})
        if attributes:
            filters["attributes"] = attributes
    if params.get("lister_id"):
        try:
            filters["lister_id"] = uuid.UUID(params["lister_id"])
        except ValueError:
            raise ValidationError({"lister_id": "Enter a valid id."})
    if params.get("condition"):
        if params["condition"] not in GoodsCondition.values:
            raise ValidationError({"condition": "Enter a valid condition."})
        filters["condition"] = params["condition"]
    if params.get("q", "").strip():
        filters["q"] = params["q"].strip()
    if params.get("on_sale") in ("1", "true"):
        filters["on_sale"] = True
    if params.get("deal_type") in ("flash", "auction"):
        filters["deal_type"] = params["deal_type"]
    if ordering == "ending_soon" and not filters.get("on_sale"):
        raise ValidationError({"ordering": "Sorting by ending soon needs on_sale=1."})
    _parse_car_filters(params, filters)
    return filters


CAR_CHOICE_FILTERS = {
    "body_type": CarBodyType, "fuel_type": FuelType, "transmission": Transmission,
    "drivetrain": Drivetrain, "vehicle_condition": VehicleCondition,
}


def _parse_car_filters(params, filters: dict):
    """The car-only browse filters (body, fuel, gearbox, papers, driver, seats and free dates)."""
    from datetime import date, timedelta
    for key, choices in CAR_CHOICE_FILTERS.items():
        if params.get(key):
            values = [v for v in params[key].split(",") if v]
            if any(v not in choices.values for v in values):
                raise ValidationError({key: f"Choose from: {', '.join(choices.values)}."})
            filters[key] = values
    if params.get("min_seats"):
        try:
            filters["min_seats"] = int(params["min_seats"])
        except ValueError:
            raise ValidationError({"min_seats": "Enter a whole number."})
    for key in ("customs_cleared", "with_driver", "delivery", "negotiable", "instant_book"):
        if params.get(key) in ("1", "true"):
            filters[key] = True
    if params.get("available_from") or params.get("available_to"):
        try:
            start = date.fromisoformat(params.get("available_from", ""))
            end = date.fromisoformat(params.get("available_to", ""))
        except ValueError:
            raise ValidationError({"available_from": "Give available_from and available_to as YYYY-MM-DD dates."})
        if end <= start or end - start > timedelta(days=365):
            raise ValidationError({"available_to": "The return day must be after the start day, at most a year later."})
        filters.update(available_from=start, available_to=end)


class IsListerOrAdmin(permissions.BasePermission):
    """Edit, delete and status changes belong to the user who posted the listing (or an admin moderating it)."""
    def has_object_permission(self, request, view, obj):
        user = request.user
        return bool(user and user.is_authenticated and (obj.lister_user_id == user.id or hasattr(user, "admin_profile")))


class BaseMarketplaceViewSet(viewsets.ModelViewSet):
    """Shared behavior for all four category ViewSets below — list/
    retrieve public (browsing shouldn't require an account, matching
    every other browse surface on the platform); create requires real
    identity verification (a marketplace listing is a real financial
    commitment, same as any property listing). Reuses
    search_marketplace_listings() for filtering rather than
    reimplementing it."""
    permission_classes = [permissions.IsAuthenticatedOrReadOnly]
    # Browsing is the marketplace's most common action and the "All" tab fires one list request per
    # category (5 per load), so reads get their own larger bucket instead of the 60/hour anonymous one.
    throttle_scope = "marketplace_browse"

    def get_throttles(self):
        if self.action in ("list", "retrieve", "reviews"):
            return [ScopedRateThrottle()]
        return super().get_throttles()

    def get_permissions(self):
        if self.action == "create":
            return [IsKycVerified()]
        if self.action in ("update", "partial_update", "destroy", "set_status", "renew", "boost"):
            return [permissions.IsAuthenticated(), IsListerOrAdmin()]
        if self.action == "mine":
            return [permissions.IsAuthenticated()]
        return super().get_permissions()

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return self.model_class.objects.none()
        if self.action == "list":
            filters = parse_listing_filters(self.request.query_params)
            result = search_marketplace_listings(listing_class=self.model_class, filters=filters)
            from .search_assist import log_from_request
            log_from_request(self.request, filters.get("q"), result)
            return with_listing_related(result) if isinstance(result, QuerySet) else result
        return self.model_class.objects.all()

    def retrieve(self, request, *args, **kwargs):
        listing = self.get_object()
        user = request.user
        if listing.removed_by_moderation and not (user.is_authenticated and (listing.lister_user_id == user.id or hasattr(user, "admin_profile"))):
            raise Http404
        from .engagement import record_view
        record_view(listing, request)
        return Response(self.get_serializer(listing).data)

    def _category(self) -> str:
        return next(name for name, model in category_models().items() if model is self.model_class)

    def perform_create(self, serializer):
        owner_profile = _get_or_create_owner_profile(self.request.user)
        agent_profile = getattr(self.request.user, "agent_profile", None)
        if getattr(self.request.user, "is_platform_account", False):
            lister_role = "PLATFORM"
        elif agent_profile is None:
            lister_role = "OWNER"
        else:
            lister_role = "AGENCY" if agent_profile.agency_id else "AGENT"
        listing_id = uuid.uuid4()
        data = serializer.validated_data
        _moderate_text(listing_id, data.get("title", ""), data.get("description", ""))
        serializer.save(id=listing_id, owner=owner_profile, lister_user=self.request.user, lister_role=lister_role)
        from .engagement import notify_saved_searches
        try:
            notify_saved_searches(serializer.instance, self._category())
        except Exception:  # An alert failing must never lose the seller's new listing.
            logger.exception("Saved-search alerts failed for listing %s", listing_id)
        from .shops import notify_followers_of_listing
        try:
            notify_followers_of_listing(serializer.instance, self._category())
        except Exception:
            logger.exception("Follower alerts failed for listing %s", listing_id)

    def perform_update(self, serializer):
        data = serializer.validated_data
        instance = serializer.instance
        old_price = instance.price_xaf
        was_on_sale = instance.on_sale()
        # A car booked for dates keeps the price it was booked at, so only whole-listing orders lock the price.
        has_live_order = MarketplaceOrder.objects.filter(listing_id=instance.id, status__in=LIVE_ORDER_STATUSES, booked_dates=False).exists()
        if has_live_order:
            for field in ("price_xaf", "price_basis", "security_deposit_xaf"):
                if field in data and data[field] != getattr(instance, field):
                    raise ValidationError({field: "The price and deposit cannot be changed while an order is active."})
        _moderate_text(instance.id, data.get("title", instance.title), data.get("description", instance.description))
        serializer.save()
        if serializer.instance.price_xaf < old_price:
            from .engagement import notify_price_drop
            try:
                notify_price_drop(serializer.instance, self._category(), old_price)
            except Exception:
                logger.exception("Price-drop alerts failed for listing %s", instance.id)
        if serializer.instance.on_sale() and not was_on_sale:
            from .shops import notify_followers_of_sale
            try:
                notify_followers_of_sale(serializer.instance)
            except Exception:
                logger.exception("Flash-sale alerts failed for listing %s", instance.id)

    def destroy(self, request, *args, **kwargs):
        listing = self.get_object()
        if MarketplaceOrder.objects.filter(listing_id=listing.id).exists():
            return Response(
                {"detail": "A listing with order history cannot be deleted. Mark it unavailable instead."},
                status=status.HTTP_409_CONFLICT,
            )
        return super().destroy(request, *args, **kwargs)

    @action(detail=False, methods=["get"])
    def mine(self, request):
        """Everything the caller has posted, including sold, paused, expired and unavailable listings the public list
        hides, each with its views, saves and chats."""
        from .engagement import listing_stats
        queryset = self.model_class.objects.filter(lister_user=request.user).order_by("-created_at")
        page = self.paginate_queryset(queryset)
        data = self.get_serializer(page, many=True).data
        stats = listing_stats([row["id"] for row in data])
        for row in data:
            row["stats"] = stats.get(str(row["id"]), {"views": 0, "saves": 0, "chats": 0})
        return self.get_paginated_response(data)

    @action(detail=True, methods=["post"])
    @extend_schema(request=BoostListingSerializer, responses={200: dict, 400: dict, 403: dict})
    def boost(self, request, pk=None):
        """Buy a TOP boost for this listing, paid from the wallet or by Mobile Money (see boosts.py)."""
        from payments.gateways import get_active_gateway
        from .boosts import boost_listing, BoostError
        listing = self.get_object()
        data = BoostListingSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        try:
            listing, price = boost_listing(
                listing=listing, user=request.user, duration_unit=data.validated_data["duration_unit"],
                quantity=data.validated_data["quantity"], pay_with=data.validated_data["pay_with"],
                phone_number=data.validated_data["phone_number"],
                payment_gateway=get_active_gateway() if data.validated_data["pay_with"] == "MOMO" else None,
            )
        except BoostError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"id": str(listing.id), "boosted_until": listing.boosted_until.isoformat(), "price_xaf": str(price)})

    @action(detail=True, methods=["post"])
    @extend_schema(request=None, responses={200: dict, 403: dict})
    def renew(self, request, pk=None):
        """Puts the listing back on the marketplace for another LISTING_LIFETIME_DAYS ("Still available")."""
        from .engagement import renew_listing, expires_at
        listing = self.get_object()
        if listing.lister_user_id != request.user.id:
            return Response({"detail": "Only the lister can renew this listing."}, status=status.HTTP_403_FORBIDDEN)
        if listing.removed_by_moderation:
            return Response({"detail": "This listing was removed by moderation. Contact support to appeal."}, status=status.HTTP_403_FORBIDDEN)
        renew_listing(listing)
        return Response({"id": str(listing.id), "expires_at": expires_at(listing).isoformat(), "is_expired": False})

    @action(detail=True, methods=["get"])
    @extend_schema(responses={200: dict, 404: dict})
    def reviews(self, request, pk=None):
        """The verified-purchase reviews of this listing: average, count and the latest written ones."""
        from .reviews import listing_reviews
        listing = self.get_object()
        if listing.removed_by_moderation:
            raise Http404
        return Response(listing_reviews(listing))

    @action(detail=True, methods=["get"])
    def similar(self, request, pk=None):
        """Up to 4 other available listings of the same category offered the same way (and, for goods, of the same
        kind), newest first, preferring the same area."""
        from django.db.models import Case, When, IntegerField
        listing = self.get_object()
        if listing.removed_by_moderation:
            raise Http404
        rows = marketplace_listing_queryset(listing_class=self.model_class, filters={}).filter(
            price_basis=listing.price_basis, removed_by_moderation=False,
        ).exclude(pk=listing.pk)
        if getattr(listing, "item_category", None):
            rows = rows.filter(item_category=listing.item_category)
        rows = rows.annotate(
            same_area=Case(When(quarter_id=listing.quarter_id, then=0), default=1, output_field=IntegerField()),
        ).order_by("same_area", "-created_at")
        return Response(self.get_serializer(with_listing_related(rows)[:4], many=True).data)

    @action(detail=True, methods=["post"], url_path="set-status")
    @extend_schema(request=SetAvailabilitySerializer, responses={200: dict})
    def set_status(self, request, pk=None):
        """Mark a listing available, under offer or unavailable (sold, rented, paused)."""
        listing = self.get_object()
        input_serializer = SetAvailabilitySerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        is_admin = hasattr(request.user, "admin_profile")
        if listing.removed_by_moderation and not is_admin:
            return Response({"detail": "This listing was removed by moderation. Contact support to appeal."}, status=status.HTTP_403_FORBIDDEN)
        requested_status = input_serializer.validated_data["status"]
        if (
            requested_status != listing.availability_status
            and MarketplaceOrder.objects.filter(listing_id=listing.id, status__in=LIVE_ORDER_STATUSES, booked_dates=False).exists()
        ):
            return Response(
                {"detail": "The listing status is managed by its active order."},
                status=status.HTTP_409_CONFLICT,
            )
        listing.availability_status = requested_status
        if is_admin and listing.removed_by_moderation and listing.availability_status == "AVAILABLE":
            listing.removed_by_moderation = False
        listing.save(update_fields=["availability_status", "removed_by_moderation"])
        return Response({"id": str(listing.id), "availability_status": listing.availability_status})

    @action(detail=True, methods=["post"], url_path="add-media")
    @extend_schema(request=AddMediaSerializer, responses={201: dict, 400: dict, 403: dict})
    def add_media(self, request, pk=None):
        """The real gap this closes: MarketplaceMedia and the read-side
        `media` field on every category serializer already existed,
        but nothing ever let a real lister actually attach a photo or
        video — the exact same class of gap already found and fixed
        for property listings (ListingPhoto/add-photo). Takes a URL
        already produced by /api/media/upload/, same two-step pattern
        as property listings: upload the file, then attach the URL."""
        from .models import MarketplaceMedia

        listing = self.get_object()
        if listing.lister_user_id != request.user.id:
            return Response({"detail": "Only the listing's own lister can add media to it."}, status=status.HTTP_403_FORBIDDEN)
        input_serializer = AddMediaSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        if listing.media.count() >= MAX_MEDIA_PER_LISTING:
            return Response({"detail": f"A listing can have at most {MAX_MEDIA_PER_LISTING} photos and videos."}, status=status.HTTP_400_BAD_REQUEST)
        if input_serializer.validated_data["media_type"] == MarketplaceMedia.MediaType.PHOTO:
            _moderate_photo(listing.id, input_serializer.validated_data["url"])
        media = MarketplaceMedia.objects.create(
            listing=listing, media_type=input_serializer.validated_data["media_type"],
            file_url=input_serializer.validated_data["url"], order=listing.media.count(),
        )
        return Response({"id": media.id, "media_type": media.media_type, "file_url": media.file_url, "order": media.order}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="remove-media")
    def remove_media(self, request, pk=None):
        from .models import MarketplaceMedia

        listing = self.get_object()
        if listing.lister_user_id != request.user.id:
            return Response({"detail": "Only the listing's own lister can remove its media."}, status=status.HTTP_403_FORBIDDEN)
        media_id = request.data.get("media_id")
        deleted_count, _ = MarketplaceMedia.objects.filter(listing=listing, id=media_id).delete()
        if deleted_count == 0:
            return Response({"detail": "Media not found on this listing."}, status=status.HTTP_404_NOT_FOUND)
        return Response(status=status.HTTP_204_NO_CONTENT)


class WarehouseListingViewSet(BaseMarketplaceViewSet):
    serializer_class = WarehouseListingSerializer
    model_class = WarehouseListing


class StoreListingViewSet(BaseMarketplaceViewSet):
    serializer_class = StoreListingSerializer
    model_class = StoreListing


class BusinessListingViewSet(BaseMarketplaceViewSet):
    serializer_class = BusinessListingSerializer
    model_class = BusinessListing


class CarListingViewSet(BaseMarketplaceViewSet):
    """Cars for sale or rent. A car rented by the day also has a public availability calendar, a price quote for
    chosen days, owner-managed blocked days and a "similar cars" strip, like Turo or AutoTrader."""
    serializer_class = CarListingSerializer
    model_class = CarListing

    def _public_car(self):
        car = self.get_object()
        if car.removed_by_moderation:
            raise Http404
        return car

    @extend_schema(responses={200: dict})
    @action(detail=True, methods=["get"])
    def availability(self, request, pk=None):
        """The days the car can't be booked (from today, at most a year ahead). Renters only see that a day is
        taken, never by whom or why; the owner also sees their blocked periods' ids and notes."""
        from .car_rentals import busy_periods
        car = self._public_car()
        is_owner = request.user.is_authenticated and car.lister_user_id == request.user.id
        periods = []
        for period in busy_periods(car):
            row = {"start": period["start"].isoformat(), "end": period["end"].isoformat()}
            if is_owner:
                row.update(kind=period["kind"], id=period.get("id"), note=period.get("note", ""))
            periods.append(row)
        return Response({"busy": periods, "min_rental_days": car.min_rental_days, "max_rental_days": car.max_rental_days})

    @extend_schema(parameters=[CarRentalQuoteSerializer], responses={200: dict, 400: dict})
    @action(detail=True, methods=["get"])
    def quote(self, request, pk=None):
        """Prices the chosen days (with the owner's discounts, driver and delivery) and checks they are free."""
        from .car_rentals import quote_car_rental, breakdown_for_storage, CarRentalError
        car = self._public_car()
        params = CarRentalQuoteSerializer(data=request.query_params)
        params.is_valid(raise_exception=True)
        try:
            quote = quote_car_rental(
                car, start=params.validated_data["start_date"], end=params.validated_data["end_date"],
                with_driver=params.validated_data["with_driver"], delivery=params.validated_data["delivery"],
            )
        except CarRentalError as e:
            return Response({e.field: str(e), "detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(breakdown_for_storage(quote))

    @extend_schema(responses={200: CarListingSerializer(many=True)})
    @action(detail=True, methods=["get"])
    def similar(self, request, pk=None):
        """Up to 4 other available cars offered the same way (sale or rent) of the same make or body type."""
        from django.db.models import Q
        from .engagement import expiry_cutoff
        car = self._public_car()
        spec = getattr(car, "vehicle_spec", None)
        match = Q(vehicle_spec__make__iexact=spec.make) if spec else Q()
        if spec and spec.body_type:
            match |= Q(vehicle_spec__body_type=spec.body_type)
        rows = with_listing_related(
            CarListing.objects.filter(
                match, availability_status="AVAILABLE", removed_by_moderation=False, price_basis=car.price_basis,
                renewed_at__gte=expiry_cutoff(),
            )
            .exclude(pk=car.pk).order_by("-created_at")
        )[:4]
        return Response(self.get_serializer(rows, many=True).data)

    @extend_schema(request=CarBlockedPeriodSerializer, responses={200: CarBlockedPeriodSerializer(many=True), 201: CarBlockedPeriodSerializer})
    @action(detail=True, methods=["get", "post"], url_path="blocked-dates")
    def blocked_dates(self, request, pk=None):
        """The owner keeps days off the calendar (servicing, personal use). Days already booked can't be blocked."""
        from .car_rentals import busy_periods, overlaps
        car = self.get_object()
        if not (request.user.is_authenticated and car.lister_user_id == request.user.id):
            return Response({"detail": "Only the car's lister can manage its calendar."}, status=status.HTTP_403_FORBIDDEN)
        if request.method == "GET":
            from django.utils import timezone
            rows = car.blocked_periods.filter(ends_on__gt=timezone.localdate())
            return Response(CarBlockedPeriodSerializer(rows, many=True).data)
        serializer = CarBlockedPeriodSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        booked = [p for p in busy_periods(car) if p["kind"] == "booked"]
        if overlaps(booked, serializer.validated_data["starts_on"], serializer.validated_data["ends_on"]):
            return Response({"detail": "Some of those days are already booked by a renter."}, status=status.HTTP_409_CONFLICT)
        serializer.save(car=car)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    @extend_schema(request=None, responses={204: None, 403: dict, 404: dict})
    @action(detail=True, methods=["delete"], url_path=r"blocked-dates/(?P<period_id>[0-9a-f-]{36})")
    def unblock_dates(self, request, pk=None, period_id=None):
        car = self.get_object()
        if not (request.user.is_authenticated and car.lister_user_id == request.user.id):
            return Response({"detail": "Only the car's lister can manage its calendar."}, status=status.HTTP_403_FORBIDDEN)
        deleted, _ = CarBlockedPeriod.objects.filter(car=car, pk=period_id).delete()
        if not deleted:
            return Response({"detail": "That blocked period was not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(status=status.HTTP_204_NO_CONTENT)


class GoodsListingViewSet(BaseMarketplaceViewSet):
    serializer_class = GoodsListingSerializer
    model_class = GoodsListing

    @action(detail=True, methods=["get", "put"])
    @extend_schema(request=dict, responses={200: dict, 400: dict, 403: dict})
    def variants(self, request, pk=None):
        """GET: the versions buyers can choose (the lister also sees switched-off ones). PUT (lister only):
        replaces the whole set with {"variants": [{id?, options, price_delta_xaf, quantity, sku?, photo_url?, is_active?}]}."""
        from .variants import VariantError, public_variant, replace_variants
        listing = self.get_object()
        is_owner = request.user.is_authenticated and listing.lister_user_id == request.user.id
        if request.method == "GET":
            if listing.removed_by_moderation and not is_owner:
                raise Http404
            rows = listing.variants.all() if is_owner else listing.live_variants()
            return Response({"variants": [public_variant(v, listing) for v in rows]})
        if not is_owner:
            return Response({"detail": "Only the lister can change this item's options."}, status=status.HTTP_403_FORBIDDEN)
        try:
            rows = replace_variants(listing, request.data.get("variants"))
        except VariantError as e:
            return Response({"detail": str(e), "errors": e.errors}, status=status.HTTP_400_BAD_REQUEST)
        listing.refresh_from_db()
        return Response({"variants": [public_variant(v, listing) for v in rows], "quantity": listing.quantity})

MARKETPLACE_FEED_SERIALIZERS = {
    "goods": (GoodsListing, GoodsListingSerializer),
    "cars": (CarListing, CarListingSerializer),
    "stores": (StoreListing, StoreListingSerializer),
    "warehouses": (WarehouseListing, WarehouseListingSerializer),
    "businesses": (BusinessListing, BusinessListingSerializer),
}


class MarketplaceSellerView(APIView):
    """The seller trust card (member since, ID verified, rating, items sold, reply rate and time) shown on every
    marketplace listing, like Jiji's or Facebook Marketplace's seller box."""
    permission_classes = [permissions.AllowAny]
    throttle_scope = "marketplace_browse"
    throttle_classes = [ScopedRateThrottle]

    @extend_schema(responses={200: dict, 404: dict})
    def get(self, request, user_id):
        from identity.models import User
        from .engagement import seller_summary
        user = User.objects.filter(pk=user_id, is_active=True).first()
        if user is None:
            raise Http404
        return Response(seller_summary(user))


class MarketplaceFeedView(APIView):
    """Every marketplace category in one list: filtered, merged in the requested order and paged exactly,
    so the browse page needs a single request (and a correct total) instead of one per category."""
    permission_classes = [permissions.AllowAny]
    throttle_scope = "marketplace_browse"
    throttle_classes = [ScopedRateThrottle]

    @extend_schema(responses={200: dict})
    def get(self, request):
        filters = parse_listing_filters(request.query_params)
        if filters["ordering"] in CAR_ORDERINGS:
            raise ValidationError({"ordering": "Sorting by year or mileage is only available on the cars list."})
        feed = MarketplaceFeed({category: model for category, (model, _) in MARKETPLACE_FEED_SERIALIZERS.items()}, filters)
        paginator = PageNumberPagination()
        results = []
        for category, listing in paginator.paginate_queryset(feed, request, view=self):
            data = dict(MARKETPLACE_FEED_SERIALIZERS[category][1](listing, context={"request": request}).data)
            data["category"] = category
            results.append(data)
        from .search_assist import log_from_request
        log_from_request(request, filters.get("q"), feed)
        return paginator.get_paginated_response(results)


def _is_verified_driver(user) -> bool:
    profile = getattr(user, "driver_profile", None)
    return profile is not None and profile.is_verified


def _mask_open_ride(data: dict) -> dict:
    """What a driver browsing open requests sees: the route in words and map points rounded to about 1 km,
    but not the rider's identity. Exact details are shared once the driver accepts."""
    masked = dict(data)
    masked["rider"] = None
    masked["rider_name"] = (masked.get("rider_name") or "").split(" ")[0]
    # A previous driver's reason for pulling out is between them and the rider.
    masked["release_reason"] = ""
    masked["release_note"] = ""
    for key in ("pickup_latitude", "pickup_longitude", "dropoff_latitude", "dropoff_longitude"):
        if masked.get(key) is not None:
            masked[key] = str(round(float(masked[key]), 2))
    return masked


class RideViewSet(viewsets.ModelViewSet):
    """The real ride-hailing lifecycle — every fare settles through
    the EXACT SAME Booking/PaymentEscrow machinery as a property
    booking, never a parallel payment path (complete_ride_with_
    payment() already enforced this; nothing exposed it)."""
    serializer_class = RideBookingSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "head", "options"]

    def get_permissions(self):
        # Requesting a ride is a real checkout — a fare gets charged
        # against the rider's own payment method — so it needs the
        # same identity verification gate as any other checkout flow.
        if self.action == "create":
            return [IsKycVerified()]
        return super().get_permissions()

    def get_throttles(self):
        throttles = super().get_throttles()
        if self.action == "quote":
            # Every quote can be a paid Google request; cap them per rider on top of the general budget.
            self.throttle_scope = "ride_quote"
            throttles.append(ScopedRateThrottle())
        return throttles

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return RideBooking.objects.none()
        from django.db.models import Q
        user = self.request.user
        if self.action == "list":
            # Requests still being matched are offered to one driver at a time, so only the ones
            # nobody nearby took are listed for every verified driver.
            visible = Q(rider=user) | Q(driver=user)
            if _is_verified_driver(user):
                visible |= Q(status=RideStatus.REQUESTED, matching_ended_at__isnull=False)
            return RideBooking.objects.filter(visible).distinct().order_by("-requested_at")
        # WHY detail actions (retrieve/accept/start/complete) are NOT
        # scoped the same way: each action below already has its own
        # explicit real permission check (e.g. "only the ride's own
        # driver can start it") that returns a clear, specific 403 —
        # scoping the queryset here too would filter the object out
        # BEFORE that check ever runs, silently turning every
        # deliberate 403 into an uninformative 404 instead. Found by
        # the tests themselves failing with the wrong status code.
        return RideBooking.objects.all()

    def list(self, request, *args, **kwargs):
        advance_ride_matching()
        response = super().list(request, *args, **kwargs)
        rows = response.data["results"] if isinstance(response.data, dict) else response.data
        for index, row in enumerate(rows):
            if request.user.id not in (row["rider"], row["driver"]):
                rows[index] = _mask_open_ride(row)
        return response

    def retrieve(self, request, *args, **kwargs):
        # Detail GET stays hidden from outsiders (404), except open requests a verified driver may take.
        ride = self.get_object()
        data = self.get_serializer(ride).data
        if request.user.id in (ride.rider_id, ride.driver_id):
            return Response(data)
        if ride.status == RideStatus.REQUESTED and _is_verified_driver(request.user):
            return Response(_mask_open_ride(data))
        raise Http404

    @extend_schema(responses={200: dict, 403: dict})
    @action(detail=False, methods=["get"], url_path="open")
    def open_requests(self, request):
        """Open requests a verified driver can take, nearest pickup first, limited to their vehicle types
        and, when they have shared a recent position, to ?radius_km (default 10) around it."""
        if not _is_verified_driver(request.user):
            return Response({"detail": "Only verified drivers can browse open requests."}, status=status.HTTP_403_FORBIDDEN)
        advance_ride_matching()
        try:
            radius_km = min(max(float(request.query_params.get("radius_km", DEFAULT_NEARBY_RADIUS_KM)), 1), 100)
        except ValueError:
            radius_km = DEFAULT_NEARBY_RADIUS_KM
        pairs, located = open_rides_for_driver(driver_profile=request.user.driver_profile, radius_km=radius_km)
        results = []
        for ride, distance in pairs:
            row = _mask_open_ride(RideBookingSerializer(ride).data)
            row["pickup_distance_km"] = str(distance) if distance is not None else None
            results.append(row)
        return Response({"count": len(results), "driver_located": located, "radius_km": radius_km, "results": results})

    @extend_schema(responses={200: dict, 400: dict, 403: dict})
    @action(detail=True, methods=["get"], url_path="driver-location")
    def driver_location(self, request, pk=None):
        """The rider follows their driver: last known position, distance and arrival estimate."""
        ride = self.get_object()
        try:
            return Response(ride_driver_tracking(ride=ride, user=request.user))
        except NotPartyToRideError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except RideStateError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)

    @extend_schema(request=RideQuoteSerializer, responses={200: RideQuoteResultSerializer})
    @action(detail=False, methods=["post"])
    def quote(self, request):
        """Road distance, driving time and the fare for every vehicle category between two map points,
        shown before booking. The booking itself recalculates from the same route."""
        serializer = RideQuoteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        route, fares = quote_ride(
            pickup_coords=(data["pickup_latitude"], data["pickup_longitude"]),
            dropoff_coords=(data["dropoff_latitude"], data["dropoff_longitude"]),
        )
        return Response({
            "distance_km": str(route.distance_km), "duration_minutes": route.duration_minutes,
            "polyline": route.polyline, "source": route.source,
            "fares": {category: str(fare) for category, fare in fares.items()},
        })

    @extend_schema(request=RideRequestSerializer, responses={201: RideBookingSerializer})
    def create(self, request, *args, **kwargs):
        """WHY fare is computed server-side, never accepted from the
        client: estimate_ride_fare() applies the platform's transparent
        formula to the ROAD distance between the rider's two map points
        (geo.routing, Google Routes API). Neither the fare nor the
        distance is taken from the request, so neither can be faked."""
        input_serializer = RideRequestSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data

        # One trip at a time: several open requests would each ask nearby drivers to wait, and an unpaid trip must be
        # settled before the next one starts.
        if rider_active_ride(request.user) is not None:
            return Response(
                {"detail": "You already have a trip in progress. Finish or cancel it before you request another.", "code": "ACTIVE_RIDE_EXISTS"},
                status=status.HTTP_409_CONFLICT,
            )
        if rider_has_unpaid_fare(request.user):
            return Response(
                {"detail": "A previous trip's fare was never paid. Contact support to settle it before you book again.", "code": "UNPAID_FARE"},
                status=status.HTTP_403_FORBIDDEN,
            )

        points = [data.get(f) for f in ("pickup_latitude", "pickup_longitude", "dropoff_latitude", "dropoff_longitude")]
        if any(value is None for value in points):
            return Response(
                {"detail": "Choose both the pickup and the drop-off point on the map so the fare can be calculated."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pickup_coords, dropoff_coords = (points[0], points[1]), (points[2], points[3])
        route, _ = quote_ride(pickup_coords=pickup_coords, dropoff_coords=dropoff_coords)
        fare = estimate_ride_fare(distance_km=route.distance_km, ride_category=data["ride_category"])

        ride = request_ride(
            rider=request.user, pickup_description=data["pickup_description"], dropoff_description=data["dropoff_description"],
            fare_estimate_xaf=fare, distance_km=route.distance_km, pickup_coords=pickup_coords, dropoff_coords=dropoff_coords,
            ride_category=data["ride_category"], transport_type=data["transport_type"],
            has_luggage=data["has_luggage"], cargo_description=data.get("cargo_description", ""),
            luggage_count=data.get("luggage_count"), luggage_size=data.get("luggage_size", ""),
            luggage_photo_urls=data.get("luggage_photo_urls", []),
        )
        return Response(RideBookingSerializer(ride).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        """The real gap this closes: previously ANY authenticated user
        could accept a ride — no driver registration, no vehicle, at
        all. Now requires a real, admin-verified DriverProfile and one
        of the driver's own registered vehicles, whose category
        genuinely matches what the ride needs."""
        ride = self.get_object()
        if ride.status != RideStatus.REQUESTED:
            return Response({"detail": "This ride is no longer available to accept."}, status=status.HTTP_400_BAD_REQUEST)
        if not hasattr(request.user, "driver_profile"):
            return Response({"detail": "You must register as a driver before accepting a ride."}, status=status.HTTP_403_FORBIDDEN)
        vehicle_id = request.data.get("vehicle_id")
        if not vehicle_id:
            return Response({"detail": "vehicle_id is required — select one of your registered vehicles."}, status=status.HTTP_400_BAD_REQUEST)
        vehicle = Vehicle.objects.filter(id=vehicle_id).first()
        if vehicle is None:
            return Response({"detail": "That vehicle was not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            ensure_driver_may_take(ride, request.user)
            accept_ride(ride=ride, driver=request.user, vehicle=vehicle)
        except (NotARegisteredDriverError, DriverNotVerifiedError, VehicleCategoryMismatchError, RideOfferError) as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except RideStateError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(RideBookingSerializer(ride).data)

    @extend_schema(responses={200: dict, 403: dict})
    @action(detail=False, methods=["get"], url_path="my-offer")
    def my_offer(self, request):
        """The ride offer this driver has to answer right now (or null), with the seconds left to accept it.
        Driver apps call this every few seconds while online; each call also moves matching along."""
        from django.utils import timezone
        if not _is_verified_driver(request.user):
            return Response({"detail": "Only verified drivers receive ride offers."}, status=status.HTTP_403_FORBIDDEN)
        advance_ride_matching()
        offer = current_offer_for(request.user)
        if offer is None:
            return Response({"offer": None, "offer_seconds": RIDE_OFFER_SECONDS})
        row = _mask_open_ride(RideBookingSerializer(offer.ride).data)
        row["pickup_distance_km"] = str(offer.pickup_distance_km) if offer.pickup_distance_km is not None else None
        seconds_left = max(0, int((offer.expires_at - timezone.now()).total_seconds()))
        return Response({
            "offer": {"ride": row, "expires_at": offer.expires_at, "seconds_left": seconds_left},
            "offer_seconds": RIDE_OFFER_SECONDS,
        })

    @extend_schema(request=None, responses={200: dict, 400: dict})
    @action(detail=True, methods=["post"])
    def decline(self, request, pk=None):
        """The driver passes on a ride offered to them; it goes straight to the next-nearest driver."""
        ride = self.get_object()
        try:
            decline_ride_offer(ride=ride, driver=request.user)
        except RideOfferError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"detail": "Offer declined."})

    @action(detail=True, methods=["post"])
    @extend_schema(request=RideCancelSerializer, responses={200: RideBookingSerializer, 400: dict, 403: dict})
    def cancel(self, request, pk=None):
        """The rider cancels before the trip starts, optionally with a reason the driver is told."""
        ride = self.get_object()
        input_serializer = RideCancelSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        try:
            cancel_ride(ride=ride, rider=request.user, **input_serializer.validated_data)
        except NotPartyToRideError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except RideStateError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(RideBookingSerializer(ride).data)

    @action(detail=True, methods=["post"])
    @extend_schema(request=RideReleaseSerializer, responses={200: RideBookingSerializer, 400: dict, 403: dict})
    def release(self, request, pk=None):
        """The assigned driver pulls out before the trip starts, optionally with a reason the rider is told;
        the request reopens."""
        ride = self.get_object()
        input_serializer = RideReleaseSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        try:
            release_ride(ride=ride, driver=request.user, **input_serializer.validated_data)
        except NotPartyToRideError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except RideStateError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(RideBookingSerializer(ride).data)

    @action(detail=True, methods=["post"])
    @extend_schema(request=RideSosSerializer, responses={200: dict, 400: dict, 403: dict})
    def sos(self, request, pk=None):
        """The rider or the driver asks for help during a trip. Admins are alerted with the route, the people and
        the vehicle involved, and the sender's location when the app can share it."""
        ride = self.get_object()
        input_serializer = RideSosSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data
        try:
            admins_alerted, contact_result = raise_sos(ride=ride, user=request.user, latitude=data.get("latitude"), longitude=data.get("longitude"), note=data.get("note", ""))
        except NotPartyToRideError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except RideStateError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        ride.refresh_from_db()
        return Response({
            "sos_raised_at": ride.sos_raised_at,
            "admins_alerted": admins_alerted,
            # None, or {name, phone, status}; status is "sent", "not_delivered" (no SMS provider connected) or "failed".
            "emergency_contact": contact_result,
        })

    @action(detail=True, methods=["post"])
    def start(self, request, pk=None):
        ride = self.get_object()
        if ride.driver_id != request.user.id:
            return Response({"detail": "Only the ride's own driver can start it."}, status=status.HTTP_403_FORBIDDEN)
        if ride.status != RideStatus.ACCEPTED:
            return Response({"detail": "This ride must be accepted before it can start."}, status=status.HTTP_400_BAD_REQUEST)
        start_ride(ride)
        return Response(RideBookingSerializer(ride).data)

    @action(detail=True, methods=["post"])
    @extend_schema(request=CompleteRideSerializer, responses={200: RideBookingSerializer, 400: dict})
    def complete(self, request, pk=None):
        """Only the ride's own rider pays for it — settling through
        the real payment gateway, exactly like every other real
        payment on the platform, using the shared production lock."""
        from transactions.locks import get_booking_lock_client
        from payments.gateways import get_active_gateway

        ride = self.get_object()
        if ride.rider_id != request.user.id:
            return Response({"detail": "Only the ride's own rider can complete payment for it."}, status=status.HTTP_403_FORBIDDEN)
        if ride.status != RideStatus.IN_PROGRESS:
            return Response({"detail": "This ride must be in progress before it can be completed."}, status=status.HTTP_400_BAD_REQUEST)

        input_serializer = CompleteRideSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        try:
            _booking, escrow = complete_ride_with_payment(
                ride=ride, lock_client=get_booking_lock_client(), payment_gateway=get_active_gateway(),
                phone_number=input_serializer.validated_data["phone_number"],
            )
        except (ValueError, RideStateError) as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        ride.refresh_from_db()
        return Response(RideBookingSerializer(ride).data, status=status.HTTP_200_OK if escrow is not None else status.HTTP_202_ACCEPTED)

    @extend_schema(methods=["GET"], responses={200: RideMessageSerializer(many=True), 403: dict, 404: dict})
    @extend_schema(methods=["POST"], request=RideMessageSerializer, responses={201: RideMessageSerializer, 403: dict, 404: dict})
    @action(detail=True, methods=["get", "post"])
    def messages(self, request, pk=None):
        """In-trip private chat, visible to rider and driver only."""
        ride = self.get_object()
        if request.user.id not in (ride.rider_id, ride.driver_id):
            return Response({"detail": "Only the rider or assigned driver can view or send messages for this ride."}, status=status.HTTP_403_FORBIDDEN)
        if request.method == "GET":
            thread = ride.messages.select_related("sender")
            return Response(RideMessageSerializer(thread, many=True).data)
        input_serializer = RideMessageSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        try:
            message = post_ride_message(ride=ride, sender=request.user, text=input_serializer.validated_data["text"])
        except NotPartyToRideError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        return Response(RideMessageSerializer(message).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=RideIssueInputSerializer, responses={201: RideIssueReportSerializer, 400: dict, 403: dict})
    @action(detail=True, methods=["post"], url_path="report-issue")
    def report_issue(self, request, pk=None):
        """The rider or the driver reports a problem with this trip to the Oaziland team."""
        ride = self.get_object()
        input_serializer = RideIssueInputSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        try:
            report = report_ride_issue(ride=ride, user=request.user, **input_serializer.validated_data)
        except NotPartyToRideError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except RideIssueNotAllowedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(RideIssueReportSerializer(report).data, status=status.HTTP_201_CREATED)


class ListingConditionView(APIView):
    """The real gap this closes: attach_condition()/get_conditions_for()
    were fully built — structured conditions (min_lease_months,
    deposit_required, pet_policy, etc.) plus a free-text clause,
    attachable to property.Listing OR any marketplace listing via the
    same generic pattern Booking already uses — but nothing ever
    exposed either one over HTTP. Real listers had no way to actually
    set a lease term, a pet policy, or any other condition on their
    own listing, despite the feature existing since Prompt 10.
    """
    permission_classes = [permissions.IsAuthenticatedOrReadOnly]

    def _resolve_target(self, content_type_str: str, target_id):
        """Resolves the SAME plain 'app_label.ModelName' string format
        Booking.target_content_type already uses elsewhere in this
        codebase — no new convention introduced, matching what's
        already established rather than reaching for Django's
        ContentType framework, which isn't used for this purpose
        anywhere else in this project."""
        from django.apps import apps
        from django.core.exceptions import ObjectDoesNotExist
        try:
            app_label, model_name = content_type_str.split(".")
            model_class = apps.get_model(app_label, model_name)
            return model_class.objects.get(id=target_id)
        except (ValueError, LookupError, ObjectDoesNotExist):
            # ValueError: content_type_str wasn't "app_label.Model".
            # LookupError: apps.get_model() found no such model.
            # ObjectDoesNotExist: a real model, but no row with that id.
            return None

    @extend_schema(responses={200: ListingConditionSerializer(many=True)})
    def get(self, request):
        """Public — viewing the real rules on a listing you're
        browsing shouldn't require an account, matching every other
        real-estate detail page on the platform."""
        content_type = request.query_params.get("target_content_type")
        target_id = request.query_params.get("target_id")
        if not content_type or not target_id:
            return Response({"detail": "target_content_type and target_id are required."}, status=status.HTTP_400_BAD_REQUEST)
        conditions = ListingCondition.objects.filter(target_content_type=content_type, target_id=target_id)
        return Response(ListingConditionSerializer(conditions, many=True).data)

    @extend_schema(request=AttachConditionSerializer, responses={201: ListingConditionSerializer, 204: None, 403: dict, 404: dict, 409: dict})
    def post(self, request):
        """Only the target listing's own lister can attach a
        condition to it — resolved dynamically since the target could
        be property.Listing (field: listed_by) or any marketplace
        listing (field: lister_user), matching IsOwnerOrReadOnly's own
        multi-field-name approach rather than a single hardcoded name."""
        input_serializer = AttachConditionSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data

        target = self._resolve_target(data["target_content_type"], data["target_id"])
        if target is None:
            return Response({"detail": "That listing was not found."}, status=status.HTTP_404_NOT_FOUND)

        owner_id = getattr(target, "listed_by_id", None) or getattr(target, "lister_user_id", None)
        if owner_id != request.user.id:
            return Response({"detail": "Only the listing's own lister can set its conditions."}, status=status.HTTP_403_FORBIDDEN)

        # A buyer who has paid agreed to the terms as they were; they cannot change underneath an active order.
        if (
            data["target_content_type"].startswith("marketplace.")
            and MarketplaceOrder.objects.filter(listing_id=target.id, status__in=LIVE_ORDER_STATUSES).exists()
        ):
            return Response({"detail": "Conditions cannot be changed while an order is active."}, status=status.HTTP_409_CONFLICT)

        clause = data["free_text_clause"].strip()
        _moderate_text(target.id, "", clause)

        # Posting again replaces the lister's earlier conditions instead of stacking duplicates; empty input clears them.
        with db_transaction.atomic():
            ListingCondition.objects.filter(target_content_type=data["target_content_type"], target_id=target.id).delete()
            if not data["structured_conditions"] and not clause:
                return Response(status=status.HTTP_204_NO_CONTENT)
            condition = attach_condition(
                listing=target, created_by=request.user,
                structured_conditions=data["structured_conditions"], free_text_clause=clause,
            )
        return Response(ListingConditionSerializer(condition).data, status=status.HTTP_201_CREATED)


class MyDriverProfileView(APIView):
    """The real gap this closes: previously ANY signed-in user could
    accept a ride and become its driver — no registration, no
    vetting, at all. Real self-service registration; starts
    unverified, matching the same admin-review posture already built
    for Hotel/Venue this session."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(responses={200: DriverProfileSerializer, 404: dict})
    def get(self, request):
        if not hasattr(request.user, "driver_profile"):
            return Response({"detail": "You have not registered as a driver yet."}, status=status.HTTP_404_NOT_FOUND)
        return Response(DriverProfileSerializer(request.user.driver_profile).data)

    @extend_schema(request=DriverRegistrationSerializer, responses={201: DriverProfileSerializer})
    def post(self, request):
        input_serializer = DriverRegistrationSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        driver_profile = register_as_driver(user=request.user, license_number=input_serializer.validated_data["license_number"])
        return Response(DriverProfileSerializer(driver_profile).data, status=status.HTTP_201_CREATED)


class MyDriverLocationView(APIView):
    """A verified driver reports their position and/or goes online or offline."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(request=DriverLocationSerializer, responses={200: DriverProfileSerializer, 403: dict})
    def post(self, request):
        if not _is_verified_driver(request.user):
            return Response({"detail": "Only verified drivers can share their location."}, status=status.HTTP_403_FORBIDDEN)
        serializer = DriverLocationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        profile = update_driver_location(
            driver_profile=request.user.driver_profile,
            latitude=data.get("latitude"), longitude=data.get("longitude"), is_online=data.get("is_online"),
        )
        return Response(DriverProfileSerializer(profile).data)


class MyDriverSosView(APIView):
    """A driver asks for help: on a trip it goes out on that ride, otherwise as a standalone alert."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(request=RideSosSerializer, responses={200: dict, 403: dict})
    def post(self, request):
        serializer = RideSosSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            result = raise_driver_sos(user=request.user, latitude=data.get("latitude"), longitude=data.get("longitude"), note=data.get("note", ""))
        except NotADriverError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        return Response(result)


class MyEmergencyContactView(APIView):
    """The person a user wants told when they press SOS on a ride. One per user; they set, change and remove it."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(responses={200: EmergencyContactStatusSerializer, 404: dict})
    def get(self, request):
        contact = getattr(request.user, "ride_emergency_contact", None)
        sms_live = notification_services.is_delivery_live("SMS")
        if contact is None:
            return Response({"detail": "You have not set an emergency contact.", "sms_delivery_live": sms_live}, status=status.HTTP_404_NOT_FOUND)
        return Response({**EmergencyContactSerializer(contact).data, "sms_delivery_live": sms_live})

    @extend_schema(request=EmergencyContactSerializer, responses={200: EmergencyContactStatusSerializer})
    def put(self, request):
        serializer = EmergencyContactSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        contact, _ = RideEmergencyContact.objects.update_or_create(user=request.user, defaults=serializer.validated_data)
        return Response({**EmergencyContactSerializer(contact).data, "sms_delivery_live": notification_services.is_delivery_live("SMS")})

    @extend_schema(responses={204: None})
    def delete(self, request):
        RideEmergencyContact.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class MyVehicleViewSet(viewsets.ModelViewSet):
    """A driver's own registered vehicles — create/list/retrieve only;
    a vehicle used on a completed ride shouldn't be silently editable
    after the fact."""
    serializer_class = VehicleSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Vehicle.objects.none()
        if not hasattr(self.request.user, "driver_profile"):
            return Vehicle.objects.none()
        return Vehicle.objects.filter(driver=self.request.user.driver_profile)

    def create(self, request, *args, **kwargs):
        if not hasattr(request.user, "driver_profile"):
            return Response({"detail": "You must register as a driver before registering a vehicle."}, status=status.HTTP_403_FORBIDDEN)
        input_serializer = VehicleSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        vehicle = register_vehicle(driver_profile=request.user.driver_profile, **input_serializer.validated_data)
        return Response(VehicleSerializer(vehicle).data, status=status.HTTP_201_CREATED)


class AdminDriverViewSet(viewsets.ReadOnlyModelViewSet):
    """The other real half of the same gap: an admin previously had no
    way to see or verify a pending driver registration at all."""
    serializer_class = DriverProfileSerializer
    permission_classes = [IsAdminRole]
    queryset = DriverProfile.objects.filter(is_verified=False).order_by("-created_at")

    @action(detail=True, methods=["post"])
    def verify(self, request, pk=None):
        driver_profile = self.get_object()
        driver_profile.is_verified = True
        driver_profile.save(update_fields=["is_verified"])
        return Response(DriverProfileSerializer(driver_profile).data)


class AdminSosRideViewSet(viewsets.ReadOnlyModelViewSet):
    """Rides where someone pressed SOS, newest first. Open ones by default; ?status=resolved or ?status=all for the rest."""
    serializer_class = AdminSosRideSerializer
    permission_classes = [IsAdminRole]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return RideBooking.objects.none()
        queryset = (
            RideBooking.objects.filter(sos_raised_at__isnull=False)
            .select_related("rider", "driver", "vehicle", "sos_raised_by", "sos_raised_by__ride_emergency_contact")
            .order_by("-sos_raised_at")
        )
        wanted = self.request.query_params.get("status", "open")
        if wanted == "open":
            return queryset.filter(sos_resolved_at__isnull=True)
        if wanted == "resolved":
            return queryset.filter(sos_resolved_at__isnull=False)
        return queryset

    @action(detail=True, methods=["post"])
    @extend_schema(request=None, responses={200: AdminSosRideSerializer})
    def resolve(self, request, pk=None):
        from django.utils import timezone
        ride = self.get_object()
        if ride.sos_resolved_at is None:
            RideBooking.objects.filter(pk=ride.pk).update(sos_resolved_at=timezone.now(), sos_resolved_by=request.user)
            ride.refresh_from_db()
        return Response(AdminSosRideSerializer(ride).data)


class AdminDriverSosViewSet(viewsets.ReadOnlyModelViewSet):
    """Drivers' SOS alerts raised outside a trip, newest first. Open ones by default; ?status=resolved or ?status=all."""
    serializer_class = AdminDriverSosSerializer
    permission_classes = [IsAdminRole]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return DriverSos.objects.none()
        queryset = DriverSos.objects.select_related("driver", "driver__ride_emergency_contact", "driver__driver_profile").prefetch_related("driver__driver_profile__vehicles")
        wanted = self.request.query_params.get("status", "open")
        if wanted == "open":
            return queryset.filter(resolved_at__isnull=True)
        if wanted == "resolved":
            return queryset.filter(resolved_at__isnull=False)
        return queryset

    @action(detail=True, methods=["post"])
    @extend_schema(request=None, responses={200: AdminDriverSosSerializer})
    def resolve(self, request, pk=None):
        from django.utils import timezone
        alert = self.get_object()
        if alert.resolved_at is None:
            DriverSos.objects.filter(pk=alert.pk).update(resolved_at=timezone.now(), resolved_by=request.user)
            alert.refresh_from_db()
        return Response(AdminDriverSosSerializer(alert).data)


class AdminRideViewSet(viewsets.ReadOnlyModelViewSet):
    """Every OaziGo trip for admins, newest first. ?q= matches the ride id, or a rider's or driver's name or phone;
    ?status= filters by ride status; ?has_issue=open keeps trips with an open problem report.
    The detail view has everything needed to investigate a trip."""
    permission_classes = [IsAdminRole]

    def get_serializer_class(self):
        return AdminRideDetailSerializer if self.action == "retrieve" else AdminRideSerializer

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return RideBooking.objects.none()
        from django.db.models import Count, Q
        queryset = RideBooking.objects.select_related("rider", "driver").annotate(
            open_issues=Count("issue_reports", filter=Q(issue_reports__status=RideIssueStatus.OPEN)),
        ).order_by("-requested_at")
        if self.action == "retrieve":
            return queryset.select_related("vehicle", "booking", "booking__escrow", "sos_raised_by").prefetch_related(
                "messages__sender", "issue_reports__reported_by", "issue_reports__resolved_by",
            )
        params = self.request.query_params
        query = (params.get("q") or "").strip()
        if query:
            match = (
                Q(rider__phone__icontains=query) | Q(driver__phone__icontains=query)
                | Q(rider__first_name__icontains=query) | Q(driver__first_name__icontains=query)
                | Q(rider__last_name__icontains=query) | Q(driver__last_name__icontains=query)
                | Q(rider__username__icontains=query) | Q(driver__username__icontains=query)
            )
            try:
                match |= Q(id=uuid.UUID(query))
            except ValueError:
                pass
            queryset = queryset.filter(match)
        wanted_status = (params.get("status") or "").upper()
        if wanted_status in RideStatus.values:
            queryset = queryset.filter(status=wanted_status)
        if params.get("has_issue") == "open":
            queryset = queryset.filter(open_issues__gt=0)
        return queryset


class AdminRideIssueViewSet(viewsets.ReadOnlyModelViewSet):
    """Problem reports on OaziGo trips, oldest open first so nothing waits too long. ?status=resolved or ?status=all
    for the rest."""
    serializer_class = AdminRideIssueSerializer
    permission_classes = [IsAdminRole]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return RideIssueReport.objects.none()
        queryset = RideIssueReport.objects.select_related("ride", "reported_by", "resolved_by")
        if self.action != "list":
            # Resolving an already-resolved report must say so (400), not hide it (404).
            return queryset
        wanted = self.request.query_params.get("status", "open")
        if wanted == "open":
            return queryset.filter(status=RideIssueStatus.OPEN).order_by("created_at")
        if wanted == "resolved":
            return queryset.filter(status=RideIssueStatus.RESOLVED).order_by("-resolved_at")
        return queryset.order_by("-created_at")

    @extend_schema(request=dict, responses={200: AdminRideIssueSerializer, 400: dict})
    @action(detail=True, methods=["post"])
    def resolve(self, request, pk=None):
        report = self.get_object()
        notes = str(request.data.get("notes", "")).strip()[:1000]
        try:
            resolve_ride_issue(report=report, admin=request.user, notes=notes)
        except RideIssueNotAllowedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(AdminRideIssueSerializer(report).data)


def _infrastructure_errors() -> tuple:
    """Failures of the services payments depend on: the Redis client package missing, or its server unreachable."""
    errors: tuple = (ImportError,)
    try:
        from redis.exceptions import RedisError
    except ImportError:
        return errors
    return errors + (RedisError,)


class MarketplaceOrderViewSet(viewsets.ReadOnlyModelViewSet):
    """Buying or renting a marketplace listing through escrow: pay, seller hands over, buyer confirms.
    Only list is scoped to the caller; detail actions use an unscoped queryset with explicit checks so a
    deliberate 403 is not turned into a 404 (retrieve is overridden to still hide orders from outsiders)."""
    serializer_class = MarketplaceOrderSerializer
    permission_classes = [permissions.IsAuthenticated]
    queryset = MarketplaceOrder.objects.select_related(
        "listing__lister_user",
        "listing__warehouselisting",
        "listing__storelisting",
        "listing__businesslisting",
        "listing__carlisting",
        "listing__goodslisting",
        "buyer",
        "booking",
    )

    def get_queryset(self):
        queryset = super().get_queryset()
        if getattr(self, "swagger_fake_view", False):
            return queryset.none()
        if self.action != "list":
            return queryset
        from django.db.models import Q
        role = self.request.query_params.get("role")
        user = self.request.user
        if role == "buying":
            return queryset.filter(buyer=user)
        if role == "selling":
            return queryset.filter(listing__lister_user=user)
        return queryset.filter(Q(buyer=user) | Q(listing__lister_user=user))

    def retrieve(self, request, *args, **kwargs):
        order = self.get_object()
        if request.user.id not in (order.buyer_id, order.listing.lister_user_id):
            raise Http404
        return Response(self.get_serializer(order).data)

    def get_serializer_context(self):
        context = super().get_serializer_context()
        user = self.request.user
        if not getattr(self, "swagger_fake_view", False) and user.is_authenticated:
            from django.db.models import Q
            from social.models import Review
            from .models import MarketplaceReturnRequest
            context["my_reviews"] = {
                review.booking_id: review for review in Review.objects.filter(author=user, booking__marketplace_order__isnull=False)
            }
            # Newest first, so the first request seen for an order is the one shown.
            order_returns = {}
            for request in MarketplaceReturnRequest.objects.filter(Q(order__buyer=user) | Q(order__listing__lister_user=user)).order_by("-created_at")[:1000]:
                order_returns.setdefault(request.order_id, request)
            context["order_returns"] = order_returns
        return context

    @extend_schema(request=ShipmentUpdateSerializer, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    @action(detail=True, methods=["post"])
    def shipment(self, request, pk=None):
        """The seller posts where a delivered or couriered parcel is: courier, tracking number, status, and for the
        delivery a proof photo or note. The first update also hands the order over."""
        from .fulfilment import update_shipment
        data = ShipmentUpdateSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        return self._run(
            request, update_shipment, seller=request.user, status=v["status"], courier_name=v["courier_name"],
            tracking_number=v["tracking_number"], note=v["note"], proof_url=v["proof_url"],
        )

    @extend_schema(responses={200: dict, 404: dict})
    @action(detail=True, methods=["get"])
    def receipt(self, request, pk=None):
        """The order's receipt (buyer) or sales statement (seller, with the platform fee and payout) as a PDF;
        ?lang=fr for the French version."""
        from django.http import HttpResponse
        from .receipts import receipt_available, render_receipt_pdf
        order = self.get_object()
        if request.user.id not in (order.buyer_id, order.listing.lister_user_id) or not receipt_available(order):
            raise Http404
        lang = "fr" if request.query_params.get("lang") == "fr" else "en"
        response = HttpResponse(render_receipt_pdf(order, request.user, lang), content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="oaziland-order-{str(order.pk)[:8]}.pdf"'
        return response

    @extend_schema(request=ReturnRequestSerializer, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    @action(detail=True, methods=["post"], url_path="return-request")
    def return_request(self, request, pk=None):
        """The buyer asks for a refund, a partial refund or a replacement while the payment is still held."""
        from .fulfilment import request_return
        data = ReturnRequestSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        return self._run(
            request, request_return, buyer=request.user, kind=v["kind"], reason=v["reason"], description=v["description"],
            evidence_urls=v["evidence_urls"], requested_amount_xaf=v.get("requested_amount_xaf"),
        )

    @extend_schema(request=ReturnResponseSerializer, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    @action(detail=True, methods=["post"], url_path="return-respond")
    def return_respond(self, request, pk=None):
        """The seller accepts (paying the refund back, or agreeing a replacement) or rejects a return request."""
        from .fulfilment import respond_return
        data = ReturnResponseSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return self._run(request, respond_return, seller=request.user, accept=data.validated_data["decision"] == "ACCEPT", note=data.validated_data["note"])

    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    @action(detail=True, methods=["post"], url_path="return-withdraw")
    def return_withdraw(self, request, pk=None):
        from .fulfilment import withdraw_return
        return self._run(request, withdraw_return, buyer=request.user)

    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    @action(detail=True, methods=["post"], url_path="return-escalate")
    def return_escalate(self, request, pk=None):
        """The buyer sends a rejected or unanswered return request to support, which opens a dispute."""
        from .fulfilment import escalate_return
        return self._run(request, escalate_return, buyer=request.user)

    @extend_schema(request=OrderReviewSerializer, responses={201: MarketplaceOrderSerializer, 400: dict, 403: dict})
    @action(detail=True, methods=["post"])
    def review(self, request, pk=None):
        """The buyer reviews a completed order: a 1-5 score and an optional comment, shown on the listing as a
        verified purchase."""
        from .reviews import review_order, ReviewError
        order = self.get_object()
        if request.user.id != order.buyer_id:
            return Response({"detail": "Only the buyer can review this order."}, status=status.HTTP_403_FORBIDDEN)
        data = OrderReviewSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        try:
            review_order(order=order, buyer=request.user, score=data.validated_data["score"], text=data.validated_data["text"])
        except ReviewError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except ContentBlockedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        from engagement.services import evaluate_badges_for_user
        evaluate_badges_for_user(request.user)
        return Response(self.get_serializer(order).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=PlaceOrderSerializer, responses={202: MarketplaceOrderSerializer, 400: dict, 404: dict, 409: dict, 503: dict})
    def create(self, request, *args, **kwargs):
        from transactions.locks import get_booking_lock_client
        from payments.gateways import get_active_gateway
        input_serializer = PlaceOrderSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data
        listing = category_models()[data["category"]].objects.filter(pk=data["listing_id"]).first()
        if listing is None:
            return Response({"detail": "That listing was not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            order = place_order(
                listing=listing, buyer=request.user, lock_client=get_booking_lock_client(),
                payment_gateway=get_active_gateway(), phone_number=data["phone_number"],
                rental={key: data.get(key) for key in ("start_date", "end_date", "with_driver", "delivery")},
                offer_id=data.get("offer_id"),
                delivery={"method": data.get("delivery_method", ""), "address": data.get("delivery_address", "")},
                quantity=data.get("quantity", 1), coupon_code=data.get("coupon_code", ""), variant_id=data.get("variant_id"),
            )
        except ListingNotAvailableError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        except OrderError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except (RuntimeError, NotImplementedError, ValueError, *_infrastructure_errors()):
            logger.exception("Marketplace payment infrastructure is unavailable.")
            return Response(
                {"detail": "Payments are temporarily unavailable. Please try again later."},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return Response(self.get_serializer(order).data, status=status.HTTP_202_ACCEPTED)

    def get_permissions(self):
        if self.action == "create":
            return [IsKycVerified()]
        return super().get_permissions()

    def _run(self, request, func, **kwargs):
        order = self.get_object()
        try:
            func(order=order, **kwargs)
        except NotPartyToOrderError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except OrderError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        order.refresh_from_db()
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=["post"], url_path="hand-over")
    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def hand_over(self, request, pk=None):
        return self._run(request, mark_handed_over, seller=request.user)

    @action(detail=True, methods=["post"])
    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def approve(self, request, pk=None):
        """The owner of a car without instant booking accepts the renter's paid booking request."""
        return self._run(request, approve_rental_request, seller=request.user)

    @action(detail=True, methods=["post"])
    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def confirm(self, request, pk=None):
        return self._run(request, confirm_receipt, buyer=request.user)

    @action(detail=True, methods=["post"])
    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def cancel(self, request, pk=None):
        return self._run(request, cancel_order, buyer=request.user)

    @action(detail=True, methods=["post"])
    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def decline(self, request, pk=None):
        return self._run(request, decline_order, seller=request.user)

    @action(detail=True, methods=["post"])
    @extend_schema(request=OrderDisputeSerializer, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def dispute(self, request, pk=None):
        input_serializer = OrderDisputeSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        return self._run(request, dispute_order, user=request.user, reason=input_serializer.validated_data["reason"])

    @action(detail=True, methods=["post"], url_path="return-deposit")
    @extend_schema(request=None, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def return_deposit(self, request, pk=None):
        """The seller confirms the rental came back in good order, so the deposit goes back to the renter."""
        return self._run(request, return_deposit, seller=request.user)

    @action(detail=True, methods=["post"], url_path="claim-deposit")
    @extend_schema(request=OrderDisputeSerializer, responses={200: MarketplaceOrderSerializer, 400: dict, 403: dict})
    def claim_deposit(self, request, pk=None):
        """The seller reports a problem with the returned item; an admin then decides who gets the deposit."""
        input_serializer = OrderDisputeSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        return self._run(request, claim_deposit, seller=request.user, reason=input_serializer.validated_data["reason"])


class MarketplaceOfferViewSet(viewsets.ReadOnlyModelViewSet):
    """Offers on marketplace listings (see offers.py). The list is the caller's own (?role=buying|selling); detail
    actions check who may do what and answer 403 rather than hiding the offer."""
    permission_classes = [permissions.IsAuthenticated]
    queryset = MarketplaceOffer.objects.select_related("listing__lister_user", "buyer").prefetch_related("listing__media")

    def get_serializer_class(self):
        from .serializers import MarketplaceOfferSerializer
        return MarketplaceOfferSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        if getattr(self, "swagger_fake_view", False):
            return queryset.none()
        if self.action != "list":
            return queryset
        from django.db.models import Q
        user, role = self.request.user, self.request.query_params.get("role")
        if role == "buying":
            queryset = queryset.filter(buyer=user)
        elif role == "selling":
            queryset = queryset.filter(listing__lister_user=user)
        else:
            queryset = queryset.filter(Q(buyer=user) | Q(listing__lister_user=user))
        if self.request.query_params.get("listing_id"):
            try:
                queryset = queryset.filter(listing_id=uuid.UUID(self.request.query_params["listing_id"]))
            except ValueError:
                raise ValidationError({"listing_id": "Enter a valid id."})
        return queryset

    def retrieve(self, request, *args, **kwargs):
        offer = self.get_object()
        if request.user.id not in (offer.buyer_id, offer.listing.lister_user_id):
            raise Http404
        return Response(self.get_serializer(offer).data)

    @extend_schema(request=None, responses={201: dict, 400: dict, 404: dict})
    def create(self, request, *args, **kwargs):
        from .serializers import MakeOfferSerializer
        from .offers import make_offer, OfferError
        data = MakeOfferSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        listing = category_models()[data.validated_data["category"]].objects.filter(pk=data.validated_data["listing_id"]).first()
        if listing is None:
            return Response({"detail": "That listing was not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            offer = make_offer(listing=listing, buyer=request.user, amount_xaf=data.validated_data["amount_xaf"], message=data.validated_data["message"])
        except OfferError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self.get_serializer(offer).data, status=status.HTTP_201_CREATED)

    def _run(self, func, **kwargs):
        from .offers import OfferError
        offer = self.get_object()
        try:
            func(offer=offer, **kwargs)
        except PermissionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except OfferError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        offer.refresh_from_db()
        return Response(self.get_serializer(offer).data)

    @extend_schema(request=None, responses={200: dict, 400: dict, 403: dict})
    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        """The seller accepts the buyer's offer, or the buyer accepts the seller's counter-offer."""
        from .offers import accept_offer, accept_counter
        offer = self.get_object()
        if offer.status == "COUNTERED":
            return self._run(accept_counter, buyer=request.user)
        return self._run(accept_offer, seller=request.user)

    @extend_schema(request=None, responses={200: dict, 400: dict, 403: dict})
    @action(detail=True, methods=["post"])
    def decline(self, request, pk=None):
        """The seller declines the offer. (A buyer turning down a counter-offer uses withdraw.)"""
        from .offers import decline_offer
        return self._run(decline_offer, seller=request.user)

    @extend_schema(request=None, responses={200: dict, 400: dict, 403: dict})
    @action(detail=True, methods=["post"])
    def counter(self, request, pk=None):
        from .serializers import CounterOfferSerializer
        from .offers import counter_offer
        data = CounterOfferSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        return self._run(counter_offer, seller=request.user, amount_xaf=data.validated_data["amount_xaf"])

    @extend_schema(request=None, responses={200: dict, 400: dict, 403: dict})
    @action(detail=True, methods=["post"])
    def withdraw(self, request, pk=None):
        from .offers import withdraw_offer
        return self._run(withdraw_offer, buyer=request.user)


class MarketplaceBoostOptionsView(APIView):
    """The TOP boost lengths on sale and their unit prices (set by admins in the pricing editor)."""
    permission_classes = [permissions.AllowAny]

    @extend_schema(responses={200: dict})
    def get(self, request):
        from .boosts import boost_options
        return Response({"options": boost_options()})


class MarketplaceAuctionViewSet(viewsets.ReadOnlyModelViewSet):
    """Timed auctions on marketplace listings: browse live auctions, place atomic bids, and inspect bid history."""
    permission_classes = [permissions.AllowAny]

    def get_queryset(self):
        from .models import MarketplaceAuction
        return MarketplaceAuction.objects.select_related("listing", "highest_bidder").order_by("ends_at")

    def get_serializer_class(self):
        from .serializers import MarketplaceAuctionSerializer
        return MarketplaceAuctionSerializer

    def get_permissions(self):
        if self.action in ("create", "bid", "cancel", "checkout"):
            return [permissions.IsAuthenticated()]
        return [permissions.AllowAny()]

    @extend_schema(request=dict, responses={201: dict, 400: dict})
    def create(self, request):
        from django.shortcuts import get_object_or_404
        from .models import MarketplaceListingBase
        from .serializers import CreateAuctionSerializer
        from .auctions import AuctionError, create_auction

        data = CreateAuctionSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        listing = get_object_or_404(MarketplaceListingBase, id=data.validated_data["listing_id"])
        try:
            auction = create_auction(
                listing=listing,
                seller=request.user,
                starting_bid_xaf=data.validated_data["starting_bid_xaf"],
                reserve_price_xaf=data.validated_data.get("reserve_price_xaf"),
                min_increment_xaf=data.validated_data["min_increment_xaf"],
                starts_at=data.validated_data.get("starts_at"),
                ends_at=data.validated_data["ends_at"],
                anti_snipe_seconds=data.validated_data["anti_snipe_seconds"],
            )
        except AuctionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self.get_serializer(auction).data, status=status.HTTP_201_CREATED)

    @extend_schema(request=dict, responses={200: dict, 400: dict})
    @action(detail=True, methods=["post"])
    def bid(self, request, pk=None):
        from .serializers import PlaceBidSerializer, MarketplaceBidSerializer
        from .auctions import AuctionError, place_bid

        data = PlaceBidSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        try:
            auction, bid = place_bid(
                auction_id=pk,
                bidder=request.user,
                amount_xaf=data.validated_data["amount_xaf"],
            )
        except AuctionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({
            "auction": self.get_serializer(auction).data,
            "bid": MarketplaceBidSerializer(bid, context={"request": request}).data,
        })

    @extend_schema(responses={200: dict})
    @action(detail=True, methods=["get"])
    def bids(self, request, pk=None):
        from .serializers import MarketplaceBidSerializer
        auction = self.get_object()
        qs = auction.bids.select_related("bidder").order_by("-amount_xaf", "-created_at")[:30]
        return Response({"results": MarketplaceBidSerializer(qs, many=True, context={"request": request}).data})

    @extend_schema(request=None, responses={200: dict, 400: dict})
    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        from .auctions import AuctionError, cancel_auction
        auction = self.get_object()
        try:
            cancel_auction(auction=auction, seller=request.user)
        except AuctionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self.get_serializer(auction).data)

    @extend_schema(request=dict, responses={201: dict, 400: dict})
    @action(detail=True, methods=["post"])
    def checkout(self, request, pk=None):
        from transactions.locks import get_booking_lock_client
        from payments.gateways import get_active_gateway
        from .serializers import MarketplaceOrderSerializer
        from .auctions import AuctionError, checkout_auction

        phone_number = str(request.data.get("phone_number") or "")
        delivery = request.data.get("delivery")
        try:
            order = checkout_auction(
                auction_id=pk,
                buyer=request.user,
                lock_client=get_booking_lock_client(),
                payment_gateway=get_active_gateway(),
                phone_number=phone_number,
                delivery=delivery if isinstance(delivery, dict) else None,
            )
        except AuctionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(MarketplaceOrderSerializer(order).data, status=status.HTTP_201_CREATED)