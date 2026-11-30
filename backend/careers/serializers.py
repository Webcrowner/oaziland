from rest_framework import serializers
from .models import TrainingProgram, TrainingEnrollment, JobPosting, JobApplication, JobScreeningQuestion, JobAlert, EmployerProfile, ApplicantProfile


def file_url(field_file, request=None) -> str:
    if not field_file:
        return ""
    url = field_file.url
    return request.build_absolute_uri(url) if request is not None and url.startswith("/") else url


def cover_image_url(program, request=None) -> str:
    return file_url(program.cover_image, request)


class TrainingProgramSerializer(serializers.ModelSerializer):
    provider_name = serializers.CharField(source="provider.full_name", read_only=True)
    provider_id = serializers.UUIDField(read_only=True)
    lesson_count = serializers.SerializerMethodField()
    cover_image_url = serializers.SerializerMethodField()
    rating_average = serializers.SerializerMethodField()
    rating_count = serializers.SerializerMethodField()
    learner_count = serializers.SerializerMethodField()
    starts_at = serializers.DateTimeField(source="event.starts_at", read_only=True, default=None)
    ends_at = serializers.DateTimeField(source="event.ends_at", read_only=True, default=None)
    location = serializers.CharField(source="event.location_description", read_only=True, default="")

    class Meta:
        model = TrainingProgram
        fields = [
            "id", "title", "description", "category", "provider_name", "provider_id", "price_xaf", "issues_certification",
            "duration_hours", "certificate_validity_months",
            "starts_at", "ends_at", "location", "lesson_count", "cover_image_url",
            "rating_average", "rating_count", "learner_count",
        ]

    def get_cover_image_url(self, program) -> str:
        return cover_image_url(program, self.context.get("request"))

    def get_lesson_count(self, program) -> int:
        count = getattr(program, "lesson_total", None)
        if count is not None:
            return count
        from .course_services import lessons_of
        return lessons_of(program).count()

    # The catalogue annotates these in one query (see TrainingProgramViewSet); elsewhere they're counted directly.
    def get_rating_average(self, program) -> float | None:
        if hasattr(program, "rating_avg"):
            return round(float(program.rating_avg), 1) if program.rating_avg is not None else None
        from .course_reviews import rating_summary
        return rating_summary(program)["average"]

    def get_rating_count(self, program) -> int:
        if hasattr(program, "rating_total"):
            return program.rating_total or 0
        return program.reviews.count()

    def get_learner_count(self, program) -> int:
        if hasattr(program, "learner_total"):
            return program.learner_total or 0
        return program.enrollments.filter(status__in=ACTIVE_LEARNER_STATUSES).count()


ACTIVE_LEARNER_STATUSES = ("ENROLLED", "IN_PROGRESS", "COMPLETED")


class TrainingProgramDetailSerializer(TrainingProgramSerializer):
    """The course page: everything on the card plus the syllabus (titles and kinds only — content stays locked)."""
    syllabus = serializers.SerializerMethodField()

    class Meta(TrainingProgramSerializer.Meta):
        fields = TrainingProgramSerializer.Meta.fields + ["syllabus"]

    def get_syllabus(self, program) -> list:
        return [
            {
                "id": str(module.id), "title": module.title, "due_after_days": module.due_after_days,
                "lessons": [
                    {"id": str(lesson.id), "title": lesson.title, "kind": lesson.kind, "is_preview": lesson.is_preview}
                    for lesson in module.lessons.all()
                ],
            }
            for module in program.modules.prefetch_related("lessons")
        ]


