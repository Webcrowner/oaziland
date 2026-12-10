"""
careers.views — the real Training/Course API. list/retrieve are
public (browsing available courses shouldn't require an account,
matching how the platform treats browsing everywhere else);
enrolling requires login.
"""
import logging

import django_filters
from django.db.models import Count, Q
from django.http import FileResponse
from django.utils import timezone
from rest_framework import viewsets, permissions, status
from rest_framework.decorators import action
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.throttling import ScopedRateThrottle
from oaziland.permissions import IsKycVerified, IsOwnerOrReadOnly
from .models import (
    TrainingProgram, TrainingEnrollment, TrainingEnrollmentStatus, JobPosting, JobApplication, JobAlert, EmployerProfile, ApplicantProfile,
)
from .serializers import (
    TrainingProgramSerializer, TrainingEnrollmentSerializer, JobPostingSerializer, JobApplicationSerializer,
    UpdateApplicationStatusSerializer, ShareJobPostingSerializer, JobApplySerializer, JobAlertSerializer,
    EmployerProfileSerializer, ApplicantProfileSerializer,
)
from .services import (
    enroll_in_training, AlreadyEnrolledError, apply_to_job, AlreadyAppliedError, JobNotOpenError, OwnJobError,
    InvalidCvError, InvalidScreeningAnswersError, NoApplicantProfileError, moderate_job_posting_text, withdraw_job_application,
    close_job_posting, reopen_job_posting, notify_matching_job_alerts, recommended_jobs,
    update_application_status, share_job_posting_via_whatsapp, mark_training_in_progress, drop_training,
    InvalidEnrollmentTransitionError, requires_payment, pay_for_training, CoursePaymentError,
    CoursePaymentInProgressError,
)
from .course_services import (
    CourseError, QuizLockedError, complete_lesson, course_progress, is_platform_admin, learner_outline, lessons_of,
    submit_assignment, submit_quiz,
)
from .models import AssignmentSubmission
from .certificate_pdf import certificate_design

logger = logging.getLogger(__name__)


def pdf_response(submission):
    response = FileResponse(submission.file.open("rb"), content_type="application/pdf")
    response["Content-Disposition"] = 'inline; filename="submission.pdf"'
    response["X-Content-Type-Options"] = "nosniff"
    return response


class TrainingProgramFilter(django_filters.FilterSet):
    """?category=TENANT_LAW&q=lease&free=true&certificate=true&ordering=popular|rating|price_asc|price_desc"""
    q = django_filters.CharFilter(method="filter_q")
    free = django_filters.BooleanFilter(method="filter_free")
    certificate = django_filters.BooleanFilter(field_name="issues_certification")
    ordering = django_filters.ChoiceFilter(
        method="filter_ordering",
        choices=[("popular", "Most popular"), ("rating", "Highest rated"), ("price_asc", "Lowest price"), ("price_desc", "Highest price")],
    )

    class Meta:
        model = TrainingProgram
        fields = ["category"]

    def filter_q(self, queryset, name, value):
        value = value.strip()
        if not value:
            return queryset
        return queryset.filter(Q(title__icontains=value) | Q(description__icontains=value))

    def filter_free(self, queryset, name, value):
        free = Q(price_xaf__isnull=True) | Q(price_xaf=0)
        return queryset.filter(free) if value else queryset.exclude(free)

    def filter_ordering(self, queryset, name, value):
        from django.db.models import F
        from django.db.models.functions import Coalesce
        from decimal import Decimal
        return {
            "popular": queryset.order_by(F("learner_total").desc(nulls_last=True), "title"),
            "rating": queryset.order_by(F("rating_avg").desc(nulls_last=True), F("rating_total").desc(nulls_last=True), "title"),
            "price_asc": queryset.order_by(Coalesce("price_xaf", Decimal("0")), "title"),
            "price_desc": queryset.order_by(Coalesce("price_xaf", Decimal("0")).desc(), "title"),
        }.get(value, queryset)


def _with_catalogue_stats(queryset):
    """Adds lesson_total, rating_avg, rating_total and learner_total, each from its own subquery so they never
    multiply each other's rows."""
    from django.db.models import Avg, IntegerField, OuterRef, Subquery
    from django.db.models.functions import Coalesce
    from .models import CourseReview, Lesson
    from .serializers import ACTIVE_LEARNER_STATUSES

    def count_of(qs):
        return Coalesce(Subquery(qs.values("n")[:1], output_field=IntegerField()), 0)

    reviews = CourseReview.objects.filter(program=OuterRef("pk")).values("program")
    return queryset.annotate(
        lesson_total=count_of(Lesson.objects.filter(module__program=OuterRef("pk")).values("module__program").annotate(n=Count("id"))),
        rating_total=count_of(reviews.annotate(n=Count("id"))),
        rating_avg=Subquery(reviews.annotate(a=Avg("score")).values("a")[:1]),
        learner_total=count_of(
            TrainingEnrollment.objects.filter(program=OuterRef("pk"), status__in=ACTIVE_LEARNER_STATUSES)
            .values("program").annotate(n=Count("id"))
        ),
    )


class TrainingProgramViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = TrainingProgramSerializer
    queryset = TrainingProgram.objects.select_related("provider", "event").order_by("title")
    permission_classes = [permissions.AllowAny]
    filterset_class = TrainingProgramFilter

    def get_serializer_class(self):
        if self.action == "retrieve":
            from .serializers import TrainingProgramDetailSerializer
            return TrainingProgramDetailSerializer
        return TrainingProgramSerializer

    def filter_queryset(self, queryset):
        # Catalogue filters (?q=, ?category=...) only apply to the list; a course's own endpoints use ?q= for other things.
        return queryset if self.detail else super().filter_queryset(queryset)

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return TrainingProgram.objects.none()
        queryset = _with_catalogue_stats(self.queryset)
        if is_platform_admin(self.request.user):
            return queryset
        # Drafts stay hidden from the public catalogue (staff still reach them via /api/manage/).
        return queryset.filter(is_published=True)

    @action(detail=True, methods=["get"], permission_classes=[permissions.AllowAny])
    def preview(self, request, pk=None):
        """GET /api/trainings/<id>/preview/ — the lessons the course offers for free: readings, videos and PDFs anyone
        can open without enrolling or paying. Only published courses (get_object) are reachable."""
        from .course_media import media_url
        from .course_services import lessons_of
        from .models import LessonKind
        program = self.get_object()
        lessons = (
            lessons_of(program).filter(is_preview=True).exclude(kind__in=[LessonKind.QUIZ, LessonKind.ASSIGNMENT])
            .select_related("module").order_by("module__position", "position", "title")
        )
        return Response([
            {
                "id": str(lesson.id), "title": lesson.title, "kind": lesson.kind, "module_title": lesson.module.title,
                "content_text": lesson.content_text, "video_url": lesson.video_url,
                "video_file_url": media_url(request, lesson, "video", request.user),
                "pdf_url": media_url(request, lesson, "pdf", request.user),
            }
            for lesson in lessons
        ])

    @action(detail=True, methods=["get", "post", "delete"], permission_classes=[permissions.AllowAny])
    def reviews(self, request, pk=None):
        """GET: the course's rating, reviews and whether the viewer may review it. POST {score, text}: add or update
        the viewer's own review. DELETE: remove it."""
        from .course_reviews import CourseReviewError, delete_review, reviews_payload, save_review
        program = self.get_object()
        if request.method != "GET" and not request.user.is_authenticated:
            return Response({"detail": "Sign in to review this course."}, status=status.HTTP_401_UNAUTHORIZED)
        if request.method == "POST":
            try:
                save_review(program, request.user, score=request.data.get("score"), text=str(request.data.get("text", "")))
            except CourseReviewError as e:
                return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        elif request.method == "DELETE":
            review_id = request.query_params.get("review")
            if review_id:
                from .course_reviews import remove_review_as_admin
                from .course_services import is_platform_admin
                if not is_platform_admin(request.user):
                    return Response({"detail": "Only an administrator can remove another learner's review."}, status=status.HTTP_403_FORBIDDEN)
                if not remove_review_as_admin(program, review_id):
                    return Response(status=status.HTTP_404_NOT_FOUND)
            elif not delete_review(program, request.user):
                return Response(status=status.HTTP_404_NOT_FOUND)
        return Response(reviews_payload(program, request.user))

    @action(detail=True, methods=["get", "post"], permission_classes=[permissions.IsAuthenticated])
    def discussions(self, request, pk=None):
        """GET ?lesson=<id>&q=<text>: the course's threads, newest activity first. POST {title, body, lesson?}: start
        a thread. Enrolled learners and course staff only."""
        from .course_discussions import DiscussionError, can_participate, create_thread, list_threads, thread_detail
        program = self.get_object()
        if not can_participate(program, request.user):
            return Response({"detail": "Enroll in this course to join its discussions."}, status=status.HTTP_403_FORBIDDEN)
        if request.method == "POST":
            try:
                thread = create_thread(
                    program, request.user, title=str(request.data.get("title", "")), body=str(request.data.get("body", "")),
                    lesson_id=request.data.get("lesson") or None,
                )
            except DiscussionError as e:
                return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
            return Response(thread_detail(thread, request.user), status=status.HTTP_201_CREATED)
        return Response(list_threads(
            program, request.user, lesson_id=request.query_params.get("lesson") or None, query=request.query_params.get("q", ""),
        ))

    @action(
        detail=True, methods=["get", "post", "patch", "delete"], permission_classes=[permissions.IsAuthenticated],
        url_path=r"discussions/(?P<post_id>[0-9a-fA-F-]{32,36})",
    )
    def discussion_post(self, request, pk=None, post_id=None):
        """GET: a thread with its replies. POST {body}: reply to the thread. PATCH {body, title?}: edit your own post.
        DELETE: remove a post (its author or course staff)."""
        from .course_discussions import DiscussionError, can_participate, delete_post, edit_post, reply_to, thread_detail
        from .models import CourseDiscussionPost
        program = self.get_object()
        if not can_participate(program, request.user):
            return Response({"detail": "Enroll in this course to join its discussions."}, status=status.HTTP_403_FORBIDDEN)
        post = CourseDiscussionPost.objects.select_related("program", "author", "lesson", "parent").filter(pk=post_id, program=program).first()
        if post is None:
            return Response(status=status.HTTP_404_NOT_FOUND)
        thread = post.parent or post
        try:
            if request.method == "POST":
                reply_to(thread, request.user, body=str(request.data.get("body", "")))
            elif request.method == "PATCH":
                title = request.data.get("title")
                edit_post(post, request.user, body=str(request.data.get("body", "")), title=None if title is None else str(title))
            elif request.method == "DELETE":
                delete_post(post, request.user)
                if post.pk == thread.pk:
                    return Response(status=status.HTTP_204_NO_CONTENT)
        except PermissionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except DiscussionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        thread.refresh_from_db()
        return Response(thread_detail(thread, request.user))

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def enroll(self, request, pk=None):
        """Free courses enroll straight away (201). A paid course needs {"phone_number"}: the Mobile Money payment is
        started and the enrollment waits as PAYMENT_PENDING (202) until the provider's webhook confirms it."""
        program = self.get_object()
        if requires_payment(program, request.user):
            from payments.gateways import get_active_gateway
            from transactions.locks import get_booking_lock_client
            try:
                enrollment = pay_for_training(
                    program=program, student=request.user, phone_number=request.data.get("phone_number", ""),
                    lock_client=get_booking_lock_client(), payment_gateway=get_active_gateway(),
                )
            except AlreadyEnrolledError as e:
                return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
            except CoursePaymentInProgressError as e:
                return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
            except CoursePaymentError as e:
                return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
            except Exception:
                logger.exception("Course payment infrastructure is unavailable.")
                return Response(
                    {"detail": "Payments are temporarily unavailable. Please try again later."},
                    status=status.HTTP_503_SERVICE_UNAVAILABLE,
                )
            code = status.HTTP_202_ACCEPTED if enrollment.status == TrainingEnrollmentStatus.PAYMENT_PENDING else status.HTTP_201_CREATED
            return Response(TrainingEnrollmentSerializer(enrollment).data, status=code)
        try:
            enrollment = enroll_in_training(program=program, student=request.user)
        except AlreadyEnrolledError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        return Response(TrainingEnrollmentSerializer(enrollment).data, status=status.HTTP_201_CREATED)


