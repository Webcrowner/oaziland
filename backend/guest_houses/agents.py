"""
guest_houses.agents — an agent listing a guest house for its landlord, and the notices around admin review.

Like a student hostel, the landlord stays the owner (and is the one paid for every booking: escrow pays the owner);
the agent, recorded as `listed_by`, can set up the rooms, name, location and photos until the owner removes them.
"""
from notifications.services import notify


class GuestHouseAgentError(Exception):
    pass


def resolve_landlord(agent, identifier: str):
    """The account of the landlord an agent lists for, found by phone number or username."""
    from student_hostels.management import find_student  # the same phone-or-username lookup hostels use

    if getattr(agent, "agent_profile", None) is None:
        raise GuestHouseAgentError("Only registered agents can list a guest house for a landlord.")
    landlord = find_student(identifier)
    if landlord is None:
        raise GuestHouseAgentError(
            "No Oaziland account has that phone number or username. Ask the landlord to create an account first: "
            "they are the one paid for bookings."
        )
    if landlord.pk == agent.pk:
        raise GuestHouseAgentError("To list your own guest house, leave the landlord field empty.")
    return landlord


def _label(guest_house) -> str:
    return guest_house.name or f"your guest house in {guest_house.quarter.name}"


def notify_landlord(guest_house, agent) -> None:
    agent_name = agent.full_name or agent.username
    notify(
        recipient=guest_house.owner, notification_type="GUEST_HOUSE_LISTED_FOR_YOU", title="An agent listed your guest house",
        message=(
            f"{agent_name} listed {_label(guest_house)} on Oaziland for you. You are the owner and every booking is paid to you. "
            "It goes live once Oaziland has reviewed it. The agent can manage its rooms; you can remove their access at any time. "
            "To withdraw your earnings you will need to complete identity verification (KYC)."
        ),
        related_reference=str(guest_house.pk),
    )


def notify_review_result(guest_house, *, approved: bool) -> None:
    recipients = {guest_house.owner}
    if guest_house.listed_by is not None:
        recipients.add(guest_house.listed_by)
    for recipient in recipients:
        if approved:
            title, message = "Your guest house is live", f"Oaziland approved {_label(guest_house)}. Guests can now find and book it."
        else:
            title, message = "Guest house back in review", f"{_label(guest_house)} was sent back to review and is hidden until Oaziland approves it again."
        notify(
            recipient=recipient, notification_type="GUEST_HOUSE_REVIEWED", title=title, message=message,
            related_reference=str(guest_house.pk),
        )


def notify_agent_removed(guest_house, agent) -> None:
    notify(
        recipient=agent, notification_type="GUEST_HOUSE_ACCESS_REMOVED", title="Guest house access removed",
        message=f"The owner of {guest_house.name or 'a guest house you listed'} removed your access to it.",
        related_reference=str(guest_house.pk),
    )