class TrainingEnrollmentSerializer(serializers.ModelSerializer):
    program_detail = TrainingProgramSerializer(source="program", read_only=True)
    progress = serializers.SerializerMethodField()
    payment = serializers.SerializerMethodField()
    next_lesson = serializers.SerializerMethodField()
    last_activity_at = serializers.SerializerMethodField()

    class Meta:
        model = TrainingEnrollment
        fields = [
            "id", "program", "program_detail", "status", "progress", "payment", "enrolled_at", "completed_at",
            "certificate_issued_at", "certificate_code", "next_lesson", "last_activity_at",
        ]
        read_only_fields = ["status", "enrolled_at", "completed_at", "certificate_issued_at", "certificate_code"]

    def get_progress(self, enrollment) -> dict:
        from .course_services import course_progress

        return course_progress(enrollment)

    def get_next_lesson(self, enrollment) -> dict | None:
        """Where "Continue" takes an active learner (shown on My Learning)."""
        from .course_services import next_lesson
        from .models import TrainingEnrollmentStatus

        if enrollment.status not in (TrainingEnrollmentStatus.ENROLLED, TrainingEnrollmentStatus.IN_PROGRESS):
            return None
        lesson = next_lesson(enrollment)
        return {"id": str(lesson.id), "title": lesson.title, "kind": lesson.kind} if lesson else None

    def get_last_activity_at(self, enrollment):
        from .course_services import last_activity_at

        moment = last_activity_at(enrollment)
        return serializers.DateTimeField().to_representation(moment) if moment else None

    def get_payment(self, enrollment) -> dict | None:
        """The course fee's payment, if any: its booking status (PAYMENT_PROCESSING while waiting for the learner to
        approve it, PAYMENT_FAILED/EXPIRED if it didn't go through) and where the money is (HELD in escrow, RELEASED
        to the provider)."""
        booking = enrollment.booking
        if booking is None:
            return None
        escrow = getattr(booking, "escrow", None)
        return {
            "status": booking.status, "amount_xaf": str(booking.amount_xaf),
            "escrow_status": escrow.status if escrow is not None else None,
        }


class JobApplicationSerializer(serializers.ModelSerializer):
    applicant_name = serializers.CharField(source="applicant.full_name", read_only=True)
    applicant_phone = serializers.CharField(source="applicant.phone", read_only=True)
    job_title = serializers.CharField(source="job_posting.title", read_only=True)
    company_name = serializers.CharField(source="job_posting.company_name", read_only=True)
    has_cv = serializers.SerializerMethodField()
    certificates = serializers.SerializerMethodField()
    profile_snapshot = serializers.JSONField(read_only=True)
    screening_passed = serializers.SerializerMethodField()
    meets_experience = serializers.SerializerMethodField()

    def get_screening_passed(self, obj) -> bool:
        """False when any yes/no answer differs from what the poster was looking for."""
        return all(answer.get("meets_ideal", True) for answer in obj.screening_answers or [])

    def get_meets_experience(self, obj):
        """None when the job sets no minimum or the applicant gave no figure."""
        minimum = obj.job_posting.min_experience_years
        if minimum is None or obj.years_experience is None:
            return None
        return obj.years_experience >= minimum

    def get_has_cv(self, obj) -> bool:
        return bool(obj.cv_file)

    def get_certificates(self, obj) -> list[dict]:
        """Verified Oaziland course certificates earned by this applicant (preloaded in context when listing)."""
        preloaded = self.context.get("certificates_by_user")
        if preloaded is not None:
            return preloaded.get(obj.applicant_id, [])
        from .models import TrainingEnrollment
        rows = (
            TrainingEnrollment.objects.select_related("program")
            .filter(student_id=obj.applicant_id, certificate_issued_at__isnull=False)
            .exclude(certificate_code="")
            .order_by("-certificate_issued_at")[:5]
        )
        return [{"code": r.certificate_code, "title": r.program.title} for r in rows]

    class Meta:
        model = JobApplication
        fields = [
            "id", "job_posting", "job_title", "company_name",
            "applicant", "applicant_name", "applicant_phone",
            "cover_message", "years_experience", "has_cv", "cv_filename",
            "screening_answers", "screening_passed", "meets_experience", "profile_snapshot",
            "certificates", "status", "applied_at",
        ]
        read_only_fields = ["applicant", "status", "applied_at", "cv_filename", "screening_answers"]


class UpdateApplicationStatusSerializer(serializers.Serializer):
    application_id = serializers.UUIDField()
    new_status = serializers.ChoiceField(choices=["REVIEWED", "SHORTLISTED", "REJECTED", "HIRED"])


class ShareJobPostingSerializer(serializers.Serializer):
    recipient_phone = serializers.CharField(max_length=50)


class ScreeningQuestionSerializer(serializers.ModelSerializer):
    class Meta:
        model = JobScreeningQuestion
        fields = ["id", "text", "kind", "required", "ideal_answer", "position"]
        read_only_fields = ["id"]

    def validate(self, attrs):
        ideal = attrs.get("ideal_answer", "")
        if ideal and (attrs.get("kind", "YES_NO") != "YES_NO" or ideal not in ("yes", "no")):
            raise serializers.ValidationError({"ideal_answer": "Only yes/no questions can have a preferred answer of yes or no."})
        return attrs