class MyEnrollmentPagination(PageNumberPagination):
    """The catalogue page maps every enrollment onto its program, so it
    needs the full set — the default 20-per-page would silently hide a
    student's enrollment in any program beyond the first page."""
    page_size = 100


class MyEnrollmentViewSet(viewsets.ReadOnlyModelViewSet):
    """A student's own enrollments — scoped to self, the same pattern
    as MyRoomAllocationViewSet and every other 'my X' endpoint."""
    serializer_class = TrainingEnrollmentSerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = MyEnrollmentPagination

    @staticmethod
    def _transition(fn, enrollment):
        try:
            fn(enrollment)
        except InvalidEnrollmentTransitionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        return Response(TrainingEnrollmentSerializer(enrollment).data)

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return TrainingEnrollment.objects.none()
        return TrainingEnrollment.objects.filter(student=self.request.user).select_related("program", "booking__escrow").order_by("-enrolled_at")

    @action(detail=True, methods=["post"])
    def start(self, request, pk=None):
        """The real gap this closes: enrollment could only ever go
        ENROLLED → COMPLETED, with no way to mark IN_PROGRESS."""
        enrollment = self.get_object()
        return self._transition(mark_training_in_progress, enrollment)

    @action(detail=True, methods=["post"])
    def drop(self, request, pk=None):
        """The real gap this closes: a student had no way to back out
        of a training they'd enrolled in."""
        enrollment = self.get_object()
        return self._transition(drop_training, enrollment)

    @action(detail=True, methods=["get"])
    def course(self, request, pk=None):
        """The course player's data: syllabus, lesson content and the
        learner's own progress (never the quiz answers)."""
        enrollment = self.get_object()
        if enrollment.status == TrainingEnrollmentStatus.PAYMENT_PENDING:
            return Response({"detail": "Pay for this course to open it."}, status=status.HTTP_402_PAYMENT_REQUIRED)
        if enrollment.status == TrainingEnrollmentStatus.DROPPED:
            return Response({"detail": "You're no longer enrolled in this course."}, status=status.HTTP_403_FORBIDDEN)
        return Response(learner_outline(enrollment, request))

    @action(detail=True, methods=["post"], url_path=r"lessons/(?P<lesson_id>[0-9a-fA-F-]{32,36})/complete")
    def complete_lesson(self, request, pk=None, lesson_id=None):
        enrollment = self.get_object()
        try:
            complete_lesson(enrollment, lesson_id)
        except (InvalidEnrollmentTransitionError, CourseError) as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        enrollment.refresh_from_db()
        return Response({"status": enrollment.status, "progress": course_progress(enrollment)})

    @action(detail=True, methods=["post"], parser_classes=[MultiPartParser], url_path=r"assignments/(?P<lesson_id>[0-9a-fA-F-]{32,36})/submit")
    def submit_assignment(self, request, pk=None, lesson_id=None):
        enrollment = self.get_object()
        file = request.FILES.get("file")
        if file is None:
            return Response({"detail": "Attach your PDF as 'file'."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            submission = submit_assignment(enrollment, lesson_id, file)
        except (InvalidEnrollmentTransitionError, CourseError) as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT if isinstance(e, InvalidEnrollmentTransitionError) else status.HTTP_400_BAD_REQUEST)
        return Response({"status": submission.status}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path=r"assignments/(?P<lesson_id>[0-9a-fA-F-]{32,36})/file")
    def assignment_file(self, request, pk=None, lesson_id=None):
        """A learner can always re-open their own submitted PDF."""
        enrollment = self.get_object()
        submission = AssignmentSubmission.objects.filter(enrollment=enrollment, lesson_id=lesson_id).first()
        if submission is None:
            return Response(status=status.HTTP_404_NOT_FOUND)
        return pdf_response(submission)

    @action(detail=True, methods=["get"], url_path=r"assignments/(?P<lesson_id>[0-9a-fA-F-]{32,36})/peer")
    def peer_queue(self, request, pk=None, lesson_id=None):
        """A few classmates' anonymous submissions waiting for a review, for a peer-reviewed assignment the learner
        has handed in themselves."""
        from .models import Lesson
        from .peer_review import PEER_REVIEWS_REQUIRED, review_queue
        enrollment = self.get_object()
        lesson = Lesson.objects.filter(pk=lesson_id, module__program=enrollment.program).first()
        if lesson is None:
            return Response(status=status.HTTP_404_NOT_FOUND)
        try:
            items = review_queue(enrollment, lesson)
        except CourseError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        return Response({"required": PEER_REVIEWS_REQUIRED, "items": items})

    @action(detail=True, methods=["get"], url_path=r"peer/(?P<submission_id>[0-9a-fA-F-]{32,36})/file")
    def peer_file(self, request, pk=None, submission_id=None):
        from .peer_review import reviewable_submission
        enrollment = self.get_object()
        try:
            submission = reviewable_submission(enrollment, submission_id)
        except CourseError as e:
            return Response({"detail": str(e)}, status=status.HTTP_404_NOT_FOUND)
        return pdf_response(submission)

    @action(detail=True, methods=["post"], url_path=r"peer/(?P<submission_id>[0-9a-fA-F-]{32,36})/review")
    def peer_review(self, request, pk=None, submission_id=None):
        from .peer_review import submit_peer_review
        enrollment = self.get_object()
        try:
            submit_peer_review(
                enrollment, submission_id, decision=str(request.data.get("decision", "")), feedback=str(request.data.get("feedback", "")),
            )
        except CourseError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        return Response({"reviewed": True}, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path=r"quizzes/(?P<lesson_id>[0-9a-fA-F-]{32,36})/submit")
    def submit_quiz(self, request, pk=None, lesson_id=None):
        enrollment = self.get_object()
        answers = request.data.get("answers")
        if not isinstance(answers, dict):
            return Response({"detail": "answers must be an object of question id to selected choice ids."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            result = submit_quiz(enrollment, lesson_id, answers)
        except QuizLockedError as e:
            return Response({"detail": str(e), "retry_at": e.retry_at}, status=status.HTTP_409_CONFLICT)
        except (InvalidEnrollmentTransitionError, CourseError) as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        enrollment.refresh_from_db()
        return Response({**result, "status": enrollment.status, "progress": course_progress(enrollment)})


def _certificates_by_user(user_ids) -> dict:
    """Loads verified Oaziland certificates for a batch of applicants in 1 query (zero N+1)."""
    ids = list(set(user_ids))
    if not ids:
        return {}
    grouped = {uid: [] for uid in ids}
    rows = (
        TrainingEnrollment.objects.select_related("program")
        .filter(student_id__in=ids, certificate_issued_at__isnull=False)
        .exclude(certificate_code="")
        .order_by("-certificate_issued_at")
    )
    for row in rows:
        bucket = grouped[row.student_id]
        if len(bucket) < 5:
            bucket.append({"code": row.certificate_code, "title": row.program.title})
    return grouped


def _cv_pdf_response(application: JobApplication):
    """Streams an applicant's private PDF CV safely with nosniff headers."""
    safe_name = (application.cv_filename or "cv.pdf").replace('"', "")
    response = FileResponse(application.cv_file.open("rb"), content_type="application/pdf")
    response["Content-Disposition"] = f'attachment; filename="{safe_name}"'
    response["X-Content-Type-Options"] = "nosniff"
    return response


class JobPostingViewSet(viewsets.ModelViewSet):
    """list/retrieve public — browsing open positions shouldn't require an account;
    creating a job requires KYC verification + automated anti-scam text moderation;
    only the posting's own poster can update it, view applicants, or download applicant CVs."""
    serializer_class = JobPostingSerializer
    permission_classes = [permissions.IsAuthenticatedOrReadOnly, IsOwnerOrReadOnly]

    def get_permissions(self):
        if self.action == "create":
            return [IsKycVerified()]
        return super().get_permissions()

    def get_throttles(self):
        throttles = super().get_throttles()
        if self.action == "create":
            self.throttle_scope = "job_create"
            throttles.append(ScopedRateThrottle())
        elif self.action == "apply":
            self.throttle_scope = "job_apply"
            throttles.append(ScopedRateThrottle())
        elif self.action == "record_view":
            self.throttle_scope = "job_view"
            throttles.append(ScopedRateThrottle())
        return throttles

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return JobPosting.objects.none()
        queryset = (
            JobPosting.objects.select_related("quarter__village_or_district", "posted_by__employer_profile")
            .prefetch_related("screening_questions")
            .annotate(applications_total=Count("applications"))
        )
        if self.action != "list":
            return queryset
        params = self.request.query_params
        user = self.request.user
        # "mine" is a poster's own list, closed ones included; everyone else only sees what can still be applied to.
        if params.get("mine") and user.is_authenticated:
            queryset = queryset.filter(posted_by=user)
        else:
            queryset = queryset.filter(status="OPEN").filter(Q(closes_at__isnull=True) | Q(closes_at__gt=timezone.now()))
            if user.is_authenticated:
                from engagement.models import BlockRelationship
                blocked_either_way = set(
                    BlockRelationship.objects.filter(blocker=user).values_list("blocked_id", flat=True)
                ) | set(
                    BlockRelationship.objects.filter(blocked=user).values_list("blocker_id", flat=True)
                )
                if blocked_either_way:
                    queryset = queryset.exclude(posted_by_id__in=blocked_either_way)
        role = params.get("role_category")
        if role:
            queryset = queryset.filter(role_category=role)
        emp_type = params.get("employment_type")
        if emp_type:
            queryset = queryset.filter(employment_type=emp_type)
        workplace = params.get("workplace_type")
        if workplace:
            queryset = queryset.filter(workplace_type=workplace)
        quarter_id = params.get("quarter")
        if quarter_id:
            queryset = queryset.filter(quarter_id=quarter_id)
        text = (params.get("q") or "").strip()
        if text:
            queryset = queryset.filter(
                Q(title__icontains=text)
                | Q(company_name__icontains=text)
                | Q(description__icontains=text)
                | Q(quarter__name__icontains=text)
                | Q(quarter__village_or_district__name__icontains=text)
            )
        # Featured jobs (a paid boost still running) come first, then newest.
        from django.db.models import Case, IntegerField, Value, When
        featured_rank = Case(When(featured_until__gt=timezone.now(), then=Value(0)), default=Value(1), output_field=IntegerField())
        return queryset.order_by(featured_rank, "-posted_at")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        user = getattr(self.request, "user", None)
        if user is not None and user.is_authenticated:
            context["my_applications"] = dict(JobApplication.objects.filter(applicant=user).values_list("job_posting_id", "status"))
        return context

    def _moderation_extra(self, data, instance=None) -> str:
        """Everything besides title/company/description that a poster writes and applicants read."""
        def pick(key):
            return data.get(key, getattr(instance, key, "") if instance is not None else "")
        parts = [pick("requirements"), pick("benefits"), " ".join(pick("skills") or [])]
        if "screening_questions" in data:
            parts.extend(q.get("text", "") for q in data["screening_questions"])
        elif instance is not None:
            parts.extend(q.text for q in instance.screening_questions.all())
        return "\n".join(part for part in parts if part)

    @staticmethod
    def _body(request):
        """Request data as a plain dict; list fields sent as JSON text inside multipart (when a cover image is attached)
        are parsed back into lists."""
        import json
        data = request.data.dict() if hasattr(request.data, "dict") else dict(request.data)
        for key in ("skills", "screening_questions"):
            if isinstance(data.get(key), str):
                try:
                    data[key] = json.loads(data[key] or "[]")
                except ValueError:
                    data[key] = None  # fails validation with a clear "not a list" error
        for key in ("min_experience_years", "quarter", "salary_min_xaf", "salary_max_xaf", "closes_at"):
            if data.get(key) == "":
                data[key] = None  # what DRF does for blank form input on nullable fields, lost by the dict copy
        if hasattr(request.data, "get") and request.FILES.get("cover_image"):
            data["cover_image"] = request.FILES["cover_image"]
        return data

    def create(self, request, *args, **kwargs):
        from trust_safety.services import ContentBlockedError

        serializer = self.get_serializer(data=self._body(request))
        serializer.is_valid(raise_exception=True)
        try:
            moderate_job_posting_text(
                title=serializer.validated_data.get("title", ""),
                company_name=serializer.validated_data.get("company_name", ""),
                description=serializer.validated_data.get("description", ""),
                extra=self._moderation_extra(serializer.validated_data),
            )
        except ContentBlockedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        posting = serializer.save(posted_by=request.user)
        try:
            notify_matching_job_alerts(posting)
        except Exception:  # an alert problem must never undo a published job
            logger.exception("Job alert fan-out failed for job %s", posting.id)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        from trust_safety.services import ContentBlockedError

        partial = kwargs.pop("partial", False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=self._body(request), partial=partial)
        serializer.is_valid(raise_exception=True)
        try:
            moderate_job_posting_text(
                title=serializer.validated_data.get("title", instance.title),
                company_name=serializer.validated_data.get("company_name", instance.company_name),
                description=serializer.validated_data.get("description", instance.description),
                extra=self._moderation_extra(serializer.validated_data, instance),
            )
        except ContentBlockedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        self.perform_update(serializer)
        return Response(serializer.data)

    @action(detail=False, methods=["get"], permission_classes=[permissions.IsAuthenticated])
    def recommended(self, request):
        """Open jobs similar to what the signed-in user has applied to or set alerts for."""
        ids = [job.pk for job in recommended_jobs(request.user)]
        jobs = self.get_queryset().filter(pk__in=ids).order_by("-posted_at")
        return Response(self.get_serializer(jobs, many=True).data)

    @action(detail=True, methods=["post"], url_path="view", permission_classes=[permissions.AllowAny])
    def record_view(self, request, pk=None):
        """Counts one open of the job's page (the poster's own opens don't count). Called by the clients, not by
        the plain GET, so server-side page renders and link previews don't inflate the number."""
        from django.db.models import F
        posting = self.get_object()
        if not (request.user.is_authenticated and request.user.id == posting.posted_by_id):
            JobPosting.objects.filter(pk=posting.pk).update(view_count=F("view_count") + 1)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(
        detail=True,
        methods=["post"],
        permission_classes=[permissions.IsAuthenticated],
        parser_classes=[JSONParser, MultiPartParser, FormParser],
    )
    def apply(self, request, pk=None):
        posting = self.get_object()
        input_serializer = JobApplySerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        try:
            application = apply_to_job(
                job_posting=posting,
                applicant=request.user,
                cover_message=input_serializer.validated_data["cover_message"],
                cv_file=input_serializer.validated_data.get("cv_file"),
                years_experience=input_serializer.validated_data.get("years_experience"),
                screening_answers=input_serializer.validated_data.get("screening_answers"),
                use_profile=input_serializer.validated_data.get("use_profile", False),
            )
        except (InvalidCvError, InvalidScreeningAnswersError, NoApplicantProfileError) as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except AlreadyAppliedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        except JobNotOpenError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        except OwnJobError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        certs = _certificates_by_user([request.user.id])
        return Response(JobApplicationSerializer(application, context={"certificates_by_user": certs}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def feature(self, request, pk=None):
        """The poster buys a Featured boost for this job, paid from the wallet or by Mobile Money (see boosts.py)."""
        from marketplace.boosts import BoostError
        from marketplace.serializers import BoostListingSerializer
        from payments.gateways import get_active_gateway
        from .boosts import feature_job

        posting = self.get_object()
        data = BoostListingSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        try:
            posting, price = feature_job(
                job=posting, user=request.user, duration_unit=data.validated_data["duration_unit"],
                quantity=data.validated_data["quantity"], pay_with=data.validated_data["pay_with"],
                phone_number=data.validated_data["phone_number"],
                payment_gateway=get_active_gateway() if data.validated_data["pay_with"] == "MOMO" else None,
            )
        except BoostError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"id": str(posting.id), "featured_until": posting.featured_until.isoformat(), "price_xaf": str(price)})

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def close(self, request, pk=None):
        """The poster stops taking applications (a filled position, or one that was posted by mistake)."""
        posting = self.get_object()
        if posting.posted_by_id != request.user.id:
            return Response({"detail": "Only the job's poster can close it."}, status=status.HTTP_403_FORBIDDEN)
        close_job_posting(job_posting=posting)
        return Response(self.get_serializer(posting).data)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def reopen(self, request, pk=None):
        """Lets the job's poster reopen a closed job posting."""
        posting = self.get_object()
        if posting.posted_by_id != request.user.id:
            return Response({"detail": "Only the job's poster can reopen it."}, status=status.HTTP_403_FORBIDDEN)
        reopen_job_posting(job_posting=posting)
        return Response(self.get_serializer(posting).data)

    @action(detail=True, methods=["get"], permission_classes=[permissions.IsAuthenticated])
    def applications(self, request, pk=None):
        """Only the job's own poster can see who applied — a real
        privacy boundary, not just an oversight of who calls this."""
        posting = self.get_object()
        if posting.posted_by_id != request.user.id:
            return Response({"detail": "Only the job's poster can view its applications."}, status=status.HTTP_403_FORBIDDEN)
        params = request.query_params
        queryset = posting.applications.select_related("applicant", "job_posting")
        if params.get("status"):
            queryset = queryset.filter(status=params["status"])
        if params.get("has_cv") in ("1", "true"):
            queryset = queryset.exclude(cv_file="")
        if params.get("min_years", "").isdigit():
            queryset = queryset.filter(years_experience__gte=int(params["min_years"]))
        name = (params.get("q") or "").strip()
        if name:
            queryset = queryset.filter(
                Q(applicant__first_name__icontains=name) | Q(applicant__last_name__icontains=name) | Q(applicant__username__icontains=name)
            )
        apps = list(queryset.order_by("-applied_at"))
        if params.get("screening") == "passed":
            apps = [a for a in apps if all(x.get("meets_ideal", True) for x in a.screening_answers or [])]
        certs = _certificates_by_user([a.applicant_id for a in apps])
        if params.get("ordering") == "best":
            # Applicants who gave the answers the poster hoped for come first, then more experience, then more certificates.
            apps.sort(key=lambda a: (
                not all(x.get("meets_ideal", True) for x in a.screening_answers or []),
                -(a.years_experience if a.years_experience is not None else -1),
                -len(certs.get(a.applicant_id, [])),
            ))
        return Response(JobApplicationSerializer(apps, many=True, context={"certificates_by_user": certs}).data)

    @action(
        detail=True,
        methods=["get"],
        url_path=r"applications/(?P<application_id>[0-9a-fA-F-]{32,36})/cv",
        permission_classes=[permissions.IsAuthenticated],
    )
    def application_cv(self, request, pk=None, application_id=None):
        """Permission-checked CV download: only the job's poster or the applicant themselves may download the PDF."""
        posting = self.get_object()
        application = posting.applications.filter(id=application_id).first()
        if application is None or not application.cv_file:
            return Response({"detail": "No CV was uploaded with this application."}, status=status.HTTP_404_NOT_FOUND)
        if request.user.id not in (posting.posted_by_id, application.applicant_id):
            return Response({"detail": "Only the job's poster or the applicant can download this CV."}, status=status.HTTP_403_FORBIDDEN)
        return _cv_pdf_response(application)

    @action(detail=True, methods=["post"], url_path="update-application", permission_classes=[permissions.IsAuthenticated])
    def update_application(self, request, pk=None):
        """The real gap this closes: update_application_status() existed
        and was tested, but a poster could only ever VIEW who applied
        (see 'applications' above) — never actually shortlist, reject,
        or hire anyone through the app."""
        posting = self.get_object()
        if posting.posted_by_id != request.user.id:
            return Response({"detail": "Only the job's poster can update an application's status."}, status=status.HTTP_403_FORBIDDEN)
        input_serializer = UpdateApplicationStatusSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        application = posting.applications.select_related("applicant", "job_posting").filter(id=input_serializer.validated_data["application_id"]).first()
        if application is None:
            return Response({"detail": "That application was not found on this job posting."}, status=status.HTTP_404_NOT_FOUND)
        update_application_status(application=application, new_status=input_serializer.validated_data["new_status"])
        certs = _certificates_by_user([application.applicant_id])
        return Response(JobApplicationSerializer(application, context={"certificates_by_user": certs}).data)

    @action(detail=True, methods=["post"], permission_classes=[permissions.IsAuthenticated])
    def share(self, request, pk=None):
        """The real gap this closes: share_job_posting_via_whatsapp()
        reused Part B's build_whatsapp_action() exactly as designed,
        but nothing ever exposed it over HTTP."""
        posting = self.get_object()
        input_serializer = ShareJobPostingSerializer(data=request.data)
        input_serializer.is_valid(raise_exception=True)
        result = share_job_posting_via_whatsapp(
            job_posting=posting, shared_by=request.user,
            recipient_phone=input_serializer.validated_data["recipient_phone"],
        )
        return Response({"deep_link": result["deep_link"], "message": result["message"]})


class MyJobApplicationViewSet(viewsets.ReadOnlyModelViewSet):
    """A real applicant's own application history — plus CV download and withdrawal."""
    serializer_class = JobApplicationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return JobApplication.objects.none()
        return JobApplication.objects.filter(applicant=self.request.user).select_related("applicant", "job_posting").order_by("-applied_at")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        user = getattr(self.request, "user", None)
        if user is not None and user.is_authenticated:
            context["certificates_by_user"] = _certificates_by_user([user.id])
        return context

    @action(detail=True, methods=["get"])
    def cv(self, request, pk=None):
        application = self.get_object()
        if not application.cv_file:
            return Response({"detail": "No CV was uploaded with this application."}, status=status.HTTP_404_NOT_FOUND)
        return _cv_pdf_response(application)

    @action(detail=True, methods=["post"])
    def withdraw(self, request, pk=None):
        application = self.get_object()
        try:
            withdraw_job_application(application=application, user=request.user)
        except JobNotOpenError as e:
            return Response({"detail": str(e)}, status=status.HTTP_409_CONFLICT)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MyEmployerProfileView(APIView):
    """GET/PUT/PATCH /api/my-employer-profile/ — the signed-in poster's company page (logo, about, website)."""
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get(self, request):
        profile = EmployerProfile.objects.filter(user=request.user).first()
        if profile is None:
            return Response({"detail": "You haven't set up a company profile yet."}, status=status.HTTP_404_NOT_FOUND)
        return Response(EmployerProfileSerializer(profile, context={"request": request}).data)

    def _save(self, request, partial):
        profile = EmployerProfile.objects.filter(user=request.user).first()
        serializer = EmployerProfileSerializer(profile, data=request.data, partial=partial and profile is not None, context={"request": request})
        serializer.is_valid(raise_exception=True)
        serializer.save(user=request.user) if profile is None else serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED if profile is None else status.HTTP_200_OK)

    def put(self, request):
        return self._save(request, partial=False)

    def patch(self, request):
        return self._save(request, partial=True)


class JobFeatureOptionsView(APIView):
    """The Featured-job lengths on sale and their unit prices (set by admins in the pricing editor)."""
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        from .boosts import feature_options
        return Response({"options": feature_options()})


class MyApplicantProfileView(APIView):
    """GET/PUT/PATCH/DELETE /api/my-applicant-profile/ — the signed-in job seeker's reusable profile."""
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        profile = ApplicantProfile.objects.filter(user=request.user).first()
        if profile is None:
            return Response({"detail": "You haven't created a profile yet."}, status=status.HTTP_404_NOT_FOUND)
        return Response(ApplicantProfileSerializer(profile).data)

    def _save(self, request, partial):
        profile = ApplicantProfile.objects.filter(user=request.user).first()
        serializer = ApplicantProfileSerializer(profile, data=request.data, partial=partial and profile is not None)
        serializer.is_valid(raise_exception=True)
        serializer.save(user=request.user) if profile is None else serializer.save()
        return Response(serializer.data, status=status.HTTP_201_CREATED if profile is None else status.HTTP_200_OK)

    def put(self, request):
        return self._save(request, partial=False)

    def patch(self, request):
        return self._save(request, partial=True)

    def delete(self, request):
        ApplicantProfile.objects.filter(user=request.user).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class PublicEmployerView(APIView):
    """GET /api/employers/<user id>/ — a company's public page: its profile and every job it currently has open.
    The id is the poster's user id (already public as a job's `posted_by`), so jobs can link straight to it."""
    permission_classes = [permissions.AllowAny]

    def get(self, request, user_id):
        profile = EmployerProfile.objects.select_related("user").filter(user_id=user_id).first()
        if profile is None:
            return Response({"detail": "This company has no public page."}, status=status.HTTP_404_NOT_FOUND)
        user = request.user
        if user.is_authenticated and user.id != profile.user_id:
            from engagement.services import is_blocked_either_way
            if is_blocked_either_way(profile.user, user):
                return Response({"detail": "This company has no public page."}, status=status.HTTP_404_NOT_FOUND)
        jobs = (
            JobPosting.objects.filter(posted_by_id=profile.user_id, status="OPEN")
            .filter(Q(closes_at__isnull=True) | Q(closes_at__gt=timezone.now()))
            .select_related("quarter__village_or_district", "posted_by__employer_profile")
            .prefetch_related("screening_questions")
            .annotate(applications_total=Count("applications"))
            .order_by("-posted_at")
        )
        context = {"request": request}
        if user.is_authenticated:
            context["my_applications"] = dict(JobApplication.objects.filter(applicant=user).values_list("job_posting_id", "status"))
        data = EmployerProfileSerializer(profile, context=context).data
        data["id"] = str(profile.user_id)
        data["jobs"] = JobPostingSerializer(jobs, many=True, context=context).data
        return Response(data)


class JobAlertViewSet(viewsets.ModelViewSet):
    """A user's own saved job searches; matching new jobs notify them."""
    serializer_class = JobAlertSerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = None
    MAX_ALERTS = 10

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return JobAlert.objects.none()
        return JobAlert.objects.filter(user=self.request.user).select_related("quarter")

    def perform_create(self, serializer):
        if self.get_queryset().count() >= self.MAX_ALERTS:
            from rest_framework.exceptions import ValidationError
            raise ValidationError({"detail": f"You can have at most {self.MAX_ALERTS} job alerts."})
        serializer.save(user=self.request.user)


class CertificateView(viewsets.ViewSet):
    """GET /api/certificates/<code>/ — public verification of a course certificate. Shows only what is printed on
    the certificate itself, so an employer can confirm it's genuine."""
    permission_classes = [permissions.AllowAny]
    # Every page view makes several reads (the web server's metadata + page fetches, then the image), often from the
    # web server's single IP, so verification gets its own bucket instead of the 60/hour anonymous one.
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = "certificate_view"

    @staticmethod
    def _find(code):
        return (
            TrainingEnrollment.objects.select_related(
                "student", "program__provider", "program__certificate_template", "certificate_design",
            )
            .filter(certificate_code=str(code or "").strip().upper(), certificate_issued_at__isnull=False)
            .first()
        )

    @action(detail=True, methods=["get"])
    def pdf(self, request, pk=None):
        """GET /api/certificates/<code>/pdf/?lang=fr — the certificate as a downloadable PDF."""
        from django.http import HttpResponse
        from .certificate_pdf import render_certificate_pdf
        enrollment = self._find(pk)
        if enrollment is None:
            return Response({"detail": "No certificate with this code exists."}, status=status.HTTP_404_NOT_FOUND)
        locale = "fr" if request.query_params.get("lang") == "fr" else "en"
        response = HttpResponse(render_certificate_pdf(enrollment, locale), content_type="application/pdf")
        response["Content-Disposition"] = f'attachment; filename="oaziland-certificate-{enrollment.certificate_code}.pdf"'
        return response

    @action(detail=True, methods=["get"])
    def image(self, request, pk=None):
        """GET /api/certificates/<code>/image/?lang=fr — the certificate as a PNG, as shown on the verification page."""
        from django.http import HttpResponse
        from .certificate_pdf import render_certificate_image
        from .certificate_templates import to_png
        enrollment = self._find(pk)
        if enrollment is None:
            return Response({"detail": "No certificate with this code exists."}, status=status.HTTP_404_NOT_FOUND)
        locale = "fr" if request.query_params.get("lang") == "fr" else "en"
        response = HttpResponse(to_png(render_certificate_image(enrollment, locale)), content_type="image/png")
        response["Cache-Control"] = "public, max-age=300"
        return response

    def retrieve(self, request, pk=None):
        enrollment = self._find(pk)
        if enrollment is None:
            return Response({"detail": "No certificate with this code exists."}, status=status.HTTP_404_NOT_FOUND)
        program, student = enrollment.program, enrollment.student
        return Response({
            "code": enrollment.certificate_code,
            "learner_name": student.full_name or student.username,
            "course_id": str(program.id),
            "course_title": program.title,
            "category": program.category,
            "provider_name": program.provider.full_name or program.provider.username,
            "issued_at": enrollment.certificate_issued_at,
            "completed_at": enrollment.completed_at or enrollment.certificate_issued_at,
            "expires_at": enrollment.certificate_expires_at,
            "is_expired": bool(enrollment.certificate_expires_at and enrollment.certificate_expires_at <= timezone.now()),
            "hours": enrollment.certificate_hours,
            "grade_percent": enrollment.certificate_grade_percent,
            "lesson_count": lessons_of(program).count(),
            "orientation": getattr(certificate_design(enrollment), "orientation", "LANDSCAPE"),
        })


class TrainerPublicView(viewsets.ViewSet):
    """GET /api/trainers/<user id>/ — a trainer's public page: profile, stats and published courses."""
    permission_classes = [permissions.AllowAny]

    def retrieve(self, request, pk=None):
        from identity.models import User
        from .trainer_profiles import public_profile
        user = User.objects.filter(pk=pk, is_active=True).first() if _is_uuid(pk) else None
        data = public_profile(user, request) if user else None
        if data is None:
            return Response({"detail": "Trainer not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(data)


class MyTrainerProfileView(viewsets.ViewSet):
    """GET / PUT {headline, bio, website} /api/my-trainer-profile/ — the signed-in trainer's own public profile."""
    permission_classes = [permissions.IsAuthenticated]

    def list(self, request):
        from .trainer_profiles import my_profile_payload
        return Response(my_profile_payload(request.user))

    @action(detail=False, methods=["put"], url_path="save")
    def save(self, request):
        from .trainer_profiles import TrainerProfileError, save_my_profile
        try:
            return Response(save_my_profile(request.user, request.data))
        except TrainerProfileError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)


def _is_uuid(value) -> bool:
    import uuid
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False
