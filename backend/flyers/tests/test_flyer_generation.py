"""
Tests proving the flyer feature actually works end-to-end: a real image
file is generated, and — the strongest possible proof — the QR code
embedded in it is DECODED using a real scanner library and confirmed to
point to the correct URL, for every QR target type the feature supports.
"""
import pytest
import uuid
from django.conf import settings
from PIL import Image
from pyzbar.pyzbar import decode as decode_qr

from identity.models import User
from flyers.models import FlyerCategory, FinishLevel, QrTargetType
from flyers.services import generate_flyer, resolve_qr_target_url


def _decode_flyer_qr(flyer):
    """Opens the actual generated flyer file and scans it with a real
    QR decoder — proving the code is genuinely readable and correct,
    not just that some image bytes were written to disk."""
    flyer.generated_image.open()
    image = Image.open(flyer.generated_image)
    decoded = decode_qr(image)
    flyer.generated_image.close()
    assert len(decoded) == 1, "Expected exactly one scannable QR code in the flyer"
    return decoded[0].data.decode("utf-8")


@pytest.mark.django_db
def test_room_for_rent_flyer_qr_decodes_to_the_correct_listing_url():
    landlord = User.objects.create(username="flyer_landlord", phone="+237699995001")
    listing_id = uuid.uuid4()

    flyer = generate_flyer(
        created_by=landlord, category=FlyerCategory.ROOM_FOR_RENT, finish_level=FinishLevel.MODERN,
        headline_details="Bastos, 25,000 XAF/month", company_name="Glorentech",
        qr_target_type=QrTargetType.SINGLE_LISTING, qr_target_id=listing_id,
    )

    assert flyer.generated_image.name  # a real file was saved
    assert flyer.generated_image.size > 1000  # not an empty/corrupt file

    decoded_url = _decode_flyer_qr(flyer)
    assert decoded_url == f"{settings.WEB_BASE_URL}/listing/{listing_id}"
    assert decoded_url == flyer.qr_target_url


@pytest.mark.django_db
def test_land_for_sale_flyer_has_no_finish_level_and_correct_qr():
    """Land has no 'modern/not modern' distinction — finish_level
    should be blank, and the QR still correctly targets the listing."""
    landlord = User.objects.create(username="flyer_landlord_2", phone="+237699995002")
    listing_id = uuid.uuid4()

    flyer = generate_flyer(
        created_by=landlord, category=FlyerCategory.LAND_FOR_SALE,
        headline_details="500 sqm, Titre Foncier, Mbankomo",
        qr_target_type=QrTargetType.SINGLE_LISTING, qr_target_id=listing_id,
    )

    assert flyer.finish_level == ""
    decoded_url = _decode_flyer_qr(flyer)
    assert decoded_url == f"{settings.WEB_BASE_URL}/listing/{listing_id}"


@pytest.mark.django_db
def test_agent_profile_flyer_qr_links_to_full_portfolio_not_one_listing():
    """The founder's explicit 'can still be under a particular profile'
    requirement — a flyer can point at an agent's WHOLE portfolio."""
    from identity.models import AgentProfile
    agent = User.objects.create(username="flyer_agent", phone="+237699995003")
    AgentProfile.objects.create(user=agent, agent_commission_percent=5)

    flyer = generate_flyer(
        created_by=agent, category=FlyerCategory.APARTMENT_FOR_RENT, finish_level=FinishLevel.MODERN,
        headline_details="Multiple units available",
        qr_target_type=QrTargetType.AGENT_PROFILE, qr_target_id=agent.id,
    )

    decoded_url = _decode_flyer_qr(flyer)
    assert decoded_url == f"{settings.WEB_BASE_URL}/agents/{agent.id}"  # the real route (plural), not /agent/
    assert "listing" not in decoded_url  # correctly NOT pointing to a single listing


@pytest.mark.django_db
def test_profile_flyers_only_use_pages_that_exist():
    """An agency's page is keyed by its own id; anyone without a dedicated page (a landlord) gets /user/<id>."""
    from identity.models import AgencyProfile
    agency_user = User.objects.create(username="flyer_agency_page", phone="+237699995006")
    agency = AgencyProfile.objects.create(user=agency_user, registration_number="RC-FLYER-1", agency_commission_percent=10)
    landlord = User.objects.create(username="flyer_plain_landlord", phone="+237699995007")

    assert resolve_qr_target_url(qr_target_type=QrTargetType.AGENCY_PROFILE, qr_target_id=agency_user.id) == f"{settings.WEB_BASE_URL}/agencies/{agency.pk}"
    assert resolve_qr_target_url(qr_target_type=QrTargetType.AGENCY_PROFILE, qr_target_id=landlord.id) == f"{settings.WEB_BASE_URL}/user/{landlord.id}"
    assert resolve_qr_target_url(qr_target_type=QrTargetType.AGENT_PROFILE, qr_target_id=landlord.id) == f"{settings.WEB_BASE_URL}/user/{landlord.id}"


@pytest.mark.django_db
def test_share_link_returns_the_site_link_and_a_scannable_qr_for_our_own_pages_only():
    import base64
    import io
    from rest_framework.test import APIClient

    client = APIClient()
    ok = client.get("/api/share-link/", {"path": "/en/marketplace/shop/abc"})
    assert ok.status_code == 200 and ok.data["url"] == f"{settings.WEB_BASE_URL}/en/marketplace/shop/abc"
    image = Image.open(io.BytesIO(base64.b64decode(ok.data["qr"].split(",", 1)[1])))
    assert decode_qr(image)[0].data.decode() == ok.data["url"]

    for bad in ("", "https://evil.example/x", "//evil.example", "en/no-leading-slash", "/x" + "a" * 400):
        assert client.get("/api/share-link/", {"path": bad}).status_code == 400


@pytest.mark.django_db
def test_quarter_search_flyer_qr_links_to_filtered_search():
    """The founder's 'view so many properties according to his search'
    requirement — a flyer can point at a filtered search, not a
    specific property or profile at all."""
    agency_user = User.objects.create(username="flyer_agency", phone="+237699995004")
    quarter_id = uuid.uuid4()

    flyer = generate_flyer(
        created_by=agency_user, category=FlyerCategory.SHOP_FOR_RENT,
        headline_details="Several shops available in this district",
        qr_target_type=QrTargetType.QUARTER_SEARCH, quarter_id=quarter_id,
    )

    decoded_url = _decode_flyer_qr(flyer)
    assert f"quarter={quarter_id}" in decoded_url
    assert "category=SHOP_FOR_RENT" in decoded_url


@pytest.mark.django_db
def test_technician_can_generate_a_flyer_too():
    """The founder explicitly listed technician among who should be
    able to generate these — confirming no role restriction blocks it."""
    from identity.models import TechnicianProfile
    tech_user = User.objects.create(username="flyer_technician", phone="+237699995005")
    TechnicianProfile.objects.create(user=tech_user)

    flyer = generate_flyer(
        created_by=tech_user, category=FlyerCategory.HOUSE_FOR_RENT, finish_level=FinishLevel.STANDARD,
        qr_target_type=QrTargetType.AGENT_PROFILE, qr_target_id=tech_user.id,
    )
    assert flyer.created_by == tech_user


def test_resolve_qr_target_url_rejects_unknown_type():
    with pytest.raises(ValueError):
        resolve_qr_target_url(qr_target_type="NOT_A_REAL_TYPE")