class EmployerProfileSerializer(serializers.ModelSerializer):
    logo = serializers.ImageField(write_only=True, required=False, allow_empty_file=False)
    remove_logo = serializers.BooleanField(write_only=True, required=False, default=False)
    logo_url = serializers.SerializerMethodField()

    class Meta:
        model = EmployerProfile
        fields = ["name", "about", "website", "industry", "size", "logo", "remove_logo", "logo_url"]

    def get_logo_url(self, profile) -> str:
        return file_url(profile.logo, self.context.get("request"))

    def validate_logo(self, file):
        from uploads.services import ALLOWED_IMAGE_TYPES, MAX_IMAGE_SIZE_BYTES
        from .services import downscale_image
        if file.size > MAX_IMAGE_SIZE_BYTES:
            raise serializers.ValidationError("Logos can be at most 10 MB.")
        if file.content_type not in ALLOWED_IMAGE_TYPES:
            raise serializers.ValidationError("Upload a JPEG, PNG or WebP image.")
        return downscale_image(file, max_side=600)

    def create(self, validated_data):
        validated_data.pop("remove_logo", None)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        old_logo = instance.logo.name if instance.logo else ""
        if validated_data.pop("remove_logo", False) and "logo" not in validated_data:
            validated_data["logo"] = ""
        profile = super().update(instance, validated_data)
        if old_logo and old_logo != (profile.logo.name if profile.logo else ""):
            profile.logo.storage.delete(old_logo)
        return profile


class JobPostingSerializer(serializers.ModelSerializer):
    quarter_name = serializers.CharField(source="quarter.name", read_only=True, default=None)
    city_name = serializers.CharField(source="quarter.village_or_district.name", read_only=True, default=None)
    posted_by_name = serializers.CharField(source="posted_by.full_name", read_only=True)
    application_count = serializers.SerializerMethodField()
    is_open = serializers.SerializerMethodField()
    my_application_status = serializers.SerializerMethodField()
    cover_image = serializers.ImageField(write_only=True, required=False, allow_empty_file=False)
    remove_cover_image = serializers.BooleanField(write_only=True, required=False, default=False)
    cover_image_url = serializers.SerializerMethodField()
    skills = serializers.ListField(child=serializers.CharField(max_length=40), required=False, max_length=15)
    screening_questions = ScreeningQuestionSerializer(many=True, required=False)
    employer_logo_url = serializers.SerializerMethodField()
    employer_about = serializers.SerializerMethodField()
    employer_website = serializers.SerializerMethodField()
    has_employer_page = serializers.SerializerMethodField()
    is_featured = serializers.SerializerMethodField()

    def get_is_featured(self, posting) -> bool:
        from django.utils import timezone
        return bool(posting.featured_until and posting.featured_until > timezone.now())

    def get_has_employer_page(self, posting) -> bool:
        return self._profile(posting) is not None

    def _profile(self, posting):
        return getattr(posting.posted_by, "employer_profile", None)

    def get_employer_logo_url(self, posting) -> str:
        profile = self._profile(posting)
        return file_url(profile.logo, self.context.get("request")) if profile else ""

    def get_employer_about(self, posting) -> str:
        profile = self._profile(posting)
        return profile.about if profile else ""

    def get_employer_website(self, posting) -> str:
        profile = self._profile(posting)
        return profile.website if profile else ""

    def get_cover_image_url(self, posting) -> str:
        return cover_image_url(posting, self.context.get("request"))

    def validate_cover_image(self, file):
        from uploads.services import ALLOWED_IMAGE_TYPES, MAX_IMAGE_SIZE_BYTES
        from .services import downscale_image
        if file.size > MAX_IMAGE_SIZE_BYTES:
            raise serializers.ValidationError("Cover images can be at most 10 MB.")
        if file.content_type not in ALLOWED_IMAGE_TYPES:
            raise serializers.ValidationError("Upload a JPEG, PNG or WebP image.")
        return downscale_image(file)

    def validate_skills(self, skills):
        cleaned = []
        for skill in skills:
            skill = " ".join(skill.split())
            if skill and skill.lower() not in {s.lower() for s in cleaned}:
                cleaned.append(skill)
        return cleaned

    def validate_screening_questions(self, questions):
        if len(questions) > 8:
            raise serializers.ValidationError("You can ask at most 8 screening questions.")
        return questions

    def _save_questions(self, posting, questions):
        posting.screening_questions.all().delete()
        for position, question in enumerate(questions):
            JobScreeningQuestion.objects.create(job_posting=posting, **{**question, "position": position})

    def create(self, validated_data):
        validated_data.pop("remove_cover_image", None)
        questions = validated_data.pop("screening_questions", [])
        if not validated_data.get("company_name"):
            profile = getattr(validated_data.get("posted_by"), "employer_profile", None)
            if profile:
                validated_data["company_name"] = profile.name
        posting = super().create(validated_data)
        self._save_questions(posting, questions)
        return posting

    def update(self, instance, validated_data):
        old_cover = instance.cover_image.name if instance.cover_image else ""
        if validated_data.pop("remove_cover_image", False) and "cover_image" not in validated_data:
            validated_data["cover_image"] = ""
        questions = validated_data.pop("screening_questions", None)
        posting = super().update(instance, validated_data)
        if questions is not None:
            self._save_questions(posting, questions)
        if old_cover and old_cover != (posting.cover_image.name if posting.cover_image else ""):
            posting.cover_image.storage.delete(old_cover)  # replaced or removed: don't leave the old file behind
        return posting

    def to_representation(self, posting):
        data = super().to_representation(posting)
        request = self.context.get("request")
        is_owner = bool(request and request.user.is_authenticated and request.user.id == posting.posted_by_id)
        if not is_owner:
            # Analytics and the answers the poster is hoping for are for the poster only.
            data.pop("view_count", None)
            for question in data.get("screening_questions", []):
                question.pop("ideal_answer", None)
        return data

    def get_application_count(self, posting) -> int:
        annotated = getattr(posting, "applications_total", None)
        return annotated if annotated is not None else posting.applications.count()

    def get_is_open(self, posting) -> bool:
        from .services import job_is_open
        return job_is_open(posting)

    def get_my_application_status(self, posting):
        """The viewer's own application to this job, if any. The view looks them all up once, so a list costs one query."""
        return self.context.get("my_applications", {}).get(posting.id)

    def validate(self, attrs):
        from django.utils import timezone
        low = attrs.get("salary_min_xaf", getattr(self.instance, "salary_min_xaf", None))
        high = attrs.get("salary_max_xaf", getattr(self.instance, "salary_max_xaf", None))
        if low is not None and high is not None and low > high:
            raise serializers.ValidationError({"salary_max_xaf": "The maximum salary can't be lower than the minimum."})
        closes_at = attrs.get("closes_at")
        if closes_at is not None and closes_at <= timezone.now():
            raise serializers.ValidationError({"closes_at": "The closing date must be in the future."})
        return attrs

    class Meta:
        model = JobPosting
        fields = [
            "id", "posted_by", "posted_by_name", "company_name", "title",
            "role_category", "employment_type", "workplace_type", "seniority_level", "description",
            "requirements", "benefits", "skills", "min_experience_years", "screening_questions",
            "quarter", "quarter_name", "city_name", "salary_min_xaf", "salary_max_xaf",
            "status", "is_open", "posted_at", "closes_at", "application_count", "my_application_status",
            "cover_image", "remove_cover_image", "cover_image_url", "view_count",
            "employer_logo_url", "employer_about", "employer_website", "has_employer_page", "is_featured", "featured_until",
        ]
        read_only_fields = ["posted_by", "status", "posted_at", "view_count", "featured_until"]


