"""
property.listing_state — an owner taking their own hotel, guest house, venue or student hostel off the public listings,
and putting it back.

Taking down hides the place (deleted_at, the same switch support uses after a confirmed report) and stops new
bookings; reservations already made are honoured and stay visible to their guests. Nothing is deleted, because
bookings, payments and reviews point at the place.

A place support took down is not the owner's to put back: only a take-down the owner made themselves (flagged with
unlisted_by_owner) can be reversed from the owner's side.
"""
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import action
from rest_framework.response import Response

LIVE, UNLISTED, TAKEN_DOWN = "live", "unlisted", "taken_down"


class ListingStateError(Exception):
    """Something the owner can read and act on; its message is shown to them."""


def listing_state(place) -> str:
    if place.deleted_at is None:
        return LIVE
    return UNLISTED if place.unlisted_by_owner else TAKEN_DOWN


def unlist(place) -> None:
    state = listing_state(place)
    if state == TAKEN_DOWN:
        raise ListingStateError("This place was taken down by Oaziland support, so it is already off the listings.")
    if state == UNLISTED:
        return
    place.deleted_at = timezone.now()
    place.unlisted_by_owner = True
    place.save(update_fields=["deleted_at", "unlisted_by_owner"])


def relist(place) -> None:
    state = listing_state(place)
    if state == TAKEN_DOWN:
        raise ListingStateError("This place was taken down by Oaziland support after a report. Contact support to have it restored.")
    if state == LIVE:
        return
    place.deleted_at = None
    place.unlisted_by_owner = False
    place.save(update_fields=["deleted_at", "unlisted_by_owner"])


class ListingStateActionsMixin:
    """`POST .../unlist/` and `POST .../relist/` for the place's owner (or an admin). Answers with the new state."""

    def _change_listing(self, request, change):
        place = self.get_object()
        if place.owner_id != request.user.id and not hasattr(request.user, "admin_profile"):
            return Response({"detail": "Only the owner can take this place down or put it back."}, status=status.HTTP_403_FORBIDDEN)
        try:
            change(place)
        except ListingStateError as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"id": str(place.pk), "listing_state": listing_state(place)})

    @action(detail=True, methods=["post"])
    def unlist(self, request, pk=None):
        return self._change_listing(request, unlist)

    @action(detail=True, methods=["post"])
    def relist(self, request, pk=None):
        return self._change_listing(request, relist)
