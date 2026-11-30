"""
property.agent_listing — an agent listing a hotel, guest house or venue for its landlord.

The landlord stays the owner (and is the one paid for every booking: escrow pays the owner); the agent, recorded as
`listed_by`, can set up rooms/spaces, name, location and photos until the owner removes them. Shared by every kind
of place that supports it, so the rules and the notices are the same everywhere.
"""
from rest_framework import serializers, status
from rest_framework.decorators import action
from rest_framework.response import Response

from notifications.services import notify


class AgentListingError(Exception):
    pass


def resolve_landlord(agent, identifier: str, kind: str):
    """The account of the landlord an agent lists a `kind` ("hotel", "guest house", "venue") for, by phone or username."""
    from student_hostels.management import find_student  # the same phone-or-username lookup hostels use

    if getattr(agent, "agent_profile", None) is None:
        raise AgentListingError(f"Only registered agents can list a {kind} for a landlord.")
    landlord = find_student(identifier)
    if landlord is None:
        raise AgentListingError(
            "No Oaziland account has that phone number or username. Ask the landlord to create an account first: "
            "they are the one paid for bookings."
        )
    if landlord.pk == agent.pk:
        raise AgentListingError(f"To list your own {kind}, leave the landlord field empty.")
    return landlord


def _label(place, kind: str) -> str:
    name = getattr(place, "name", "") or ""
    return name or f"your {kind} in {place.quarter.name}"


def notify_landlord(place, agent, kind: str) -> None:
    agent_name = agent.full_name or agent.username
    notify(
        recipient=place.owner, notification_type="PLACE_LISTED_FOR_YOU", title=f"An agent listed your {kind}",
        message=(
            f"{agent_name} listed {_label(place, kind)} on Oaziland for you. You are the owner and every booking is paid to you. "
            "It goes live once Oaziland has reviewed it. The agent can manage it; you can remove their access at any time. "
            "To withdraw your earnings you will need to complete identity verification (KYC)."
        ),
        related_reference=str(place.pk),
    )


def notify_agent_removed(place, agent, kind: str) -> None:
    notify(
        recipient=agent, notification_type="PLACE_ACCESS_REMOVED", title=f"{kind.capitalize()} access removed",
        message=f"The owner of {getattr(place, 'name', '') or f'a {kind} you listed'} removed your access to it.",
        related_reference=str(place.pk),
    )


class AgentListedFieldsMixin(serializers.Serializer):
    """`listed_by_name` and `my_access` for a place that agents can list for a landlord."""
    listed_by_name = serializers.CharField(source="listed_by.full_name", read_only=True, default=None)
    my_access = serializers.SerializerMethodField()

    def get_my_access(self, place) -> str | None:
        """"owner", "agent" (listed it for the owner) or None for everyone else."""
        user = getattr(self.context.get("request"), "user", None)
        if not (user and user.is_authenticated):
            return None
        if place.owner_id == user.id:
            return "owner"
        return "agent" if place.listed_by_id == user.id else None


class RemoveAgentActionMixin:
    """`POST .../remove-agent/`: the owner takes back full control from the agent who listed the place for them.
    The viewset sets `agent_kind` ("hotel", "venue"...)."""
    agent_kind = "place"

    @action(detail=True, methods=["post"], url_path="remove-agent")
    def remove_agent(self, request, pk=None):
        place = self.get_object()
        if place.owner_id != request.user.id:
            return Response({"detail": "Only the owner can remove the agent."}, status=status.HTTP_403_FORBIDDEN)
        agent = place.listed_by
        if agent is None:
            return Response({"detail": f"No agent manages this {self.agent_kind}."}, status=status.HTTP_400_BAD_REQUEST)
        place.listed_by = None
        place.save(update_fields=["listed_by"])
        notify_agent_removed(place, agent, self.agent_kind)
        return Response(self.get_serializer(place, context={**self.get_serializer_context(), "for_owner": True}).data)
