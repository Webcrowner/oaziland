"""
events.views — venue search/browse (public) and event booking creation
(reuses create_event_booking's real availability-conflict checking).

VenueViewSet is no longer ReadOnlyModelViewSet — the real gap this
closes: no real venue owner could ever list their own property. New
venues start unverified (matching the field's own default).
"""
from django.db.models import Q
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.response import Response
from drf_spectacular.utils import extend_schema
from trust_safety.audit import audit_note
from .models import Venue, VenueSpace, EventBooking, Caterer
from .serializers import VenueSerializer, VenueCreateSerializer, EventBookingSerializer
from .services import create_event_booking, VenueUnavailableError, get_venue_financial_dashboard
from oaziland.permissions import IsKycVerified, IsAdminRole
from hotels.room_type_views import can_manage_place
from property.agent_listing import AgentListingError, RemoveAgentActionMixin, notify_landlord, resolve_landlord
from hotels.room_type_views import MineListMixin
from property.listing_state import ListingStateActionsMixin


class AdminCatererViewSet(viewsets.GenericViewSet):
    """Caterers are curated by the team (they have no owner account to request verification), so this is where one
    is marked verified. GET ?state=pending|verified|all (default pending) and ?q= (name or cuisine), paged.
    POST verify, or unverify, on one caterer."""
    permission_classes = [IsAdminRole]
    serializer_class = None
    queryset = Caterer.objects.all()

    @staticmethod
    def _row(caterer):
        rating = caterer.rating
        return {
            "id": str(caterer.pk), "name": caterer.name, "cuisine_type": caterer.cuisine_type, "verified": caterer.verified,
            "price_per_head_min_xaf": f"{caterer.price_per_head_min_xaf:.2f}", "price_per_head_max_xaf": f"{caterer.price_per_head_max_xaf:.2f}",
            "rating": round(float(rating), 2) if rating is not None else None, "review_count": caterer.reviews.count(),
        }

    def list(self, request):
        state = request.query_params.get("state", "pending")
        if state not in ("pending", "verified", "all"):
            return Response({"detail": "Unknown state."}, status=status.HTTP_400_BAD_REQUEST)
        queryset = Caterer.objects.all()
        if state != "all":
            queryset = queryset.filter(verified=(state == "verified"))
        for term in request.query_params.get("q", "").split()[:4]:
            queryset = queryset.filter(Q(name__icontains=term) | Q(cuisine_type__icontains=term))
        page = self.paginate_queryset(queryset.order_by("name"))
        return self.get_paginated_response([self._row(caterer) for caterer in page])

    def _set_verified(self, request, value: bool):
        caterer = self.get_object()
        audit_note(request, target_type="caterer", target_label=caterer.name)
        if caterer.verified == value:
            return Response({"detail": "This caterer is already verified." if value else "This caterer is not verified."}, status=status.HTTP_400_BAD_REQUEST)
        caterer.verified = value
        caterer.save(update_fields=["verified"])
        return Response(self._row(caterer))

    @action(detail=True, methods=["post"])
    def verify(self, request, pk=None):
        return self._set_verified(request, True)

    @action(detail=True, methods=["post"])
    def unverify(self, request, pk=None):
        return self._set_verified(request, False)


