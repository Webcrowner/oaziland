"""
Tests for the real Job Posting API — closing a genuine gap:
JobPosting/JobApplication had real models and real service functions
(apply_to_job, update_application_status) but nothing ever exposed
either one over HTTP.
"""
import pytest
from decimal import Decimal
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from identity.models import User, KYCProfile, VerificationStatus
from careers.models import JobPosting, JobRoleCategory


def _verify(user):
    KYCProfile.objects.get_or_create(
        user=user,
        defaults={
            "legal_full_name": user.username,
            "date_of_birth": "1990-01-01",
            "national_id_number": f"CM-{user.id}",
            "residential_address": "Yaoundé",
            "kyc_status": VerificationStatus.VERIFIED,
        },
    )
    return user


def _auth_client(user):
    client = APIClient()
    token = RefreshToken.for_user(user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")
    return client


@pytest.mark.django_db
def test_creating_a_job_posting_sets_the_real_poster_and_requires_kyc():
    unverified = User.objects.create(username="job_unverified", phone="+237699555500")
    assert _auth_client(unverified).post("/api/jobs/", {
        "title": "Scam Job", "role_category": JobRoleCategory.OTHER, "description": "Easy money.",
    }).status_code == 403

    employer = _verify(User.objects.create(username="job_employer", phone="+237699555501"))
    client = _auth_client(employer)

    response = client.post("/api/jobs/", {
        "company_name": "Bastos Estates",
        "title": "Property Manager — Bastos Portfolio", "role_category": JobRoleCategory.PROPERTY_MANAGER,
        "employment_type": "FULL_TIME", "workplace_type": "HYBRID",
        "description": "Manage a 20-unit portfolio.", "salary_min_xaf": "250000", "salary_max_xaf": "400000",
    })

    assert response.status_code == 201
    assert str(response.data["posted_by"]) == str(employer.id)
    assert response.data["company_name"] == "Bastos Estates"
    assert response.data["employment_type"] == "FULL_TIME"
    assert response.data["workplace_type"] == "HYBRID"


@pytest.mark.django_db
def test_job_postings_are_publicly_browsable():
    employer = User.objects.create(username="job_public_employer", phone="+237699555502")
    JobPosting.objects.create(posted_by=employer, title="Driver Needed", role_category=JobRoleCategory.DRIVER, description="Full-time driver.")

    response = APIClient().get("/api/jobs/")

    assert response.status_code == 200
    assert response.data["count"] == 1


@pytest.mark.django_db
def test_applying_to_a_job_and_rejecting_a_duplicate():
    employer = User.objects.create(username="job_apply_employer", phone="+237699555503")
    applicant = User.objects.create(username="job_applicant", phone="+237699555504")
    posting = JobPosting.objects.create(posted_by=employer, title="Hostel Warden", role_category=JobRoleCategory.HOSTEL_WARDEN, description="Manage a hostel.")
    client = _auth_client(applicant)

    first_response = client.post(f"/api/jobs/{posting.id}/apply/", {"cover_message": "I have relevant experience."})
    assert first_response.status_code == 201

    second_response = client.post(f"/api/jobs/{posting.id}/apply/", {"cover_message": "Applying again"})
    assert second_response.status_code == 409


@pytest.mark.django_db
def test_only_the_poster_can_see_who_applied():
    employer = User.objects.create(username="job_privacy_employer", phone="+237699555505")
    applicant = User.objects.create(username="job_privacy_applicant", phone="+237699555506")
    stranger = User.objects.create(username="job_privacy_stranger", phone="+237699555507")
    posting = JobPosting.objects.create(posted_by=employer, title="Maintenance Staff", role_category=JobRoleCategory.MAINTENANCE_STAFF, description="General maintenance.")
    _auth_client(applicant).post(f"/api/jobs/{posting.id}/apply/", {})

    employer_view = _auth_client(employer).get(f"/api/jobs/{posting.id}/applications/")
    stranger_view = _auth_client(stranger).get(f"/api/jobs/{posting.id}/applications/")

    assert employer_view.status_code == 200
    assert len(employer_view.data) == 1
    assert stranger_view.status_code == 403


@pytest.mark.django_db
def test_only_the_poster_can_edit_their_job_posting():
    employer = User.objects.create(username="job_edit_employer", phone="+237699555508")
    stranger = User.objects.create(username="job_edit_stranger", phone="+237699555509")
    posting = JobPosting.objects.create(posted_by=employer, title="Agent Role", role_category=JobRoleCategory.AGENT, description="Real estate agent.")

    response = _auth_client(stranger).patch(f"/api/jobs/{posting.id}/", {"title": "Hijacked Title"})

    assert response.status_code == 403
    posting.refresh_from_db()
    assert posting.title == "Agent Role"


@pytest.mark.django_db
def test_my_job_applications_are_scoped_to_the_requester():
    employer = User.objects.create(username="job_myapps_employer", phone="+237699555510")
    applicant_a = User.objects.create(username="job_myapps_a", phone="+237699555511")
    applicant_b = User.objects.create(username="job_myapps_b", phone="+237699555512")
    posting = JobPosting.objects.create(posted_by=employer, title="Driver Role", role_category=JobRoleCategory.DRIVER, description="Driving.")
    _auth_client(applicant_a).post(f"/api/jobs/{posting.id}/apply/", {})

    a_apps = _auth_client(applicant_a).get("/api/my-job-applications/")
    b_apps = _auth_client(applicant_b).get("/api/my-job-applications/")

    assert a_apps.data["count"] == 1
    assert b_apps.data["count"] == 0


@pytest.mark.django_db
def test_creating_a_job_posting_requires_authentication():
    response = APIClient().post("/api/jobs/", {"title": "Test", "role_category": JobRoleCategory.OTHER, "description": "Test"})
    assert response.status_code == 401


def _job(employer, **extra):
    return JobPosting.objects.create(posted_by=employer, title=extra.pop("title", "Driver"), role_category=extra.pop("role_category", JobRoleCategory.DRIVER), description="Work.", **extra)


@pytest.mark.django_db
def test_closed_and_expired_jobs_are_not_listed_and_cannot_be_applied_to():
    from datetime import timedelta
    from django.utils import timezone
    employer = User.objects.create(username="job_exp_employer", phone="+237699555520")
    applicant = User.objects.create(username="job_exp_applicant", phone="+237699555521")
    open_job = _job(employer, title="Open")
    closed = _job(employer, title="Closed", status="CLOSED")
    expired = _job(employer, title="Expired", closes_at=timezone.now() - timedelta(days=1))

    titles = [row["title"] for row in APIClient().get("/api/jobs/").data["results"]]
    assert titles == ["Open"]

    client = _auth_client(applicant)
    assert client.post(f"/api/jobs/{closed.id}/apply/", {}).status_code == 409
    assert client.post(f"/api/jobs/{expired.id}/apply/", {}).status_code == 409
    assert client.post(f"/api/jobs/{open_job.id}/apply/", {}).status_code == 201


@pytest.mark.django_db
def test_a_poster_cannot_apply_to_their_own_job_and_can_close_it():
    employer = User.objects.create(username="job_own_employer", phone="+237699555522")
    stranger = User.objects.create(username="job_own_stranger", phone="+237699555523")
    job = _job(employer)

    assert _auth_client(employer).post(f"/api/jobs/{job.id}/apply/", {}).status_code == 403
    assert _auth_client(stranger).post(f"/api/jobs/{job.id}/close/").status_code == 403
    closed = _auth_client(employer).post(f"/api/jobs/{job.id}/close/")
    assert closed.status_code == 200 and closed.data["status"] == "CLOSED" and closed.data["is_open"] is False
    assert APIClient().get("/api/jobs/").data["count"] == 0
    # The poster still finds it in their own list.
    mine = _auth_client(employer).get("/api/jobs/?mine=1")
    assert [row["id"] for row in mine.data["results"]] == [str(job.id)]


@pytest.mark.django_db
def test_jobs_can_be_filtered_by_role_and_searched_and_show_my_application():
    employer = User.objects.create(username="job_filter_employer", phone="+237699555524")
    applicant = User.objects.create(username="job_filter_applicant", phone="+237699555525")
    driver = _job(employer, title="City driver")
    _job(employer, title="Hostel warden", role_category=JobRoleCategory.HOSTEL_WARDEN)

    assert [r["title"] for r in APIClient().get("/api/jobs/?role_category=DRIVER").data["results"]] == ["City driver"]
    assert [r["title"] for r in APIClient().get("/api/jobs/?q=warden").data["results"]] == ["Hostel warden"]

    client = _auth_client(applicant)
    client.post(f"/api/jobs/{driver.id}/apply/", {})
    rows = {r["title"]: r for r in client.get("/api/jobs/").data["results"]}
    assert rows["City driver"]["my_application_status"] == "SUBMITTED" and rows["Hostel warden"]["my_application_status"] is None
    assert APIClient().get("/api/jobs/").data["results"][0]["my_application_status"] is None


@pytest.mark.django_db
def test_job_validation_and_cover_message_limit():
    from datetime import timedelta
    from django.utils import timezone
    employer = _verify(User.objects.create(username="job_val_employer", phone="+237699555526"))
    applicant = User.objects.create(username="job_val_applicant", phone="+237699555527")
    body = {"title": "Driver", "role_category": "DRIVER", "description": "Drive."}
    client = _auth_client(employer)

    assert client.post("/api/jobs/", {**body, "salary_min_xaf": "500000", "salary_max_xaf": "100000"}).status_code == 400
    past = (timezone.now() - timedelta(days=1)).isoformat()
    assert client.post("/api/jobs/", {**body, "closes_at": past}).status_code == 400
    job = _job(employer)
    assert _auth_client(applicant).post(f"/api/jobs/{job.id}/apply/", {"cover_message": "x" * 2001}).status_code == 400


@pytest.mark.django_db
def test_the_poster_and_the_applicant_are_notified():
    from notifications.models import Notification
    employer = User.objects.create(username="job_note_employer", phone="+237699555528")
    applicant = User.objects.create(username="job_note_applicant", phone="+237699555529")
    job = _job(employer, title="Warden")
    _auth_client(applicant).post(f"/api/jobs/{job.id}/apply/", {})
    assert Notification.objects.filter(recipient=employer, notification_type="JOB_APPLICATION", related_reference=str(job.id)).exists()

    application = job.applications.get()
    response = _auth_client(employer).post(f"/api/jobs/{job.id}/update-application/", {"application_id": str(application.id), "new_status": "HIRED"})
    assert response.status_code == 200
    assert Notification.objects.filter(recipient=applicant, notification_type="JOB_APPLICATION_UPDATE").count() == 1
    # Setting the same status again doesn't notify twice.
    _auth_client(employer).post(f"/api/jobs/{job.id}/update-application/", {"application_id": str(application.id), "new_status": "HIRED"})
    assert Notification.objects.filter(recipient=applicant, notification_type="JOB_APPLICATION_UPDATE").count() == 1


@pytest.mark.django_db
def test_applicant_can_upload_private_pdf_cv_and_only_poster_or_applicant_can_download_it(monkeypatch, tmp_path):
    from django.core.files.storage import FileSystemStorage
    from django.core.files.uploadedfile import SimpleUploadedFile
    from django.utils import timezone
    from careers.models import JobApplication, TrainingCategory, TrainingEnrollment, TrainingProgram

    monkeypatch.setattr(JobApplication._meta.get_field("cv_file"), "storage", FileSystemStorage(location=tmp_path / "private_media"))
    employer = _verify(User.objects.create(username="cv_employer", phone="+237699555540"))
    applicant = User.objects.create(username="cv_applicant", phone="+237699555541", first_name="Awa", last_name="Mbah")
    stranger = User.objects.create(username="cv_stranger", phone="+237699555542")
    job = _job(employer, title="Senior Agent", company_name="Akwa Realty")

    # Give the applicant a verified Oaziland certificate so the employer sees it alongside the CV.
    prog = TrainingProgram.objects.create(provider=employer, title="Agency Licensing Prep", category=TrainingCategory.AGENCY_LICENSING_PREP, issues_certification=True)
    TrainingEnrollment.objects.create(
        program=prog, student=applicant, status="COMPLETED",
        certificate_code="OAZ-CERT-01", certificate_issued_at=timezone.now(),
    )

    # Non-PDF files are rejected cleanly with 400.
    bad_cv = SimpleUploadedFile("resume.exe", b"MZ-not-a-pdf", content_type="application/octet-stream")
    bad_resp = _auth_client(applicant).post(
        f"/api/jobs/{job.id}/apply/",
        {"cover_message": "Hello", "cv_file": bad_cv},
        format="multipart",
    )
    assert bad_resp.status_code == 400

    valid_pdf = SimpleUploadedFile("Awa_Mbah_CV.pdf", b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", content_type="application/pdf")
    created = _auth_client(applicant).post(
        f"/api/jobs/{job.id}/apply/",
        {"cover_message": "Licensed bilingual agent.", "years_experience": 4, "cv_file": valid_pdf},
        format="multipart",
    )
    assert created.status_code == 201, created.data
    app_id = created.data["id"]
    assert created.data["has_cv"] is True
    assert created.data["cv_filename"] == "Awa_Mbah_CV.pdf"
    assert created.data["years_experience"] == 4
    assert created.data["certificates"] == [{"code": "OAZ-CERT-01", "title": "Agency Licensing Prep"}]

    # Stored in private_media, never inside public MEDIA_ROOT.
    assert any((tmp_path / "private_media" / "job_cvs").glob("*.pdf"))

    # Employer sees CV metadata, phone, experience, and certificates, and can download the PDF.
    listed = _auth_client(employer).get(f"/api/jobs/{job.id}/applications/")
    assert listed.status_code == 200 and listed.data[0]["has_cv"] is True
    dl_employer = _auth_client(employer).get(f"/api/jobs/{job.id}/applications/{app_id}/cv/")
    assert dl_employer.status_code == 200
    assert dl_employer["Content-Type"] == "application/pdf"
    assert dl_employer["X-Content-Type-Options"] == "nosniff"
    assert b"".join(dl_employer.streaming_content).startswith(b"%PDF-1.4")

    # Applicant can download their own CV via /api/my-job-applications/<id>/cv/, but an outsider gets 403.
    assert _auth_client(applicant).get(f"/api/my-job-applications/{app_id}/cv/").status_code == 200
    assert _auth_client(stranger).get(f"/api/jobs/{job.id}/applications/{app_id}/cv/").status_code == 403

    # Applicant can withdraw their application, cleaning up the private file.
    withdrawn = _auth_client(applicant).post(f"/api/my-job-applications/{app_id}/withdraw/")
    assert withdrawn.status_code == 204
    assert job.applications.count() == 0
    assert not list((tmp_path / "private_media" / "job_cvs").glob("*.pdf"))


@pytest.mark.django_db
def test_job_posting_moderation_blocks_flagged_text_on_create_and_edit(monkeypatch):
    from trust_safety.models import ModerationAction
    employer = _verify(User.objects.create(username="job_mod_employer", phone="+237699555543"))
    job = _job(employer, title="Clean Opening")

    # Clean edit works for the poster.
    edited = _auth_client(employer).patch(f"/api/jobs/{job.id}/", {"title": "Updated Opening", "employment_type": "CONTRACT"})
    assert edited.status_code == 200 and edited.data["title"] == "Updated Opening" and edited.data["employment_type"] == "CONTRACT"

    monkeypatch.setattr("trust_safety.services._worst_action", lambda _results: ModerationAction.AUTO_REMOVE)

    blocked = _auth_client(employer).post("/api/jobs/", {
        "title": "Blocked Job", "role_category": "OTHER", "description": "Abusive scam content.",
    })
    assert blocked.status_code == 400
    assert JobPosting.objects.filter(posted_by=employer).count() == 1

    blocked_patch = _auth_client(employer).patch(f"/api/jobs/{job.id}/", {"description": "Abusive scam content."})
    assert blocked_patch.status_code == 400
    job.refresh_from_db()
    assert job.description == "Work."


def _cover_png(name="cover.png"):
    import io
    from django.core.files.uploadedfile import SimpleUploadedFile
    from PIL import Image
    buffer = io.BytesIO()
    Image.new("RGB", (64, 36), (30, 90, 160)).save(buffer, format="PNG")
    return SimpleUploadedFile(name, buffer.getvalue(), content_type="image/png")


@pytest.mark.django_db
def test_a_poster_can_attach_replace_and_remove_a_cover_image(settings, tmp_path):
    from django.core.files.uploadedfile import SimpleUploadedFile
    settings.MEDIA_ROOT = tmp_path
    employer = _verify(User.objects.create(username="job_cover_employer", phone="+237699555546"))
    other = _verify(User.objects.create(username="job_cover_other", phone="+237699555547"))
    client = _auth_client(employer)

    created = client.post("/api/jobs/", {
        "title": "Hotel Manager", "role_category": "OTHER", "description": "Run the hotel.", "cover_image": _cover_png(),
    }, format="multipart")
    assert created.status_code == 201, created.data
    assert "/media/job_covers/" in created.data["cover_image_url"]
    job = JobPosting.objects.get(id=created.data["id"])
    first, storage = job.cover_image.name, job.cover_image.storage

    public = APIClient().get("/api/jobs/").data["results"][0]
    assert public["cover_image_url"] == created.data["cover_image_url"] and public["cover_image_url"].startswith("http")
    assert "cover_image" not in public

    bad = client.patch(f"/api/jobs/{job.id}/", {"cover_image": SimpleUploadedFile("x.png", b"nope", content_type="image/png")}, format="multipart")
    assert bad.status_code == 400
    assert _auth_client(other).patch(f"/api/jobs/{job.id}/", {"cover_image": _cover_png()}, format="multipart").status_code == 403

    assert client.patch(f"/api/jobs/{job.id}/", {"cover_image": _cover_png("second.png")}, format="multipart").status_code == 200
    job.refresh_from_db()
    second = job.cover_image.name
    assert second != first and not storage.exists(first) and storage.exists(second)

    removed = client.patch(f"/api/jobs/{job.id}/", {"remove_cover_image": True}, format="json")
    assert removed.status_code == 200 and removed.data["cover_image_url"] == ""
    assert not storage.exists(second)


@pytest.mark.django_db
def test_employer_profile_brands_every_job_and_fills_in_the_company_name(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    employer = _verify(User.objects.create(username="job_brand_employer", phone="+237699555548"))
    client = _auth_client(employer)
    assert client.get("/api/my-employer-profile/").status_code == 404

    saved = client.put("/api/my-employer-profile/", {
        "name": "Bastos Prime Estates", "about": "Premium lettings in Yaoundé.", "website": "https://bastos.example", "logo": _cover_png("logo.png"),
    }, format="multipart")
    assert saved.status_code == 201, saved.data
    assert "/media/employer_logos/" in saved.data["logo_url"]

    job = client.post("/api/jobs/", {"title": "Receptionist", "role_category": "OTHER", "description": "Welcome guests."}, format="json")
    assert job.status_code == 201
    assert job.data["company_name"] == "Bastos Prime Estates"
    assert job.data["employer_logo_url"] == saved.data["logo_url"] and job.data["employer_website"] == "https://bastos.example"

    removed = client.patch("/api/my-employer-profile/", {"remove_logo": True}, format="json")
    assert removed.status_code == 200 and removed.data["logo_url"] == ""


@pytest.mark.django_db
def test_structured_details_and_screening_questions_with_ranked_applicants():
    employer = _verify(User.objects.create(username="job_screen_employer", phone="+237699555549"))
    client = _auth_client(employer)
    created = client.post("/api/jobs/", {
        "title": "Hotel Receptionist", "role_category": "OTHER", "description": "Front desk.",
        "seniority_level": "MID", "requirements": "- French and English", "benefits": "- Meals", "min_experience_years": 2,
        "skills": ["Reception", "reception", " Opera PMS "],
        "screening_questions": [
            {"text": "Can you work night shifts?", "kind": "YES_NO", "required": True, "ideal_answer": "yes"},
            {"text": "Why this hotel?", "kind": "TEXT", "required": False},
        ],
    }, format="json")
    assert created.status_code == 201, created.data
    assert created.data["skills"] == ["Reception", "Opera PMS"]
    job_id = created.data["id"]
    question_id = created.data["screening_questions"][0]["id"]
    assert created.data["screening_questions"][0]["ideal_answer"] == "yes"  # the poster sees it

    public = APIClient().get(f"/api/jobs/{job_id}/").data
    assert len(public["screening_questions"]) == 2
    assert all("ideal_answer" not in q for q in public["screening_questions"])

    yes_app = User.objects.create(username="job_screen_yes", phone="+237699555550")
    no_app = User.objects.create(username="job_screen_no", phone="+237699555551")
    assert _auth_client(yes_app).post(f"/api/jobs/{job_id}/apply/", {}, format="json").status_code == 400  # required question
    assert _auth_client(yes_app).post(f"/api/jobs/{job_id}/apply/", {"screening_answers": {question_id: "maybe"}}, format="json").status_code == 400
    ok = _auth_client(yes_app).post(f"/api/jobs/{job_id}/apply/", {"years_experience": 1, "screening_answers": {question_id: "Yes"}}, format="json")
    assert ok.status_code == 201 and ok.data["screening_passed"] is True and ok.data["meets_experience"] is False
    assert ok.data["screening_answers"][0]["question"] == "Can you work night shifts?"
    no = _auth_client(no_app).post(f"/api/jobs/{job_id}/apply/", {"years_experience": 9, "screening_answers": {question_id: "no"}}, format="json")
    assert no.status_code == 201 and no.data["screening_passed"] is False

    ranked = client.get(f"/api/jobs/{job_id}/applications/?ordering=best").data
    assert [str(a["applicant"]) for a in ranked] == [str(yes_app.id), str(no_app.id)]
    passed = client.get(f"/api/jobs/{job_id}/applications/?screening=passed").data
    assert len(passed) == 1 and passed[0]["screening_passed"] is True
    assert len(client.get(f"/api/jobs/{job_id}/applications/?min_years=5").data) == 1

    # Replacing the questions keeps what earlier applicants were asked.
    assert client.patch(f"/api/jobs/{job_id}/", {"screening_questions": []}, format="json").status_code == 200
    assert client.get(f"/api/jobs/{job_id}/applications/").data[0]["screening_answers"]


@pytest.mark.django_db
def test_job_alerts_notify_only_matching_users_and_recommendations_follow_history():
    from notifications.models import Notification
    employer = _verify(User.objects.create(username="job_alert_employer", phone="+237699555552"))
    driver = User.objects.create(username="job_alert_driver", phone="+237699555553")
    manager = User.objects.create(username="job_alert_manager", phone="+237699555554")
    assert _auth_client(driver).post("/api/job-alerts/", {}, format="json").status_code == 400  # needs a filter
    assert _auth_client(driver).post("/api/job-alerts/", {"role_category": "DRIVER", "q": "van"}, format="json").status_code == 201
    assert _auth_client(manager).post("/api/job-alerts/", {"role_category": "PROPERTY_MANAGER"}, format="json").status_code == 201
    assert len(_auth_client(driver).get("/api/job-alerts/").data) == 1  # only your own

    _auth_client(employer).post("/api/jobs/", {"title": "Delivery Van Driver", "role_category": "DRIVER", "description": "Drive."}, format="json")
    _auth_client(employer).post("/api/jobs/", {"title": "Car Driver", "role_category": "DRIVER", "description": "Drive."}, format="json")

    assert Notification.objects.filter(recipient=driver, notification_type="JOB_ALERT").count() == 1  # the second lacks "van"
    assert not Notification.objects.filter(recipient=manager, notification_type="JOB_ALERT").exists()
    assert not Notification.objects.filter(recipient=employer, notification_type="JOB_ALERT").exists()

    other = _job(employer, title="Night Driver")
    _auth_client(driver).post(f"/api/jobs/{other.id}/apply/", {}, format="json")
    _job(employer, title="Airport Driver")
    _job(employer, title="Cleaner", role_category=JobRoleCategory.MAINTENANCE_STAFF)
    titles = {j["title"] for j in _auth_client(driver).get("/api/jobs/recommended/").data}
    assert "Airport Driver" in titles and "Cleaner" not in titles and "Night Driver" not in titles


@pytest.mark.django_db
def test_view_counts_are_for_the_poster_only_and_ignore_their_own_visits():
    employer = _verify(User.objects.create(username="job_view_employer", phone="+237699555555"))
    job = _job(employer, title="Cook")
    visitor = APIClient()
    assert visitor.post(f"/api/jobs/{job.id}/view/").status_code == 204
    assert visitor.post(f"/api/jobs/{job.id}/view/").status_code == 204
    assert _auth_client(employer).post(f"/api/jobs/{job.id}/view/").status_code == 204

    assert "view_count" not in visitor.get(f"/api/jobs/{job.id}/").data
    assert _auth_client(employer).get(f"/api/jobs/{job.id}/").data["view_count"] == 2


@pytest.mark.django_db
def test_multipart_posting_with_a_cover_still_carries_skills_and_questions(settings, tmp_path):
    import json
    settings.MEDIA_ROOT = tmp_path
    employer = _verify(User.objects.create(username="job_multi_employer", phone="+237699555556"))
    response = _auth_client(employer).post("/api/jobs/", {
        "title": "Night Porter", "role_category": "OTHER", "description": "Welcome late guests.",
        "skills": json.dumps(["Customer care"]),
        "screening_questions": json.dumps([{"text": "Available weekends?", "kind": "YES_NO", "required": True, "ideal_answer": "yes"}]),
        "min_experience_years": "",
        "cover_image": _cover_png(),
    }, format="multipart")
    assert response.status_code == 201, response.data
    assert response.data["skills"] == ["Customer care"]
    assert response.data["screening_questions"][0]["text"] == "Available weekends?"
    assert response.data["min_experience_years"] is None and response.data["cover_image_url"]


@pytest.mark.django_db
def test_a_company_has_a_public_page_listing_only_its_open_jobs(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path
    employer = _verify(User.objects.create(username="job_page_employer", phone="+237699555557"))
    plain = _verify(User.objects.create(username="job_page_plain", phone="+237699555558"))
    _auth_client(employer).put("/api/my-employer-profile/", {"name": "Douala Hospitality", "about": "Hotels."}, format="json")
    _job(employer, title="Open Job")
    _job(employer, title="Closed Job", status="CLOSED")
    _job(plain, title="Someone Else")

    page = APIClient().get(f"/api/employers/{employer.id}/")
    assert page.status_code == 200
    assert page.data["name"] == "Douala Hospitality" and page.data["id"] == str(employer.id)
    assert [j["title"] for j in page.data["jobs"]] == ["Open Job"]
    assert "view_count" not in page.data["jobs"][0]

    assert APIClient().get(f"/api/employers/{plain.id}/").status_code == 404  # no profile, no page


@pytest.mark.django_db
def test_applying_with_a_profile_sends_a_snapshot_instead_of_a_cv():
    employer = _verify(User.objects.create(username="job_prof_employer", phone="+237699555559"))
    seeker = User.objects.create(username="job_prof_seeker", phone="+237699555560")
    job = _job(employer, title="Concierge")
    client = _auth_client(seeker)

    assert client.get("/api/my-applicant-profile/").status_code == 404
    assert client.post(f"/api/jobs/{job.id}/apply/", {"use_profile": True}, format="json").status_code == 400  # none yet

    saved = client.put("/api/my-applicant-profile/", {
        "headline": "Hotel receptionist", "summary": "Five years at the front desk.", "skills": ["Opera PMS", "opera pms", "French"],
        "years_experience": 5, "education": "BTS Hôtellerie", "experience": "Hilton 2020-2025", "languages": "French, English",
    }, format="json")
    assert saved.status_code == 201 and saved.data["skills"] == ["Opera PMS", "French"]

    applied = client.post(f"/api/jobs/{job.id}/apply/", {"use_profile": True}, format="json")
    assert applied.status_code == 201, applied.data
    assert applied.data["profile_snapshot"]["headline"] == "Hotel receptionist"
    assert applied.data["years_experience"] == 5 and applied.data["has_cv"] is False

    client.patch("/api/my-applicant-profile/", {"headline": "Changed later"}, format="json")
    seen = _auth_client(employer).get(f"/api/jobs/{job.id}/applications/").data[0]
    assert seen["profile_snapshot"]["headline"] == "Hotel receptionist"  # what was sent, not the current profile

    plain = User.objects.create(username="job_prof_plain", phone="+237699555561")
    other = _auth_client(plain).post(f"/api/jobs/{job.id}/apply/", {}, format="json")
    assert other.status_code == 201 and other.data["profile_snapshot"] == {}
    assert APIClient().get("/api/my-applicant-profile/").status_code == 401


@pytest.mark.django_db
def test_a_poster_features_a_job_from_the_wallet_and_it_ranks_first():
    from datetime import timedelta
    from django.utils import timezone
    from monetization.models import AdCampaign, BoostPricingTier, Wallet

    BoostPricingTier.objects.update_or_create(placement="JOB_FEATURED", duration_unit="DAILY", defaults={"price_xaf": Decimal("400")})
    employer = _verify(User.objects.create(username="job_feat_employer", phone="+237699555562"))
    other = _verify(User.objects.create(username="job_feat_other", phone="+237699555563"))
    older = _job(employer, title="Older Job")
    _job(employer, title="Newer Job")
    body = {"duration_unit": "DAILY", "quantity": 2, "pay_with": "WALLET"}

    options = APIClient().get("/api/job-feature-options/").data["options"]
    assert any(o["duration_unit"] == "DAILY" and Decimal(o["unit_price_xaf"]) == Decimal("400") for o in options)
    stranger = _auth_client(other).post(f"/api/jobs/{older.id}/feature/", body, format="json")
    assert stranger.status_code == 400 and "poster" in stranger.data["detail"]
    broke = _auth_client(employer).post(f"/api/jobs/{older.id}/feature/", body, format="json")
    assert broke.status_code == 400 and "wallet" in broke.data["detail"].lower()

    Wallet.objects.update_or_create(owner=employer, defaults={"balance_xaf": Decimal("1000")})
    done = _auth_client(employer).post(f"/api/jobs/{older.id}/feature/", body, format="json")
    assert done.status_code == 200, done.data
    assert Decimal(done.data["price_xaf"]) == Decimal("800")
    assert Wallet.objects.get(owner=employer).balance_xaf == Decimal("200")
    assert AdCampaign.objects.filter(owner=employer, placement="JOB_FEATURED").count() == 1
    older.refresh_from_db()
    assert older.featured_until - timezone.now() > timedelta(days=1, hours=23)

    listed = APIClient().get("/api/jobs/").data["results"]
    assert [j["title"] for j in listed][:2] == ["Older Job", "Newer Job"] and listed[0]["is_featured"] is True
    assert listed[1]["is_featured"] is False

    closed = _job(employer, title="Closed", status="CLOSED")
    assert _auth_client(employer).post(f"/api/jobs/{closed.id}/feature/", body, format="json").status_code == 400


@pytest.mark.django_db
def test_job_notifications_resolve_to_clickable_job_targets():
    employer = _verify(User.objects.create(username="job_link_employer", phone="+237699555544"))
    applicant = User.objects.create(username="job_link_applicant", phone="+237699555545")
    job = _job(employer, title="Leasing Agent")

    applied = _auth_client(applicant).post(f"/api/jobs/{job.id}/apply/", {})
    assert applied.status_code == 201
    emp_inbox = _auth_client(employer).get("/api/my-notifications/").data["results"]
    assert emp_inbox[0]["target"] == {"kind": "job", "id": str(job.id)}

    _auth_client(employer).post(
        f"/api/jobs/{job.id}/update-application/",
        {"application_id": applied.data["id"], "new_status": "SHORTLISTED"},
    )
    app_inbox = _auth_client(applicant).get("/api/my-notifications/").data["results"]
    assert app_inbox[0]["target"] == {"kind": "job", "id": str(job.id)}


@pytest.mark.django_db
def test_deleting_a_job_or_account_cleans_up_private_cv_files_and_exports_include_jobs(monkeypatch, tmp_path):
    import json
    from django.core.files.storage import FileSystemStorage
    from django.core.files.uploadedfile import SimpleUploadedFile
    from careers.models import JobApplication
    from compliance.services import complete_account_deletion, generate_data_export

    monkeypatch.setattr(JobApplication._meta.get_field("cv_file"), "storage", FileSystemStorage(location=tmp_path / "private_media"))
    employer = _verify(User.objects.create(username="cascade_employer", phone="+237699555560"))
    applicant = User.objects.create(username="cascade_applicant", phone="+237699555561")
    job_a = _job(employer, title="Job A")
    job_b = _job(employer, title="Job B")

    pdf_a = SimpleUploadedFile("cv_a.pdf", b"%PDF-1.4 a", content_type="application/pdf")
    pdf_b = SimpleUploadedFile("cv_b.pdf", b"%PDF-1.4 b", content_type="application/pdf")
    assert _auth_client(applicant).post(f"/api/jobs/{job_a.id}/apply/", {"cv_file": pdf_a}, format="multipart").status_code == 201
    assert _auth_client(applicant).post(f"/api/jobs/{job_b.id}/apply/", {"cv_file": pdf_b}, format="multipart").status_code == 201
    assert len(list((tmp_path / "private_media" / "job_cvs").glob("*.pdf"))) == 2

    # GDPR export includes job applications.
    export_req = generate_data_export(applicant)
    export_req.export_file.open()
    exported = json.loads(export_req.export_file.read())
    export_req.export_file.close()
    export_req.export_file.delete(save=False)
    assert len(exported["job_applications"]) == 2 and exported["job_applications"][0]["has_cv"] is True

    # Deleting job_a via API removes cv_a from disk via post_delete signal.
    assert _auth_client(employer).delete(f"/api/jobs/{job_a.id}/").status_code == 204
    assert len(list((tmp_path / "private_media" / "job_cvs").glob("*.pdf"))) == 1

    # Deleting the applicant's account removes remaining CVs; deleting employer closes open postings.
    complete_account_deletion(applicant)
    assert len(list((tmp_path / "private_media" / "job_cvs").glob("*.pdf"))) == 0
    complete_account_deletion(employer)
    job_b.refresh_from_db()
    assert job_b.status == "CLOSED"


@pytest.mark.django_db
def test_reopen_whatsapp_share_url_and_block_enforcement():
    from datetime import timedelta
    from django.utils import timezone
    from engagement.services import block_user

    employer = _verify(User.objects.create(username="reopen_employer", phone="+237699555562"))
    applicant = User.objects.create(username="reopen_applicant", phone="+237699555563")
    job = _job(employer, title="Night Warden", status="CLOSED", closes_at=timezone.now() - timedelta(days=2))

    # WhatsApp share uses the real /careers?job=<uuid> route, not /careers.jobposting/<uuid>.
    shared = _auth_client(employer).post(f"/api/jobs/{job.id}/share/", {"recipient_phone": "+237670000888"})
    assert shared.status_code == 200
    assert f"https://oaziland.com/careers?job={job.id}" in shared.data["message"]

    # Stranger cannot reopen; poster can reopen and expired closes_at is cleared.
    assert _auth_client(applicant).post(f"/api/jobs/{job.id}/reopen/").status_code == 403
    reopened = _auth_client(employer).post(f"/api/jobs/{job.id}/reopen/")
    assert reopened.status_code == 200 and reopened.data["is_open"] is True and reopened.data["closes_at"] is None

    # Blocking hides the job from the blocked user's browse feed and refuses apply.
    block_user(blocker=employer, blocked=applicant)
    assert _auth_client(applicant).get("/api/jobs/").data["count"] == 0
    assert _auth_client(applicant).post(f"/api/jobs/{job.id}/apply/", {}).status_code == 403
