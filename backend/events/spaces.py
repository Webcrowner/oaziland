"""
events.spaces — the owner's side of a venue's bookable spaces (Main Hall, Garden, Boardroom…): add one, change
its capacities and hourly price, or remove it. Validation lives here so the endpoint stays thin.
"""
from decimal import Decimal, InvalidOperation

from django.core.exceptions import ValidationError

from .models import VenueSpace, VenueSpacePhoto

MAX_PHOTOS = 12
CAPACITY_FIELDS = ("capacity_theatre", "capacity_banquet", "capacity_cocktail", "capacity_classroom")
CATERING_POLICIES = {value for value, _label in VenueSpace._meta.get_field("catering_policy").choices}
MAX_CAPACITY = 100_000
MAX_PRICE = Decimal("99999999.99")


class SpaceError(Exception):
    """Something the owner can fix; its message is shown to them."""


class SpaceInUseError(SpaceError):
    """The space can't go because bookings point at it (HTTP 409)."""


def space_for(venue, space_id) -> VenueSpace:
    try:
        return venue.spaces.get(pk=space_id)
    except (VenueSpace.DoesNotExist, ValidationError, ValueError, TypeError):
        raise SpaceError("That space isn't part of this venue.") from None


def _capacity(value, field):
    if value in (None, ""):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise SpaceError(f"{field.replace('_', ' ').capitalize()} must be a whole number.") from None
    if not 1 <= number <= MAX_CAPACITY:
        raise SpaceError(f"{field.replace('_', ' ').capitalize()} must be between 1 and {MAX_CAPACITY}.")
    return number


def save_space(venue, data, space: VenueSpace | None = None) -> VenueSpace:
    """Creates a space (name and price required) or updates `space`, changing only the fields present in `data`."""
    fields = {}

    if "space_name" in data or space is None:
        name = str(data.get("space_name") or "").strip()
        if not name:
            raise SpaceError("Give the space a name.")
        fields["space_name"] = name[:200]

    if "base_price_per_hour_xaf" in data or space is None:
        try:
            price = Decimal(str(data.get("base_price_per_hour_xaf")))
        except (InvalidOperation, ValueError):
            raise SpaceError("Enter the hourly price as a number.") from None
        if not price.is_finite() or price <= 0 or price > MAX_PRICE:
            raise SpaceError("The hourly price must be greater than zero.")
        fields["base_price_per_hour_xaf"] = price.quantize(Decimal("0.01"))

    for field in CAPACITY_FIELDS:
        if field in data:
            fields[field] = _capacity(data.get(field), field)

    if "catering_policy" in data:
        if data.get("catering_policy") not in CATERING_POLICIES:
            raise SpaceError("Unknown catering policy.")
        fields["catering_policy"] = data["catering_policy"]

    if "setup_buffer_hours" in data:
        try:
            buffer_hours = int(data.get("setup_buffer_hours"))
        except (TypeError, ValueError):
            raise SpaceError("Setup time must be a whole number of hours.") from None
        if not 0 <= buffer_hours <= 24:
            raise SpaceError("Setup time must be between 0 and 24 hours.")
        fields["setup_buffer_hours"] = buffer_hours

    if space is None:
        return VenueSpace.objects.create(venue=venue, **fields)
    for name, value in fields.items():
        setattr(space, name, value)
    space.save(update_fields=list(fields))
    return space


def add_space_photo(space: VenueSpace, url) -> VenueSpacePhoto:
    url = str(url or "").strip()
    if not url.startswith(("http://", "https://")) or len(url) > 500:
        raise SpaceError("Upload the photo first.")
    if space.photos.count() >= MAX_PHOTOS:
        raise SpaceError(f"A space can have up to {MAX_PHOTOS} photos.")
    position = (space.photos.order_by("-position").values_list("position", flat=True).first() or 0) + 1
    return VenueSpacePhoto.objects.create(space=space, url=url, position=position)


def remove_space_photo(space: VenueSpace, photo_id) -> None:
    try:
        photo_id = int(photo_id)
    except (TypeError, ValueError):
        raise SpaceError("That photo was not found on this space.") from None
    deleted, _ = VenueSpacePhoto.objects.filter(space=space, pk=photo_id).delete()
    if not deleted:
        raise SpaceError("That photo was not found on this space.")


def delete_space(space: VenueSpace) -> None:
    """A venue keeps at least one space, and a space with bookings stays so those bookings keep their record."""
    if space.venue.spaces.count() <= 1:
        raise SpaceError("A venue needs at least one space. Add the new one first, then remove this one.")
    if space.bookings.exists():
        raise SpaceInUseError("This space has bookings, so it can't be removed.")
    space.delete()