class VenueViewSet(MineListMixin, RemoveAgentActionMixin, ListingStateActionsMixin, viewsets.ModelViewSet):
    """Same real visibility pattern as HotelViewSet: list is public
    and verified-only PLUS the requester's own not-yet-verified
    venues, PLUS — for an admin — every venue regardless of verified
    status. Detail actions (photos, verify) use an unscoped queryset
    with their own explicit checks, the same lesson already applied
    repeatedly this session. `?mine=1` lists every venue the caller
    owns, unpaginated, for their dashboard."""
    serializer_class = VenueSerializer
    agent_kind = "venue"
    permission_classes = [permissions.IsAuthenticatedOrReadOnly]
    # Everything an owner changes goes through its own owner-checked action; a plain PUT/PATCH/DELETE would let any
    # signed-in user edit or delete someone else's venue.
    http_method_names = ["get", "post", "head", "options"]

    def mine_queryset(self, user):
        return Venue.objects.filter(Q(owner=user) | Q(listed_by=user)).select_related("owner__agent_profile", "listed_by", "quarter").prefetch_related("spaces__photos", "asset_photos").order_by("-created_at")

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Venue.objects.none()
        if self.wants_mine():
            return super().get_queryset()
        if self.action == "list":
            user = self.request.user
            if user.is_authenticated and hasattr(user, "admin_profile"):
                everything = Venue.objects.all().select_related("owner__agent_profile").prefetch_related("spaces__photos", "asset_photos").order_by("-created_at")
                # The review queue asks for only the venues still waiting, so they aren't buried past page 1.
                return everything.filter(verified=False) if self.request.query_params.get("verified") == "false" else everything
            from django.db.models import Q
            base = Q(verified=True, deleted_at__isnull=True)
            if user.is_authenticated:
                base |= Q(owner=user) | Q(listed_by=user)
            return Venue.objects.filter(base).select_related("owner__agent_profile").prefetch_related("spaces__photos", "asset_photos").order_by("-created_at")
        from trust_safety.report_targets import visible_places
        return visible_places(Venue.objects.select_related("owner__agent_profile").prefetch_related("spaces__photos", "asset_photos"), self.request.user)

    @extend_schema(request=VenueCreateSerializer, responses={201: VenueSerializer})
    def create(self, request, *args, **kwargs):
        input_serializer = VenueCreateSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        data = input_serializer.validated_data

        owner, listed_by = request.user, None
        if data.get("landlord", "").strip():
            try:
                owner = resolve_landlord(request.user, data["landlord"], "venue")
            except AgentListingError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            listed_by = request.user

        from django.db import transaction
        from .spaces import SpaceError, save_space

        try:
            with transaction.atomic():
                venue = Venue.objects.create(
                    owner=owner,
                    listed_by=listed_by,
                    quarter_id=data["quarter"],
                    type="EVENT_CENTER",
                    latitude=data.get("latitude"),
                    longitude=data.get("longitude"),
                )
                for space_data in data["spaces"]:
                    save_space(venue, space_data)
        except SpaceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        if listed_by is not None:
            notify_landlord(venue, listed_by, "venue")
        return Response(VenueSerializer(venue, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="spaces")
    def manage_spaces(self, request, pk=None):
        """Owner adds a bookable space, or updates one (send its "space" id). Returns the venue as guests see it."""
        from .spaces import SpaceError, save_space, space_for

        venue = self.get_object()
        if not can_manage_place(venue, request.user):
            return Response({"detail": "Only the venue's own owner can manage its spaces."}, status=status.HTTP_403_FORBIDDEN)
        try:
            space = space_for(venue, request.data.get("space")) if request.data.get("space") else None
            save_space(venue, request.data, space)
        except SpaceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(VenueSerializer(Venue.objects.get(pk=venue.pk)).data)

    @action(detail=True, methods=["post"], url_path="delete-space")
    def delete_space(self, request, pk=None):
        from .spaces import SpaceError, SpaceInUseError, delete_space, space_for

        venue = self.get_object()
        if not can_manage_place(venue, request.user):
            return Response({"detail": "Only the venue's own owner can manage its spaces."}, status=status.HTTP_403_FORBIDDEN)
        try:
            delete_space(space_for(venue, request.data.get("space")))
        except SpaceInUseError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_409_CONFLICT)
        except SpaceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(VenueSerializer(Venue.objects.get(pk=venue.pk)).data)

    @action(detail=True, methods=["post"], url_path="space-photos")
    def space_photos(self, request, pk=None):
        """Owner adds a photo to a space (upload to /api/media/upload/ first, send its "url"), or removes one
        ("remove": photo id). Returns the venue as guests see it."""
        from .spaces import SpaceError, add_space_photo, remove_space_photo, space_for

        venue = self.get_object()
        if not can_manage_place(venue, request.user):
            return Response({"detail": "Only the venue's own owner can manage its spaces."}, status=status.HTTP_403_FORBIDDEN)
        try:
            space = space_for(venue, request.data.get("space"))
            if request.data.get("remove") not in (None, ""):
                remove_space_photo(space, request.data.get("remove"))
            else:
                add_space_photo(space, request.data.get("url"))
        except SpaceError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(VenueSerializer(Venue.objects.get(pk=venue.pk)).data)

    @action(detail=True, methods=["post"], url_path="set-location")
    def set_location(self, request, pk=None):
        venue = self.get_object()
        if not can_manage_place(venue, request.user):
            return Response({"detail": "Only the venue owner can set its location."}, status=status.HTTP_403_FORBIDDEN)
        lat = request.data.get("latitude")
        lng = request.data.get("longitude")
        if lat is None or lng is None:
            return Response({"detail": "latitude and longitude are required."}, status=status.HTTP_400_BAD_REQUEST)
        venue.latitude = lat
        venue.longitude = lng
        venue.save(update_fields=["latitude", "longitude"])
        return Response({"id": str(venue.id), "latitude": str(venue.latitude), "longitude": str(venue.longitude)})

    @action(detail=True, methods=["post"], url_path="add-photo")
    def add_photo(self, request, pk=None):
        from property.models import PropertyAssetPhoto

        venue = self.get_object()
        if not can_manage_place(venue, request.user):
            return Response({"detail": "Only the venue's own owner can add photos to it."}, status=status.HTTP_403_FORBIDDEN)
        url = request.data.get("url")
        if not url:
            return Response({"detail": "url is required — upload the file to /api/media/upload/ first."}, status=status.HTTP_400_BAD_REQUEST)
        media_type = request.data.get("media_type", "PHOTO")
        is_first = not venue.asset_photos.exists()
        photo = PropertyAssetPhoto.objects.create(property_asset=venue, url=url, media_type=media_type, is_primary=is_first)
        return Response({"id": photo.id, "url": photo.url, "media_type": photo.media_type, "is_primary": photo.is_primary}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="remove-photo")
    def remove_photo(self, request, pk=None):
        from property.models import PropertyAssetPhoto

        venue = self.get_object()
        if not can_manage_place(venue, request.user):
            return Response({"detail": "Only the venue's own owner can remove its photos."}, status=status.HTTP_403_FORBIDDEN)
        photo_id = request.data.get("photo_id")
        deleted_count, _ = PropertyAssetPhoto.objects.filter(property_asset=venue, id=photo_id).delete()
        if deleted_count == 0:
            return Response({"detail": "Photo not found on this venue."}, status=status.HTTP_404_NOT_FOUND)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"], url_path="verify", permission_classes=[IsAdminRole])
    def verify(self, request, pk=None):
        """The real gap this closes: Venue.verified defaults to False
        on real creation (added this session), and nothing anywhere
        could ever flip it back to True. Admin-only, matching the
        same moderation posture already used for approving a property
        listing."""
        venue = self.get_object()
        venue.verified = True
        venue.save(update_fields=["verified"])
        return Response(VenueSerializer(venue).data)

    @extend_schema(request=None, responses={200: dict, 201: dict})
    @action(detail=True, methods=["get", "post"], url_path="reviews", permission_classes=[permissions.AllowAny])
    def reviews(self, request, pk=None):
        """Public reviews of this venue; organisers whose event here has taken place can add one."""
        from property.place_reviews import place_reviews_response
        return place_reviews_response(request, "venue", self.get_object())

    @action(detail=True, methods=["get"], url_path="financial-dashboard")
    def financial_dashboard(self, request, pk=None):
        """A real gap this closes: get_venue_financial_dashboard()
        already computed real revenue/bookings trends, outstanding
        balances, and escrow status, but nothing ever exposed it."""
        venue = self.get_object()
        if venue.owner_id != request.user.id and not hasattr(request.user, "admin_profile"):
            return Response({"detail": "Only the venue's own owner can view its financial dashboard."}, status=status.HTTP_403_FORBIDDEN)
        return Response(get_venue_financial_dashboard(venue))


