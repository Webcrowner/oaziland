"""
social.views — the connected-social-accounts API. A user can only ever
manage their OWN links through this endpoint (get_queryset scopes it),
and creating one REPLACES any existing link for that platform rather
than erroring on a duplicate — matches link_social_account()'s own
update_or_create behavior exactly.
"""
import datetime

from django.conf import settings
from rest_framework import viewsets, permissions, status
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.decorators import action
from rest_framework.throttling import UserRateThrottle
from drf_spectacular.utils import extend_schema
from .models import SocialAccountLink, Conversation, Post, Comment, ContentStatus, Rating, Review
from .serializers import SocialAccountLinkSerializer, ConversationSerializer, MessageSerializer, PostSerializer, ReelSerializer, CommentSerializer, RatingSerializer, ReviewSerializer, _display_name
from .services import (
    link_social_account, create_or_update_rating, create_review, CannotRateSelfError, RatingNotEarnedError,
    ReviewRequiresCompletedBookingError, AlreadyReviewedError, is_following, is_mutual_follow,
    toggle_follow, get_follow_counts,
)


class SocialAccountLinkViewSet(viewsets.ModelViewSet):
    serializer_class = SocialAccountLinkSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        # WHY this guard: drf-spectacular calls get_queryset() during
        # schema generation with no real authenticated user, which
        # previously crashed comparing AnonymousUser to a UUID field.
        if getattr(self, "swagger_fake_view", False):
            return SocialAccountLink.objects.none()
        return SocialAccountLink.objects.filter(user=self.request.user).order_by("-added_at")

    def perform_create(self, serializer):
        link_social_account(
            user=self.request.user,
            platform=serializer.validated_data["platform"],
            handle_or_url=serializer.validated_data["handle_or_url"],
        )


class TestimonialsView(APIView):
    """Real testimonials — pulls from Review (tied to a completed
    Booking, so only people who actually transacted can appear here),
    filtered to a 4+ star score WITH actual written text. WHY this
    never fabricates content: an early-stage platform may genuinely
    have few or zero qualifying reviews yet — this returns exactly
    what's real, including an honestly empty list, rather than ever
    showing placeholder testimonials that didn't happen."""
    permission_classes = [permissions.AllowAny]

    @extend_schema(responses={200: dict})
    def get(self, request):
        from .models import Review
        reviews = Review.objects.filter(score__gte=4).exclude(text="").select_related("author").order_by("-created_at")[:20]
        results = [
            {
                "id": r.id,
                "author_id": str(r.author_id),
                "author_name": r.author.full_name or r.author.username,
                "score": r.score,
                "text": r.text,
                "created_at": r.created_at,
            }
            for r in reviews
        ]
        return Response({"count": len(results), "results": results})


class ChatThrottle(UserRateThrottle):
    scope = "chat"


class VideoThrottle(UserRateThrottle):
    scope = "videos"


class PostCreateThrottle(UserRateThrottle):
    scope = "post_create"


class VideoDownloadThrottle(UserRateThrottle):
    scope = "video_downloads"


class CommentCreateThrottle(UserRateThrottle):
    scope = "comment_create"


# Actions that serve the full-screen video experience (ReelSerializer, own throttle bucket).
VIDEO_ACTIONS = {"reels", "reel_detail", "trending_tags", "record_view", "creator_profile"}
VIEW_DEDUPE_SECONDS = 60 * 60


# Deliberately identical whichever side blocked, so a block never reveals itself.
BLOCKED_MESSAGE_DETAIL = "You can't message this user."


