"""Admin review of technicians: verify, reject, revoke, with notifications."""
import pytest
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from identity.models import User, TechnicianProfile, KYCProfile, VerificationStatus, AdminProfile
from notifications.models import Notification
from services.models import ServiceCategory, ServiceRequest, ServiceRequestStatus

LOC = {"latitude": "3.8481234", "longitude": "11.5021234"}
DOC = ["https://example.com/cert.jpg"]


def _photo(name="id.png"):
    """A small real PNG, as an upload."""
    import io

    from django.core.files.uploadedfile import SimpleUploadedFile
    from PIL import Image
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(buffer, format="PNG")
    return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/png")


def _media(path):
    """A file stored through Oaziland's own upload endpoint."""
    from django.conf import settings
    return f"{settings.BACKEND_BASE_URL.rstrip('/')}/media/{path}"


def _client(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {RefreshToken.for_user(user).access_token}")
    return client


@pytest.fixture
def admin(db):
    user = User.objects.create(username="tr_admin", phone="+237699111001", is_staff=True, is_superuser=True)
    AdminProfile.objects.get_or_create(user=user)
    return user


def _technician(name, phone, verified=False, credentials=DOC):
    user = User.objects.create(username=name, phone=phone)
    profile = TechnicianProfile.objects.create(
        user=user, is_verified=verified, specialties=[ServiceCategory.PLUMBING], credential_urls=credentials,
    )
    return user, profile


@pytest.mark.django_db
def test_verifying_notifies_the_technician(admin):
    user, profile = _technician("tr_a", "+237699111002")
    assert _client(admin).post(f"/api/admin/technicians/{profile.id}/verify/").status_code == 200
    profile.refresh_from_db()
    assert profile.is_verified is True
    assert profile.reviewed_at is not None
    assert Notification.objects.filter(recipient=user, notification_type="TECHNICIAN_VERIFIED").exists()
    assert _client(admin).post(f"/api/admin/technicians/{profile.id}/verify/").status_code == 400


@pytest.mark.django_db
def test_rejecting_removes_it_from_pending_and_tells_the_technician_why(admin):
    user, profile = _technician("tr_b", "+237699111003")
    admin_client = _client(admin)
    assert admin_client.post(f"/api/admin/technicians/{profile.id}/reject/", {}, format="json").status_code == 400  # reason required
    assert admin_client.post(f"/api/admin/technicians/{profile.id}/reject/", {"reason": "Certificate is blurry"}, format="json").status_code == 200

    assert [t["id"] for t in admin_client.get("/api/admin/technicians/").data["results"]] == []
    rejected = admin_client.get("/api/admin/technicians/", {"status": "rejected"}).data["results"]
    assert [t["id"] for t in rejected] == [profile.id]
    assert rejected[0]["rejection_reason"] == "Certificate is blurry"
    note = Notification.objects.get(recipient=user, notification_type="TECHNICIAN_REJECTED")
    assert "Certificate is blurry" in note.message

    mine = _client(user).get("/api/my-technician-profile/").data
    assert mine["rejection_reason"] == "Certificate is blurry"


@pytest.mark.django_db
def test_uploading_a_document_puts_a_rejected_application_back_in_the_queue(admin):
    user, profile = _technician("tr_c", "+237699111004")
    _client(admin).post(f"/api/admin/technicians/{profile.id}/reject/", {"reason": "Blurry"}, format="json")
    saved = _client(user).post("/api/my-technician-credentials/", {"file": _photo()}, format="multipart")
    assert saved.status_code == 201
    assert saved.data["rejection_reason"] == ""
    pending = _client(admin).get("/api/admin/technicians/").data["results"]
    assert [t["id"] for t in pending] == [profile.id]
    assert Notification.objects.filter(recipient=admin, notification_type="TECHNICIAN_APPLICATION").count() == 1
    profile.credential_files.all().delete()


@pytest.mark.django_db
def test_portfolio_photos_must_be_files_uploaded_to_oaziland():
    user, profile = _technician("tr_links", "+237699111020", credentials=[])
    refused = _client(user).put("/api/my-technician-documents/", {"portfolio_urls": ["https://evil.example.com/phish.jpg"]}, format="json")
    assert refused.status_code == 400 and "portfolio_urls" in refused.data
    profile.refresh_from_db()
    assert profile.portfolio_urls == []


@pytest.mark.django_db
def test_credentials_are_private_files_reachable_only_through_signed_links(admin):
    from django.conf import settings
    from services.credentials import make_link

    user, profile = _technician("tr_private", "+237699111021", credentials=[])
    client = _client(user)
    created = client.post("/api/my-technician-credentials/", {"file": _photo()}, format="multipart")
    assert created.status_code == 201
    credential = profile.credential_files.get()

    # Stored outside the publicly served media folder, under a random name.
    assert str(settings.MEDIA_ROOT) not in str(credential.file.path)
    assert "tr_private" not in credential.file.name

    # The technician and the admin both get working links; anonymous visitors only get them if they hold one.
    mine = client.get("/api/my-technician-profile/").data
    assert len(mine["credentials"]) == 1 and mine["credential_urls"] == [mine["credentials"][0]["url"]]
    seen_by_admin = _client(admin).get("/api/admin/technicians/").data["results"][0]
    assert len(seen_by_admin["credential_urls"]) == 1
    opened = APIClient().get(seen_by_admin["credential_urls"][0])
    assert opened.status_code == 200 and opened["Content-Type"] == "image/png"
    assert opened["Cache-Control"] == "private, no-store" and opened["X-Content-Type-Options"] == "nosniff"
    opened.close()  # release the file handle, as a real server does when the download ends

    # Guessing or tampering gets nothing, and the public directory never lists credentials.
    assert APIClient().get("/api/technician-credential-file/").status_code == 404
    assert APIClient().get("/api/technician-credential-file/?token=forged").status_code == 404
    token = make_link(credential).split("token=")[1]
    assert APIClient().get(f"/api/technician-credential-file/?token={token}x").status_code == 404
    assert "credential" not in str(APIClient().get("/api/technicians/").data)

    # A removed document stops working at once, and its file leaves the disk.
    path = credential.file.path
    assert client.delete(f"/api/my-technician-credentials/{credential.id}/").status_code == 200
    assert APIClient().get(mine["credential_urls"][0]).status_code == 404
    import os
    assert not os.path.exists(path)
    assert client.delete(f"/api/my-technician-credentials/{credential.id}/").status_code == 404


@pytest.mark.django_db
def test_only_the_owner_can_remove_a_credential_and_only_real_photos_are_accepted(admin):
    from django.core.files.uploadedfile import SimpleUploadedFile

    owner, profile = _technician("tr_owner", "+237699111022", credentials=[])
    other, _ = _technician("tr_other", "+237699111023", credentials=[])
    client = _client(owner)
    credential_id = client.post("/api/my-technician-credentials/", {"file": _photo()}, format="multipart").data["credentials"][0]["id"]

    assert _client(other).delete(f"/api/my-technician-credentials/{credential_id}/").status_code == 404
    assert profile.credential_files.count() == 1
    assert APIClient().post("/api/my-technician-credentials/", {"file": _photo()}, format="multipart").status_code == 401

    fake_png = SimpleUploadedFile("id.png", b"this is not an image", content_type="image/png")
    pdf = SimpleUploadedFile("id.pdf", b"%PDF-1.4", content_type="application/pdf")
    assert client.post("/api/my-technician-credentials/", {"file": fake_png}, format="multipart").status_code == 400
    assert client.post("/api/my-technician-credentials/", {"file": pdf}, format="multipart").status_code == 400
    assert client.post("/api/my-technician-credentials/", {}, format="multipart").status_code == 400
    assert profile.credential_files.count() == 1
    profile.credential_files.all().delete()


@pytest.mark.django_db
def test_credential_uploads_are_capped_per_technician():
    from services.credentials import MAX_CREDENTIALS

    user, profile = _technician("tr_cap", "+237699111024", credentials=[])
    client = _client(user)
    for _ in range(MAX_CREDENTIALS):
        assert client.post("/api/my-technician-credentials/", {"file": _photo()}, format="multipart").status_code == 201
    assert client.post("/api/my-technician-credentials/", {"file": _photo()}, format="multipart").status_code == 400
    profile.credential_files.all().delete()


@pytest.mark.django_db
def test_admins_are_told_each_time_credentials_arrive(admin):
    user, profile = _technician("tr_notify", "+237699111025", credentials=[])
    client = _client(user)
    client.post("/api/my-technician-credentials/", {"file": _photo()}, format="multipart")
    assert Notification.objects.filter(recipient=admin, notification_type="TECHNICIAN_APPLICATION").count() == 1
    profile.credential_files.all().delete()


@pytest.mark.django_db
def test_verified_technicians_cannot_be_rejected_only_revoked(admin):
    _, profile = _technician("tr_d", "+237699111005", verified=True)
    assert _client(admin).post(f"/api/admin/technicians/{profile.id}/reject/", {"reason": "Nope"}, format="json").status_code == 400
    assert [t["id"] for t in _client(admin).get("/api/admin/technicians/", {"status": "verified"}).data["results"]] == [profile.id]


@pytest.mark.django_db
def test_revoking_blocks_new_jobs_and_returns_unstarted_jobs_to_the_board(admin):
    user, profile = _technician("tr_e", "+237699111006", verified=True)
    requester = User.objects.create(username="tr_req", phone="+237699111007")
    KYCProfile.objects.create(
        user=requester, legal_full_name="Req", date_of_birth="1990-01-01", national_id_number="CM-TR-1",
        residential_address="Bastos", kyc_status=VerificationStatus.VERIFIED,
    )
    job_id = _client(requester).post(
        "/api/service-requests/", {"category": ServiceCategory.PLUMBING, "description": "Leak", **LOC},
    ).data["id"]
    assert _client(user).post(f"/api/service-requests/{job_id}/accept/").status_code == 200

    response = _client(admin).post(f"/api/admin/technicians/{profile.id}/revoke/", {"reason": "Complaints from customers"}, format="json")
    assert response.status_code == 200
    assert response.data["released_jobs"] == 1
    job = ServiceRequest.objects.get(id=job_id)
    assert job.status == ServiceRequestStatus.REQUESTED
    assert job.technician_id is None
    profile.refresh_from_db()
    assert profile.is_verified is False
    assert Notification.objects.filter(recipient=user, notification_type="TECHNICIAN_REVOKED").exists()

    assert _client(user).post(f"/api/service-requests/{job_id}/accept/").status_code == 403
    assert _client(admin).post(f"/api/admin/technicians/{profile.id}/revoke/", {"reason": "Again"}, format="json").status_code == 400


@pytest.mark.django_db
def test_technician_review_actions_are_admin_only():
    _, profile = _technician("tr_f", "+237699111008")
    outsider = User.objects.create(username="tr_out", phone="+237699111009")
    for action in ("verify", "reject", "revoke"):
        assert _client(outsider).post(f"/api/admin/technicians/{profile.id}/{action}/", {"reason": "x" * 5}, format="json").status_code == 403