class EventBookingViewSet(viewsets.ModelViewSet):
    serializer_class = EventBookingSerializer
    # Bookings change only through their own actions (pay, cancel, complete...), which enforce who may do what and
    # keep the money consistent; a plain PUT/PATCH/DELETE would let the organiser rewrite the price or status.
    http_method_names = ["get", "post", "head", "options"]

    def get_permissions(self):
        if self.action == "create":
            return [IsKycVerified()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return EventBooking.objects.none()
        # The venue's own owner can also reach their bookings (needed for
        # the "complete" action below) — not just the organiser who made them.
        from django.db.models import Q
        user = self.request.user
        return EventBooking.objects.filter(
            Q(organiser=user) | Q(venue_space__venue__owner=user)
        ).order_by("-created_at")

    def create(self, request, *args, **kwargs):
        try:
            venue_space = VenueSpace.objects.get(id=request.data.get("venue_space"))
            booking = create_event_booking(
                organiser=request.user, venue_space=venue_space, event_type=request.data.get("event_type"),
                event_date=request.data.get("event_date"), start_time=request.data.get("start_time"),
                end_time=request.data.get("end_time"), guest_count=request.data.get("guest_count"),
            )
        except VenueSpace.DoesNotExist:
            return Response({"detail": "Unknown venue space."}, status=status.HTTP_404_NOT_FOUND)
        except VenueUnavailableError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        return Response(EventBookingSerializer(booking).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path="pay-deposit")
    def pay_deposit(self, request, pk=None):
        """Pays the 30% deposit through the shared Booking/PaymentEscrow flow. 200 once confirmed (sandbox);
        202 while the payer approves on their phone and the provider's webhook confirms it."""
        return self._pay(request, "deposit")

    @action(detail=True, methods=["post"], url_path="pay-balance")
    def pay_balance(self, request, pk=None):
        """Collects the remaining balance; same 200 / 202 behaviour as pay-deposit."""
        return self._pay(request, "balance")

    def _pay(self, request, part):
        from .services import confirm_event_booking_deposit, confirm_event_booking_balance, EventPaymentError
        from transactions.locks import get_booking_lock_client
        from payments.gateways import get_active_gateway

        event_booking = self.get_object()
        if event_booking.organiser_id != request.user.id:
            return Response({"detail": "Only the organiser can pay for this booking."}, status=status.HTTP_403_FORBIDDEN)
        phone_number = request.data.get("phone_number")
        if not phone_number:
            return Response({"detail": "phone_number is required."}, status=status.HTTP_400_BAD_REQUEST)
        pay = confirm_event_booking_deposit if part == "deposit" else confirm_event_booking_balance
        try:
            event_booking, escrow = pay(
                event_booking=event_booking, lock_client=get_booking_lock_client(),
                payment_gateway=get_active_gateway(), phone_number=phone_number,
            )
        except EventPaymentError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        return Response(
            EventBookingSerializer(event_booking, context={"request": request}).data,
            status=status.HTTP_200_OK if escrow is not None else status.HTTP_202_ACCEPTED,
        )

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        """Venue-owner-only, once the event is over: settles the event and releases both payments to the venue's
        wallet. (If the owner does nothing, they are paid automatically 48 hours after the event ends.)"""
        from .lifecycle import complete_as_owner, EventStateError

        event_booking = self.get_object()
        if event_booking.venue_space.venue.owner_id != request.user.id:
            return Response({"detail": "Only this venue's own owner can mark an event complete."}, status=status.HTTP_403_FORBIDDEN)
        return self._lifecycle(request, lambda: complete_as_owner(event_booking, owner=request.user))

    @action(detail=True, methods=["post"])
    def cancel(self, request, pk=None):
        """The organiser cancels (free until 7 days before the event, or within 15 minutes of paying; later the
        venue keeps the deposit), or the venue owner cancels and the organiser is refunded in full."""
        from .lifecycle import cancel_event_booking

        event_booking = self.get_object()
        return self._lifecycle(request, lambda: cancel_event_booking(event_booking, by=request.user))

    @action(detail=True, methods=["post"], url_path="confirm-event")
    def confirm_event(self, request, pk=None):
        """The organiser confirms the event went well, paying the venue at once."""
        from .lifecycle import confirm_event

        event_booking = self.get_object()
        return self._lifecycle(request, lambda: confirm_event(event_booking, organiser=request.user))

    @action(detail=True, methods=["post"])
    def dispute(self, request, pk=None):
        """The organiser reports a problem with the event: the held money is frozen until an admin decides."""
        from .lifecycle import dispute_event

        event_booking = self.get_object()
        reason = request.data.get("reason", "")
        return self._lifecycle(request, lambda: dispute_event(event_booking, organiser=request.user, reason=reason))

    def _lifecycle(self, request, run):
        from .lifecycle import EventStateError

        try:
            event_booking = run()
        except EventStateError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        event_booking.refresh_from_db()
        return Response(EventBookingSerializer(event_booking, context={"request": request}).data, status=status.HTTP_200_OK)