class ConversationViewSet(viewsets.ModelViewSet):
    """A real inbox — list/retrieve/create all scoped to conversations
    the requester is actually a participant in. WHY create looks for
    an EXISTING conversation with the same participant first: starting
    a new, empty conversation every time someone messages the same
    person again would fragment message history across many
    conversations instead of keeping one real thread."""
    serializer_class = ConversationSerializer
    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [ChatThrottle]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Conversation.objects.none()
        return Conversation.objects.filter(participants=self.request.user).order_by("-created_at")

    def get_serializer_context(self):
        return {"request": self.request}

    def create(self, request, *args, **kwargs):
        participant_id = request.data.get("participant_id")
        if not participant_id:
            return Response({"detail": "participant_id is required."}, status=status.HTTP_400_BAD_REQUEST)

        existing = Conversation.objects.filter(participants=request.user).filter(participants=participant_id).first()
        if existing:
            return Response(ConversationSerializer(existing, context={"request": request}).data, status=status.HTTP_200_OK)

        from engagement.services import is_blocked_either_way
        from identity.models import User
        target = User.objects.filter(pk=participant_id).first()
        if target is not None and is_blocked_either_way(request.user, target):
            return Response({"detail": BLOCKED_MESSAGE_DETAIL}, status=status.HTTP_403_FORBIDDEN)

        conversation = Conversation.objects.create()
        conversation.participants.add(request.user, participant_id)
        return Response(ConversationSerializer(conversation, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"])
    def messages(self, request, pk=None):
        conversation = self.get_object()
        messages = list(conversation.messages.filter(folder="SENT").order_by("sent_at"))
        # Every listing card in the thread is loaded in one pass instead of once per message.
        from marketplace.services import marketplace_summaries_for_ids
        listing_ids = {m.marketplace_listing_id for m in messages if m.marketplace_listing_id}
        summaries = {s["id"]: s for s in marketplace_summaries_for_ids(listing_ids)} if listing_ids else {}
        for listing_id in listing_ids:
            summaries.setdefault(str(listing_id), None)
        context = {"request": request, "listing_summaries": summaries}
        return Response(MessageSerializer(messages, many=True, context=context).data)

    @action(detail=True, methods=["post"])
    def send(self, request, pk=None):
        """Reuses the EXISTING send_message_now() exactly, including
        its client_message_id-based offline-safe retry handling — the
        API layer never duplicates that logic. An optional listing_id ties the message to a marketplace listing
        that one of the participants posted (e.g. "Is this car still available?")."""
        from .services import send_message_now
        from engagement.services import is_blocked_either_way
        conversation = self.get_object()
        for other in conversation.participants.exclude(id=request.user.id):
            if is_blocked_either_way(request.user, other):
                return Response({"detail": BLOCKED_MESSAGE_DETAIL}, status=status.HTTP_403_FORBIDDEN)
        text = request.data.get("text", "")
        client_message_id = request.data.get("client_message_id")
        listing = None
        if request.data.get("listing_id"):
            from marketplace.models import MarketplaceListingBase
            try:
                listing = MarketplaceListingBase.objects.filter(pk=request.data["listing_id"], removed_by_moderation=False).first()
            except (ValueError, DjangoValidationError):
                listing = None
            if listing is None or not conversation.participants.filter(id=listing.lister_user_id).exists():
                return Response({"listing_id": "That listing can't be attached to this conversation."}, status=status.HTTP_400_BAD_REQUEST)
        message = send_message_now(
            conversation=conversation, sender=request.user, text=text, client_message_id=client_message_id, marketplace_listing=listing,
        )
        return Response(MessageSerializer(message, context={"request": request}).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"], url_path=r"messages/(?P<message_id>\d+)/translate")
    def translate_message_action(self, request, pk=None, message_id=None):
        """POST {target?: "en"|"fr"} — the message in the reader's language (their account language when no target
        is given). 404 while an admin has translation off or no provider is connected, so the apps hide the button."""
        from .translation import TranslationError, TranslationRefused, TranslationUnavailable, translate_message
        conversation = self.get_object()
        message = conversation.messages.filter(pk=message_id, folder="SENT").first()
        if message is None:
            return Response(status=status.HTTP_404_NOT_FOUND)
        target = str(request.data.get("target") or getattr(request.user, "preferred_language", "") or "en").lower()
        try:
            return Response(translate_message(message, target, request.user))
        except TranslationUnavailable:
            return Response({"detail": "Translation is not available right now."}, status=status.HTTP_404_NOT_FOUND)
        except TranslationRefused as error:
            return Response({"detail": str(error)}, status=error.status_code)
        except TranslationError as error:
            return Response({"detail": str(error)}, status=status.HTTP_502_BAD_GATEWAY)

    @action(detail=True, methods=["post"])
    def mark_seen(self, request, pk=None):
        """Marks every message in this conversation NOT sent by the
        requester as seen — reuses the existing mark_message_seen()
        per-message, rather than a bulk update that bypasses its logic."""
        from .services import mark_message_seen
        conversation = self.get_object()
        unseen_messages = conversation.messages.filter(folder="SENT").exclude(sender=request.user).filter(
            receipts__recipient=request.user, receipts__seen_at__isnull=True,
        )
        for message in unseen_messages:
            mark_message_seen(message=message, recipient=request.user)
        return Response({"marked_seen": unseen_messages.count()})

    @action(detail=True, methods=["post"], url_path="typing")
    def send_typing_heartbeat_action(self, request, pk=None):
        """Called repeatedly by the client (every few seconds) while
        the user is actively composing a reply."""
        from .services import send_typing_heartbeat
        conversation = self.get_object()
        send_typing_heartbeat(conversation=conversation, user=request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["get"], url_path="typing-status")
    def typing_status(self, request, pk=None):
        """Polled by the other participant(s) — returns who's
        currently typing, correctly excluding anyone who has turned
        show_typing_indicator off."""
        from .services import get_typing_users
        conversation = self.get_object()
        typing_users = get_typing_users(conversation=conversation, viewer=request.user)
        return Response({"typing_usernames": [u.full_name or u.username for u in typing_users]})


class MyPresenceSettingsView(APIView):
    """A real gap this closes: show_online_status has existed since
    the founder's own online-status-privacy addition, but NOTHING ever
    exposed it (or the new show_typing_indicator) over the API — a
    user had no way to actually change either preference. GET returns
    current settings; PATCH updates either or both together, since
    they're the same kind of choice (what presence signals other
    people see about you) and belong in one place."""
    permission_classes = [permissions.IsAuthenticated]

    def _get_or_create_presence(self, user):
        from .models import UserPresence
        presence, _ = UserPresence.objects.get_or_create(user=user)
        return presence

    @extend_schema(responses={200: dict})
    def get(self, request):
        presence = self._get_or_create_presence(request.user)
        return Response({
            "show_online_status": presence.show_online_status,
            "show_typing_indicator": presence.show_typing_indicator,
        })

    @extend_schema(request=dict, responses={200: dict})
    def patch(self, request):
        from rest_framework.fields import BooleanField
        # WHY BooleanField().to_internal_value(), not a naive bool():
        # depending on how the client sends this request (form-encoded
        # vs JSON), a False value can arrive as the STRING "False" —
        # and Python's bool("False") is True, since any non-empty
        # string is truthy. DRF's own boolean parser correctly handles
        # "false"/"False"/"0"/False/0 as actually false, regardless of
        # wire format. Found by this endpoint's own test failing on
        # the very first run.
        bool_field = BooleanField()
        presence = self._get_or_create_presence(request.user)
        update_fields = []
        if "show_online_status" in request.data:
            presence.show_online_status = bool_field.to_internal_value(request.data["show_online_status"])
            update_fields.append("show_online_status")
        if "show_typing_indicator" in request.data:
            presence.show_typing_indicator = bool_field.to_internal_value(request.data["show_typing_indicator"])
            update_fields.append("show_typing_indicator")
        if update_fields:
            presence.save(update_fields=update_fields)
        return Response({
            "show_online_status": presence.show_online_status,
            "show_typing_indicator": presence.show_typing_indicator,
        })


class PresenceThrottle(UserRateThrottle):
    scope = "presence"


class PresenceHeartbeatView(APIView):
    """Called by the signed-in web/mobile client every ~30s. This is the
    only thing that moves a user to ONLINE; last_seen_at (auto_now) is
    what makes 'last seen X ago' real."""
    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [PresenceThrottle]

    @extend_schema(request=None, responses={204: None})
    def post(self, request):
        from .services import record_heartbeat
        record_heartbeat(request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class PresenceOfflineView(APIView):
    """Explicit clean-exit signal (tab closed / logout); a crash still
    falls back to the heartbeat timeout."""
    permission_classes = [permissions.IsAuthenticated]
    throttle_classes = [PresenceThrottle]

    @extend_schema(request=None, responses={204: None})
    def post(self, request):
        from .services import set_explicitly_offline
        set_explicitly_offline(request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MyFavoriteListingsView(APIView):
    """A real gap this closes: the Favorite model existed and was even
    USED internally (feeding get_recommended_feed's interest-tag
    matching), but nothing ever let a user actually save a listing —
    no create function existed at the service layer at all."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(responses={200: dict})
    def get(self, request):
        from .services import list_my_favorite_listing_ids
        from marketplace.services import marketplace_summaries_for_ids
        listing_ids = list_my_favorite_listing_ids(request.user)
        return Response({
            "listing_ids": [str(lid) for lid in listing_ids],
            "marketplace_listings": marketplace_summaries_for_ids(listing_ids),
        })


class ToggleFavoriteListingView(APIView):
    """The real 'one tap save' behavior — a single button whose action
    depends on current state, matching toggle_follow()'s established pattern."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(request=None, responses={200: dict})
    def post(self, request, listing_id):
        from .services import toggle_favorite_listing
        is_now_favorited = toggle_favorite_listing(user=request.user, listing_id=listing_id)
        return Response({"is_favorited": is_now_favorited})


class PostViewSet(viewsets.ModelViewSet):
    """The real, previously-total gap this closes: the entire
    recommendation algorithm (real estate priority, boosted posts, the
    dance-content policy) has been built and tested this session on
    top of a feature nothing could actually create, view, react to, or
    comment on. list is the recommended feed itself
    (get_recommended_feed) — public browsing of a social feed doesn't
    require an account, matching how every other browse surface on
    this platform works; creating a post requires login."""
    serializer_class = PostSerializer

    def get_permissions(self):
        # WHY "comments" is grouped with public browsing: viewing the
        # comments on a public post shouldn't require an account any
        # more than viewing the post itself does — this is the same
        # class of mistake as an earlier fix this session (a custom
        # @action needs its own explicit branch here, since falling
        # through to the authenticated-only default silently applies
        # to it too).
        if self.action in ("list", "retrieve", "comments", "following_feed", "topic_feed", "search_posts", "stories", "download_file") or self.action in VIDEO_ACTIONS:
            return [permissions.AllowAny()]
        return [permissions.IsAuthenticated()]

    def get_throttles(self):
        if self.action in VIDEO_ACTIONS:
            return [VideoThrottle()]
        if self.action == "download_video":
            return [*super().get_throttles(), VideoDownloadThrottle()]
        if self.action == "create":
            return [*super().get_throttles(), PostCreateThrottle()]
        return super().get_throttles()

    def get_serializer_class(self):
        if self.action in VIDEO_ACTIONS or self.action in ("save_post", "share_post"):
            return ReelSerializer
        return super().get_serializer_class()

    # PUT stays closed; PATCH is handled by partial_update, which only changes the text and hashtags.
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    @staticmethod
    def _with_related(posts):
        return posts.select_related("author", "attribution").prefetch_related("tags", "media", "reactions")

    def _visible_posts(self):
        """Published, un-expired posts that the requester hasn't blocked — the one
        definition of 'publicly visible' shared by every feed, search and detail
        route (previously only some of them checked status, none checked expiry)."""
        from django.db.models import Q
        from django.utils import timezone
        posts = Post.objects.filter(status=ContentStatus.PUBLISHED).filter(
            Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now()),
        )
        if self.request.user.is_authenticated:
            from engagement.services import exclude_blocked_users
            posts = exclude_blocked_users(posts, self.request.user)
        return self._with_related(posts)

    def _feed_posts(self):
        """Visible posts for the browsing feeds. Stories and statuses (24-hour posts) live in the stories bar."""
        from .models import PostType
        return self._visible_posts().exclude(post_type__in=[PostType.STORY, PostType.STATUS])

    @staticmethod
    def _real_estate_first(posts):
        """The platform's hard rule: property-linked posts outrank everything else."""
        from django.db.models import Case, IntegerField, Value, When
        return posts.annotate(
            _real_estate=Case(When(linked_listing_id__isnull=False, then=Value(1)), default=Value(0), output_field=IntegerField()),
        ).order_by("-_real_estate", "-created_at")

    def _paginated(self, posts):
        page = self.paginate_queryset(posts)
        self._viewer_state = self._viewer_state_for(page)
        serializer = self.get_serializer(page, many=True)
        return self.get_paginated_response(serializer.data)

    def _viewer_state_for(self, page) -> dict:
        """Which of this page's authors the viewer follows and which of its posts they saved, in two queries
        for the whole page instead of two per card."""
        user = self.request.user
        if not user.is_authenticated:
            return {}
        from .models import Favorite, Follow
        authors = {post.author_id for post in page}
        post_ids = [post.id for post in page]
        return {
            "followed_author_ids": set(Follow.objects.filter(follower=user, followee_id__in=authors).values_list("followee_id", flat=True)),
            "saved_post_ids": set(Favorite.objects.filter(user=user, post_id__in=post_ids).values_list("post_id", flat=True)),
        }

    def get_serializer_context(self):
        return {**super().get_serializer_context(), **getattr(self, "_viewer_state", {})}

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Post.objects.none()
        user = self.request.user
        if self.action in ("destroy", "partial_update"):
            # Only the author can delete or edit; anyone else gets a 404 rather than a hint the post exists.
            return Post.objects.filter(author=user)
        visible = self._visible_posts()
        if not user.is_authenticated:
            return visible
        from django.db.models import Q
        return self._with_related(Post.objects.filter(Q(id__in=visible.values("id")) | Q(author=user)))

    def list(self, request, *args, **kwargs):
        # Anonymous browsing still needs SOME real ranking — the full personalized
        # algorithm needs a real user for its interest-tag matching, so an anonymous
        # request falls back to real-estate-priority + recency (no interest-tag boost).
        author = request.query_params.get("author")
        if author:
            import uuid as uuid_lib
            try:
                author_id = uuid_lib.UUID(author)
            except ValueError:
                return Response({"count": 0, "next": None, "previous": None, "results": []})
            return self._paginated(self._feed_posts().filter(author_id=author_id).order_by("-created_at"))
        if not request.user.is_authenticated:
            return self._paginated(self._real_estate_first(self._feed_posts()))
        from .services import rank_posts_for_user
        return self._paginated(rank_posts_for_user(self._feed_posts().exclude(author=request.user), request.user))

    def create(self, request, *args, **kwargs):
        from .services import create_post, publish_users_post
        from trust_safety.services import ContentBlockedError

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        post = create_post(
            author=request.user, caption=serializer.validated_data.get("caption", ""),
            post_type=serializer.validated_data.get("post_type"),
            tags=serializer.validated_data.get("tags"),
            linked_listing_id=serializer.validated_data.get("linked_listing_id"),
            media_urls=serializer.validated_data.get("media_urls"),
        )
        try:
            publish_users_post(post)
        except ContentBlockedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self.get_serializer(post).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def react(self, request, pk=None):
        from .services import react_to_post
        from .models import EmojiType
        post = self.get_object()
        emoji = request.data.get("emoji")
        if emoji not in EmojiType.values:
            return Response({"detail": f"emoji must be one of {EmojiType.values}."}, status=status.HTTP_400_BAD_REQUEST)
        react_to_post(post=post, author=request.user, emoji=emoji)
        # Re-read so the prefetched reactions reflect the change just made.
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=True, methods=["post"], url_path="remove-reaction")
    def remove_reaction_action(self, request, pk=None):
        from .services import remove_reaction
        post = self.get_object()
        remove_reaction(post=post, author=request.user)
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=True, methods=["get"])
    def comments(self, request, pk=None):
        """Without ?page= every comment as one flat list (the original shape). With ?page= the top-level
        comments, 20 at a time, each carrying its replies."""
        post = self.get_object()
        comments = post.comments.select_related("author").order_by("created_at")
        if request.user.is_authenticated:
            from engagement.services import exclude_blocked_users
            comments = exclude_blocked_users(comments, request.user)
        context = self.get_serializer_context()
        if "page" not in request.query_params:
            return Response(CommentSerializer(comments, many=True, context=context).data)
        top_level = comments.filter(parent__isnull=True)
        page = self.paginate_queryset(top_level)
        replies = {}
        for reply in comments.filter(parent_id__in=[c.id for c in page]):
            replies.setdefault(reply.parent_id, []).append(reply)
        for comment in page:
            comment.page_replies = replies.get(comment.id, [])
        return self.get_paginated_response(CommentSerializer(page, many=True, context=context).data)

    @action(detail=False, methods=["get"], url_path="stories")
    def stories(self, request):
        """Live stories and statuses from the people the viewer follows and from the viewer, one group per
        author, the viewer's own first."""
        from .models import Follow, PostType
        if not request.user.is_authenticated:
            return Response([])
        followed = list(Follow.objects.filter(follower=request.user).values_list("followee_id", flat=True))
        posts = self._visible_posts().filter(
            post_type__in=[PostType.STORY, PostType.STATUS], author_id__in=[*followed, request.user.id],
        ).order_by("created_at")
        from django.db.models import Count
        from .models import StoryView
        posts = list(posts.annotate(_viewers=Count("story_views")))
        seen = set(StoryView.objects.filter(viewer=request.user, post_id__in=[p.id for p in posts]).values_list("post_id", flat=True))
        groups: dict = {}
        context = self.get_serializer_context()
        for post in posts:
            mine = post.author_id == request.user.id
            group = groups.setdefault(post.author_id, {
                "author": str(post.author_id), "author_name": _display_name(post.author),
                "is_mine": mine, "posts": [],
            })
            # Your own stories count as seen; the author also sees how many people watched.
            group["posts"].append({
                **self.get_serializer(post, context=context).data,
                "seen": mine or post.id in seen,
                "viewer_count": post._viewers if mine else None,
            })
        for group in groups.values():
            group["all_seen"] = all(p["seen"] for p in group["posts"])
        # Yours first, then people with something you haven't watched.
        return Response(sorted(groups.values(), key=lambda g: (not g["is_mine"], g["all_seen"])))

    @action(detail=True, methods=["post"], url_path="story-view")
    def story_view(self, request, pk=None):
        """Marks a story as watched by the requester (the author watching their own doesn't count)."""
        from .models import PostType, StoryView
        post = self.get_object()
        if post.post_type not in (PostType.STORY, PostType.STATUS):
            return Response({"detail": "That post is not a story."}, status=status.HTTP_400_BAD_REQUEST)
        if post.author_id != request.user.id:
            StoryView.objects.get_or_create(post=post, viewer=request.user)
        return Response({"seen": True})

    @action(detail=True, methods=["get"], url_path="story-viewers")
    def story_viewers(self, request, pk=None):
        """Who watched a story, newest first. Only the story's author can ask."""
        from .models import StoryView
        post = self.get_object()
        if post.author_id != request.user.id:
            return Response({"detail": "Only the author can see who watched."}, status=status.HTTP_403_FORBIDDEN)
        views = StoryView.objects.filter(post=post).select_related("viewer").order_by("-viewed_at")
        return Response({
            "count": views.count(),
            "viewers": [{"id": str(v.viewer_id), "name": _display_name(v.viewer), "viewed_at": v.viewed_at} for v in views[:200]],
        })

    def partial_update(self, request, *args, **kwargs):
        """The author can change a post's text and hashtags. Everything else about a post stays as published."""
        from .services import EmptyPostError, edit_post
        from trust_safety.services import ContentBlockedError
        post = self.get_object()
        serializer = self.get_serializer(post, data={k: v for k, v in request.data.items() if k in ("caption", "tags")}, partial=True)
        serializer.is_valid(raise_exception=True)
        try:
            edit_post(post=post, editor=request.user, caption=serializer.validated_data.get("caption"), tags=serializer.validated_data.get("tags"))
        except EmptyPostError as e:
            return Response({"caption": [str(e)]}, status=status.HTTP_400_BAD_REQUEST)
        except ContentBlockedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=False, methods=["get"], url_path="mine", permission_classes=[permissions.IsAuthenticated])
    def my_posts(self, request):
        """The author's own posts in every status — the main feed never shows
        your own posts, so without this a new post seemed to vanish."""
        posts = self._with_related(Post.objects.filter(author=request.user)).order_by("-created_at")
        return self._paginated(posts)

    @action(detail=False, methods=["get"], url_path="saved")
    def saved_posts(self, request):
        """The posts the viewer bookmarked, most recently saved first."""
        from .models import Favorite
        saved = Favorite.objects.filter(user=request.user, post__isnull=False).order_by("-saved_at").values_list("post_id", flat=True)
        by_id = {post.id: post for post in self._visible_posts().filter(id__in=saved)}
        return self._paginated([by_id[post_id] for post_id in saved if post_id in by_id])

    @action(detail=False, methods=["get"], url_path="following")
    def following_feed(self, request):
        """The 'Following' feed — posts ONLY from people the requester
        actually follows, in plain reverse-chronological order. No
        interest-tag scoring here: 'show me what people I follow
        posted' is a deliberately simpler, more literal promise than
        the algorithmic FYP feed."""
        if not request.user.is_authenticated:
            return Response({"count": 0, "next": None, "previous": None, "results": []})
        from .models import Follow
        followed_ids = Follow.objects.filter(follower=request.user).values_list("followee_id", flat=True)
        posts = self._feed_posts().filter(author_id__in=followed_ids).order_by("-created_at")
        return self._paginated(posts)

    @action(detail=False, methods=["get"], url_path="topic")
    def topic_feed(self, request):
        """Browse by tag/topic — real estate priority still applies
        within the topic, same ranking rule as everywhere else."""
        tag_name = request.query_params.get("tag", "").strip().lstrip("#")
        if not tag_name:
            return Response({"detail": "A ?tag= query parameter is required."}, status=status.HTTP_400_BAD_REQUEST)
        posts = self._real_estate_first(self._feed_posts().filter(tags__name__iexact=tag_name).distinct())
        return self._paginated(posts)

    @action(detail=False, methods=["get"], url_path="search")
    def search_posts(self, request):
        """A real, working caption/tag search — not a stub."""
        from django.db.models import Q
        query = request.query_params.get("q", "").strip()
        if not query:
            return Response({"detail": "A ?q= query parameter is required."}, status=status.HTTP_400_BAD_REQUEST)
        posts = self._feed_posts().filter(
            Q(caption__icontains=query) | Q(tags__name__icontains=query.lstrip("#")),
        ).distinct().order_by("-created_at")
        return self._paginated(posts)

    def _video_posts(self):
        from .models import PostMedia
        return self._feed_posts().filter(
            id__in=PostMedia.objects.filter(media_type=PostMedia.MediaType.VIDEO).values("post_id"),
        )

    @action(detail=False, methods=["get"])
    def reels(self, request):
        """The TikTok-style video feed: every visible post that has a video, narrowed by
        scope (for_you / following / trending / saved) and optional search, tag, kind, listing
        and author filters. Property-linked videos still rank first in for_you."""
        import uuid as uuid_lib
        from django.db.models import Count, F, Q
        from .models import Favorite, Follow

        params = request.query_params
        scope = params.get("scope", "for_you")
        posts = self._video_posts()

        if scope in ("following", "saved"):
            if not request.user.is_authenticated:
                return Response({"count": 0, "next": None, "previous": None, "results": []})
            if scope == "following":
                followed = Follow.objects.filter(follower=request.user).values_list("followee_id", flat=True)
                posts = posts.filter(author_id__in=followed)
            else:
                posts = posts.filter(id__in=Favorite.objects.filter(user=request.user, post__isnull=False).values("post_id"))

        query = params.get("q", "").strip()
        if query:
            posts = posts.filter(
                Q(caption__icontains=query)
                | Q(id__in=Post.objects.filter(tags__name__icontains=query.lstrip("#")).values("id"))
                | Q(author__first_name__icontains=query)
                | Q(author__last_name__icontains=query)
                | Q(author__username__icontains=query),
            )
        tag = params.get("tag", "").strip().lstrip("#")
        if tag:
            posts = posts.filter(id__in=Post.objects.filter(tags__name__iexact=tag).values("id"))

        kind = params.get("kind", "")
        if kind in ("rent", "sale"):
            from property.models import Listing
            posts = posts.filter(
                linked_listing_id__in=Listing.objects.filter(listing_type=kind.upper()).values("id"),
            )
        elif kind == "property":
            posts = posts.filter(linked_listing_id__isnull=False)
        elif kind == "general":
            posts = posts.filter(linked_listing_id__isnull=True)

        for key, field in (("listing", "linked_listing_id"), ("author", "author_id")):
            value = params.get(key)
            if value:
                try:
                    posts = posts.filter(**{field: uuid_lib.UUID(value)})
                except ValueError:
                    return Response({"count": 0, "next": None, "previous": None, "results": []})

        if scope == "trending" or params.get("sort") == "trending":
            posts = posts.annotate(
                _likes=Count("reactions", distinct=True), _comments=Count("comments", distinct=True),
            ).annotate(_score=F("view_count") + 5 * F("_likes") + 8 * F("_comments")).order_by("-_score", "-created_at")
        elif scope in ("following", "saved"):
            posts = posts.order_by("-created_at")
        else:
            posts = self._real_estate_first(posts)
        return self._paginated(posts)

    @action(detail=True, methods=["get"], url_path="reel")
    def reel_detail(self, request, pk=None):
        """One video as a card — the target of a shared /videos/<id> link."""
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=False, methods=["get"], url_path=r"creator/(?P<user_id>[0-9a-fA-F-]+)", url_name="creator")
    def creator_profile(self, request, user_id=None):
        """A TikTok-style creator header: who they are, follower counts, and totals over their visible videos."""
        import uuid as uuid_lib
        from django.db.models import Sum
        from identity.models import User
        from .models import Follow, Reaction
        from .services import get_follow_counts

        try:
            creator = User.objects.filter(id=uuid_lib.UUID(user_id)).first()
        except ValueError:
            creator = None
        if creator is None:
            return Response({"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND)

        videos = self._video_posts().filter(author=creator)
        viewer = request.user if request.user.is_authenticated else None
        return Response({
            "user_id": str(creator.id),
            "username": creator.username,
            "full_name": creator.full_name or creator.username,
            "profile_image_url": creator.profile_image_url or "",
            **get_follow_counts(creator),
            "video_count": videos.count(),
            "like_count": Reaction.objects.filter(post__in=videos.values("id")).count(),
            "view_count": videos.aggregate(total=Sum("view_count"))["total"] or 0,
            "is_me": bool(viewer and viewer.id == creator.id),
            "is_following": bool(viewer and Follow.objects.filter(follower=viewer, followee=creator).exists()),
        })

    @action(detail=False, methods=["get"], url_path="trending-tags")
    def trending_tags(self, request):
        """Hashtags on currently visible videos, most used first — search suggestions."""
        from django.db.models import Count
        from .models import Tag
        video_ids = self._video_posts().values("id")
        tags = (
            Tag.objects.filter(posts__id__in=video_ids)
            .annotate(uses=Count("posts"))
            .order_by("-uses", "name")[:12]
        )
        return Response([{"name": tag.name, "count": tag.uses} for tag in tags])

    @action(detail=True, methods=["post"], url_path="view")
    def record_view(self, request, pk=None):
        """Counts a view; an author watching their own clip doesn't inflate it, and the same viewer
        (the signed-in user, or the visitor's address) is counted once per clip per hour."""
        from django.core.cache import cache
        from django.db.models import F
        from rest_framework.throttling import BaseThrottle
        post = self.get_object()
        is_author = request.user.is_authenticated and request.user.id == post.author_id
        viewer = f"u{request.user.id}" if request.user.is_authenticated else f"ip{BaseThrottle().get_ident(request)}"
        if not is_author and cache.add(f"reel-view:{post.pk}:{viewer}", 1, VIEW_DEDUPE_SECONDS):
            Post.objects.filter(pk=post.pk).update(view_count=F("view_count") + 1)
            post.refresh_from_db(fields=["view_count"])
        return Response({"view_count": post.view_count})

    @action(detail=True, methods=["post"], url_path="save")
    def save_post(self, request, pk=None):
        """Toggles a private bookmark on a video."""
        from .models import Favorite
        post = self.get_object()
        existing = Favorite.objects.filter(user=request.user, post=post)
        if existing.exists():
            existing.delete()
            return Response({"saved": False})
        Favorite.objects.create(user=request.user, post=post)
        return Response({"saved": True})

    @action(detail=True, methods=["post"], url_path="share")
    def share_post(self, request, pk=None):
        """Records a share (so channels can be compared later) and returns the new count."""
        from .models import Channel, ShareEvent
        post = self.get_object()
        channel = request.data.get("channel", Channel.IN_APP)
        if channel not in Channel.values:
            return Response({"detail": f"channel must be one of {Channel.values}."}, status=status.HTTP_400_BAD_REQUEST)
        ShareEvent.objects.create(shared_by=request.user, post=post, channel=channel)
        return Response({"share_count": ShareEvent.objects.filter(post=post).count()})

    @action(detail=True, methods=["post"], url_path="download")
    def download_video(self, request, pk=None):
        """Prepares the watermarked copy of a video (Oaziland mark plus the creator's name burned into every frame;
        made once, then cached) and returns a short-lived link the browser or phone downloads it from."""
        from .video_download import (
            DownloadUnavailable, NoVideoError, download_filename, make_download_token, prepare_watermarked,
        )
        post = self.get_object()
        try:
            prepare_watermarked(post)
        except NoVideoError:
            return Response({"detail": "This post has no video."}, status=status.HTTP_400_BAD_REQUEST)
        except DownloadUnavailable:
            return Response({"detail": "The video could not be prepared for download. Please try again later."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        token = make_download_token(post.pk, request.user.pk)
        base = settings.BACKEND_BASE_URL.rstrip("/")
        return Response({"url": f"{base}/api/posts/{post.pk}/download-file/?token={token}", "filename": download_filename(post)})

    @action(detail=True, methods=["get"], url_path="download-file")
    def download_file(self, request, pk=None):
        """Serves the watermarked file to whoever holds a valid, unexpired link made by download_video for this video."""
        from django.http import FileResponse
        from .video_download import DownloadUnavailable, NoVideoError, download_filename, prepare_watermarked, read_download_token
        post = self.get_object()
        if not read_download_token(request.query_params.get("token", ""), post.pk):
            return Response({"detail": "This download link is invalid or has expired."}, status=status.HTTP_403_FORBIDDEN)
        try:
            path = prepare_watermarked(post)
        except (NoVideoError, DownloadUnavailable):
            return Response({"detail": "The video could not be prepared for download."}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        return FileResponse(open(path, "rb"), as_attachment=True, filename=download_filename(post), content_type="video/mp4")

    def _own_post_or_403(self, request):
        """The post, or None when the requester isn't its author — analytics and the list of who
        interacted are for the creator only."""
        post = self.get_object()
        return post if post.author_id == request.user.id else None

    @action(detail=True, methods=["get"], url_path="analytics")
    def video_analytics(self, request, pk=None):
        """Performance of one of the requester's own videos: totals, a 14-day likes chart, shares by channel."""
        from django.db.models import Count
        from .models import Favorite, Reaction, ShareEvent
        post = self._own_post_or_403(request)
        if post is None:
            return Response({"detail": "Only the author can see analytics."}, status=status.HTTP_403_FORBIDDEN)
        reactions = Reaction.objects.filter(post=post)
        shares = ShareEvent.objects.filter(post=post)
        likes, comments, share_count = reactions.count(), post.comments.count(), shares.count()
        saves = Favorite.objects.filter(post=post).count()
        interactions = likes + comments + share_count + saves
        return Response({
            "views": post.view_count,
            "likes": likes,
            "comments": comments,
            "shares": share_count,
            "saves": saves,
            "engagement_rate": round(interactions / post.view_count * 100, 1) if post.view_count else 0.0,
            "reaction_counts": {row["emoji"]: row["n"] for row in reactions.values("emoji").annotate(n=Count("id")).order_by()},
            "shares_by_channel": {row["channel"]: row["n"] for row in shares.values("channel").annotate(n=Count("id")).order_by()},
            "likes_by_day": _daily_counts(reactions, "created_at", _viewer_tz(request)),
        })

    @action(detail=True, methods=["get"], url_path="likers")
    def likers(self, request, pk=None):
        """Who liked one of the requester's own videos, newest first, with whether the requester follows them."""
        from .models import Follow, Reaction
        post = self._own_post_or_403(request)
        if post is None:
            return Response({"detail": "Only the author can see who liked this."}, status=status.HTTP_403_FORBIDDEN)
        page = self.paginate_queryset(Reaction.objects.filter(post=post).select_related("author").order_by("-created_at"))
        followed = set(Follow.objects.filter(follower=request.user, followee_id__in=[r.author_id for r in page]).values_list("followee_id", flat=True))
        return self.get_paginated_response([
            {**_person(r.author), "emoji": r.emoji, "at": r.created_at, "is_following": r.author_id in followed}
            for r in page
        ])

    @action(detail=False, methods=["get"], url_path="insights")
    def creator_insights(self, request):
        """The creator's studio numbers across all their visible videos: totals, 14-day likes and new-follower
        charts, and their five most-watched videos."""
        from django.db.models import Count, Sum
        from django.utils import timezone
        from .models import Comment, Favorite, Follow, Reaction, ShareEvent
        videos = self._video_posts().filter(author=request.user)
        ids = videos.values("id")
        followers = Follow.objects.filter(followee=request.user)
        reactions = Reaction.objects.filter(post__in=ids)
        tz = _viewer_tz(request)
        top = videos.annotate(_likes=Count("reactions", distinct=True), _comments=Count("comments", distinct=True)).order_by("-view_count", "-created_at")[:5]
        return Response({
            "video_count": videos.count(),
            "views": videos.aggregate(total=Sum("view_count"))["total"] or 0,
            "likes": reactions.count(),
            "comments": Comment.objects.filter(post__in=ids).count(),
            "shares": ShareEvent.objects.filter(post__in=ids).count(),
            "saves": Favorite.objects.filter(post__in=ids).count(),
            "follower_count": followers.count(),
            "following_count": Follow.objects.filter(follower=request.user).count(),
            "new_followers_30d": followers.filter(followed_at__gte=timezone.now() - datetime.timedelta(days=30)).count(),
            "followers_by_day": _daily_counts(followers, "followed_at", tz),
            "likes_by_day": _daily_counts(reactions, "created_at", tz),
            "top_videos": [
                {
                    "id": str(p.id), "caption": p.caption, "view_count": p.view_count, "like_count": p._likes, "comment_count": p._comments,
                    "video_url": next((m.file_url for m in p.media.all() if m.media_type == "VIDEO"), None),
                }
                for p in top
            ],
        })

    @action(detail=False, methods=["get"], url_path="audience")
    def audience(self, request):
        """The requester's followers (?type=followers, default) or the people they follow (?type=following),
        newest first, each with whether you follow them and whether they follow you back."""
        from .models import Follow
        following = request.query_params.get("type") == "following"
        if following:
            follows = Follow.objects.filter(follower=request.user).select_related("followee")
        else:
            follows = Follow.objects.filter(followee=request.user).select_related("follower")
        page = self.paginate_queryset(follows.order_by("-followed_at"))
        people = {f.pk: (f.followee if following else f.follower) for f in page}
        ids = [u.id for u in people.values()]
        i_follow = set(Follow.objects.filter(follower=request.user, followee_id__in=ids).values_list("followee_id", flat=True))
        follow_me = set(Follow.objects.filter(followee=request.user, follower_id__in=ids).values_list("follower_id", flat=True))
        return self.get_paginated_response([
            {**_person(people[f.pk]), "at": f.followed_at, "is_following": people[f.pk].id in i_follow, "follows_me": people[f.pk].id in follow_me}
            for f in page
        ])


def _person(user) -> dict:
    return {
        "id": str(user.id), "name": _display_name(user), "username": user.username,
        "avatar": getattr(user, "profile_image_url", None) or None,
    }


ANALYTICS_DAYS = 14


def _viewer_tz(request) -> datetime.tzinfo:
    """The viewer's own timezone from ?tz=<IANA name> (e.g. Africa/Douala), so 'today' on a chart means their
    today; an unknown or missing name falls back to the server's timezone."""
    from zoneinfo import ZoneInfo
    from django.utils import timezone
    name = request.query_params.get("tz", "").strip()
    try:
        return ZoneInfo(name) if name else timezone.get_current_timezone()
    except (KeyError, ValueError, OSError):
        return timezone.get_current_timezone()


def _daily_counts(queryset, field: str, tz: datetime.tzinfo, days: int = ANALYTICS_DAYS) -> list[dict]:
    """One row per day in `tz` for the last `days` days, oldest first, with empty days as 0 so a chart never skips one."""
    from django.db.models import Count
    from django.db.models.functions import TruncDate
    from django.utils import timezone
    start = timezone.now().astimezone(tz).date() - datetime.timedelta(days=days - 1)
    since = datetime.datetime.combine(start, datetime.time.min, tzinfo=tz)
    rows = (
        queryset.filter(**{f"{field}__gte": since})
        .annotate(day=TruncDate(field, tzinfo=tz)).values("day").annotate(n=Count("id")).order_by()
    )
    by_day = {row["day"]: row["n"] for row in rows}
    return [
        {"date": (start + datetime.timedelta(days=i)).isoformat(), "count": by_day.get(start + datetime.timedelta(days=i), 0)}
        for i in range(days)
    ]


class CommentViewSet(viewsets.ModelViewSet):
    """Create/delete only — reading comments happens through Post's
    own /comments/ action above, scoped to a specific post rather than
    a global, unscoped comment list."""
    serializer_class = CommentSerializer
    permission_classes = [permissions.IsAuthenticated]
    # PATCH is handled by partial_update below and changes only the text, so a comment can't be re-pointed.
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Comment.objects.none()
        return Comment.objects.filter(author=self.request.user).select_related("author")

    def get_throttles(self):
        if self.action == "create":
            return [*super().get_throttles(), CommentCreateThrottle()]
        return super().get_throttles()

    def perform_create(self, serializer):
        from django.db.models import Q
        from django.utils import timezone
        from rest_framework.exceptions import ValidationError
        from engagement.services import exclude_blocked_users
        from trust_safety.services import ContentBlockedError
        from .services import add_comment
        post = serializer.validated_data["post"]
        parent = serializer.validated_data.get("parent")
        if parent is not None and parent.post_id != post.id:
            raise ValidationError({"parent": "That comment belongs to a different post."})
        # Comments are only accepted on posts the commenter could actually see in a feed.
        visible = exclude_blocked_users(
            Post.objects.filter(id=post.id, status=ContentStatus.PUBLISHED).filter(
                Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now()),
            ),
            self.request.user,
        ).exists()
        if not visible and post.author_id != self.request.user.id:
            raise ValidationError({"post": "This post isn't available for comments."})
        try:
            comment = add_comment(post=post, author=self.request.user, text=serializer.validated_data["text"], parent=parent)
        except ContentBlockedError as e:
            raise ValidationError({"text": str(e)})
        serializer.instance = comment

    def partial_update(self, request, *args, **kwargs):
        from .services import edit_comment
        from trust_safety.services import ContentBlockedError
        comment = self.get_object()
        serializer = self.get_serializer(comment, data={"text": request.data.get("text", "")}, partial=True)
        serializer.is_valid(raise_exception=True)
        try:
            edit_comment(comment=comment, editor=request.user, text=serializer.validated_data["text"])
        except ContentBlockedError as e:
            return Response({"text": [str(e)]}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self.get_serializer(comment).data)

    def destroy(self, request, *args, **kwargs):
        from .services import delete_comment
        comment = self.get_object()
        try:
            delete_comment(comment=comment, requester=request.user)
        except PermissionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        return Response(status=status.HTTP_204_NO_CONTENT)


class RateUserView(APIView):
    """The real gap this closes: Rating had a real model, already
    consumed by agent/agency dashboard aggregation for
    average_rating/rating_count, but zero way for a real user to
    actually rate an agent, agency, landlord, or owner. Requires
    login: an anonymous rating is a real integrity problem for a
    number meant to reflect real people's real opinions."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(responses={200: dict, 404: dict})
    def get(self, request):
        """Whether the signed-in user may rate ?subject_user=<id> and/or ?subject_property_id=<id> right now."""
        from .services import why_cannot_rate
        subject_user_id = request.query_params.get("subject_user")
        subject_property_id = request.query_params.get("subject_property_id")
        if not subject_user_id and not subject_property_id:
            return Response({"detail": "Either subject_user or subject_property_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        subject_user = None
        if subject_user_id:
            from identity.models import User
            subject_user = User.objects.filter(id=subject_user_id).first()
            if subject_user is None:
                return Response({"detail": "That user was not found."}, status=status.HTTP_404_NOT_FOUND)
        reason = why_cannot_rate(author=request.user, subject_user=subject_user, subject_property_id=subject_property_id)
        return Response({"can_rate": reason is None, "reason": reason or ""})

    @extend_schema(request=RatingSerializer, responses={201: RatingSerializer, 400: dict})
    def post(self, request):
        subject_user_id = request.data.get("subject_user")
        subject_property_id = request.data.get("subject_property_id")
        score = request.data.get("score")
        if not subject_user_id and not subject_property_id:
            return Response({"detail": "Either subject_user or subject_property_id is required."}, status=status.HTTP_400_BAD_REQUEST)
        if score is None:
            return Response({"detail": "score is required."}, status=status.HTTP_400_BAD_REQUEST)

        subject_user = None
        if subject_user_id:
            from identity.models import User
            subject_user = User.objects.filter(id=subject_user_id).first()
            if subject_user is None:
                return Response({"detail": "That user was not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            rating = create_or_update_rating(author=request.user, score=score, subject_user=subject_user, subject_property_id=subject_property_id)
        except CannotRateSelfError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except RatingNotEarnedError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        return Response(RatingSerializer(rating).data, status=status.HTTP_201_CREATED)


class MyRatingsView(APIView):
    """The real gap this closes: average_rating/rating_count were
    aggregated and shown on public agent/agency profiles, but a plain
    user had no page of their own listing every rating they'd received
    or given — the numbers existed, the underlying list never did."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(responses={200: dict})
    def get(self, request):
        from django.db.models import Avg, Count
        received = Rating.objects.filter(subject_user=request.user).select_related("author").order_by("-created_at")
        given = Rating.objects.filter(author=request.user).order_by("-created_at")
        aggregate = received.aggregate(average=Avg("score"), count=Count("id"))
        return Response({
            "average_rating": aggregate["average"],
            "rating_count": aggregate["count"],
            "ratings_received": RatingSerializer(received, many=True).data,
            "ratings_given": RatingSerializer(given, many=True).data,
        })


class ReviewViewSet(viewsets.ModelViewSet):
    """The real gap this closes: Review had a real model — TestimonialsView
    already reads FROM it — but zero way for a real user to actually
    leave one. create/list/retrieve only; a review is left once for a
    real completed transaction, not something to freely rewrite via a
    generic update endpoint (edit() exists as its own real, permission-
    checked method on the model itself for the one legitimate case)."""
    serializer_class = ReviewSerializer
    permission_classes = [permissions.IsAuthenticated]
    http_method_names = ["get", "post", "head", "options"]

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return Review.objects.none()
        return Review.objects.all().order_by("-created_at")

    def create(self, request, *args, **kwargs):
        from transactions.models import Booking
        booking_id = request.data.get("booking")
        booking = Booking.objects.filter(id=booking_id).first()
        if booking is None:
            return Response({"detail": "That booking was not found."}, status=status.HTTP_404_NOT_FOUND)

        try:
            review = create_review(author=request.user, booking=booking, score=request.data.get("score"), text=request.data.get("text", ""))
        except PermissionError as e:
            return Response({"detail": str(e)}, status=status.HTTP_403_FORBIDDEN)
        except (ReviewRequiresCompletedBookingError, AlreadyReviewedError) as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        from engagement.services import evaluate_badges_for_user
        evaluate_badges_for_user(request.user)
        return Response(ReviewSerializer(review).data, status=status.HTTP_201_CREATED)


class FollowView(APIView):
    """The real gap this closes: follow_user/unfollow_user/toggle_follow/
    is_mutual_follow were fully built and unit-tested (UC13 in docs/01's
    use-case diagram), but nothing ever exposed any of it over HTTP — no
    real 'Follow' button was possible anywhere in the app."""
    permission_classes = [permissions.IsAuthenticated]

    def _status_payload(self, request, target_user):
        return {
            "is_following": is_following(follower=request.user, followee=target_user),
            "is_mutual": is_mutual_follow(user_a=request.user, user_b=target_user),
            **get_follow_counts(target_user),
        }

    @extend_schema(responses={200: dict, 404: dict})
    def get(self, request, user_id):
        from identity.models import User
        target_user = User.objects.filter(id=user_id).first()
        if target_user is None:
            return Response({"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(self._status_payload(request, target_user))

    @extend_schema(request=None, responses={200: dict, 400: dict, 404: dict})
    def post(self, request, user_id):
        from identity.models import User
        target_user = User.objects.filter(id=user_id).first()
        if target_user is None:
            return Response({"detail": "User not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            toggle_follow(follower=request.user, followee=target_user)
        except ValueError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(self._status_payload(request, target_user))


class MyReferralsView(APIView):
    """Returns the list of referrals made by the authenticated user along with
    summary metrics (total referred, qualified, rewarded, and total rewards earned)."""
    permission_classes = [permissions.IsAuthenticated]

    @extend_schema(responses={200: dict})
    def get(self, request):
        from .models import Referral, ReferralStatus
        from .serializers import ReferralItemSerializer
        from django.db.models import Sum

        referrals = Referral.objects.filter(referrer=request.user).select_related("referred_user").order_by("-created_at")
        total_count = referrals.count()
        qualified_count = referrals.filter(status__in=[ReferralStatus.QUALIFIED, ReferralStatus.REWARDED]).count()
        rewarded_count = referrals.filter(status=ReferralStatus.REWARDED).count()
        total_reward = referrals.aggregate(total=Sum("reward_earned_xaf"))["total"] or 0

        return Response({
            "total_count": total_count,
            "qualified_count": qualified_count,
            "rewarded_count": rewarded_count,
            "total_reward_xaf": total_reward,
            "results": ReferralItemSerializer(referrals, many=True).data,
        })