class JobApplySerializer(serializers.Serializer):
    cover_message = serializers.CharField(required=False, allow_blank=True, max_length=2000, default="")
    years_experience = serializers.IntegerField(required=False, allow_null=True, min_value=0, max_value=60, default=None)
    cv_file = serializers.FileField(required=False, allow_null=True, default=None)
    screening_answers = serializers.JSONField(required=False, default=dict)
    use_profile = serializers.BooleanField(required=False, default=False)


class ApplicantProfileSerializer(serializers.ModelSerializer):
    skills = serializers.ListField(child=serializers.CharField(max_length=40), required=False, max_length=20)

    class Meta:
        model = ApplicantProfile
        fields = ["headline", "summary", "skills", "years_experience", "education", "experience", "languages", "updated_at"]
        read_only_fields = ["updated_at"]

    def validate_skills(self, skills):
        cleaned = []
        for skill in skills:
            skill = " ".join(skill.split())
            if skill and skill.lower() not in {s.lower() for s in cleaned}:
                cleaned.append(skill)
        return cleaned


class JobAlertSerializer(serializers.ModelSerializer):
    quarter_name = serializers.CharField(source="quarter.name", read_only=True, default=None)

    class Meta:
        model = JobAlert
        fields = ["id", "q", "role_category", "employment_type", "workplace_type", "quarter", "quarter_name", "created_at"]
        read_only_fields = ["id", "created_at"]

    def validate(self, attrs):
        merged = {f: attrs.get(f, getattr(self.instance, f, None)) for f in ("q", "role_category", "employment_type", "workplace_type", "quarter")}
        if not any(merged.values()):
            raise serializers.ValidationError("Choose at least one filter for the alert.")
        return attrs
