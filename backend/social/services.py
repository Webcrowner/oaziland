"""
social.services — business rules that don't belong on the models
themselves: the go-live follower threshold, one-vote-per-poll
enforcement, friend/connection suggestions, and the recommendation feed.
"""
from django.db.models import Count, Q


MIN_FOLLOWERS_TO_GO_LIVE = 100  # adjustable threshold — not hardcoded deep in view/API code


class NotEnoughFollowersError(Exception):
    pass


class AlreadyVotedError(Exception):
    pass


def can_go_live(user) -> bool:
    from .models import Follow
    return Follow.objects.filter(followee=user).count() >= MIN_FOLLOWERS_TO_GO_LIVE


def start_live_session(*, broadcaster, title=""):
    """Creates and starts a LiveSession — but only if the broadcaster has
    reached the minimum follower threshold. This is the actual
    ENFORCEMENT of the 'go live after enough followers' rule; without
    this check, LiveSession.go_live() alone would let anyone start
    broadcasting regardless of follower count."""
    if not can_go_live(broadcaster):
        from .models import Follow
        current = Follow.objects.filter(followee=broadcaster).count()
        raise NotEnoughFollowersError(
            f"You need at least {MIN_FOLLOWERS_TO_GO_LIVE} followers to go live "
            f"(you currently have {current})."
        )
    from .models import LiveSession
    session = LiveSession.objects.create(broadcaster=broadcaster, title=title)
    session.go_live()
    return session


def cast_poll_vote(*, poll, option, voter):
    """Enforces one vote per person per poll — checked here in
    application code since a poll's options live in a separate table
    from the poll itself, so a plain database uniqueness constraint can't
    express 'one vote per (poll, voter)' directly."""
    from .models import PollVote
    if poll.is_closed:
        raise ValueError("This poll is closed.")
    already_voted = PollVote.objects.filter(option__poll=poll, voter=voter).exists()
    if already_voted:
        raise AlreadyVotedError("You have already voted in this poll.")
    return PollVote.objects.create(option=option, voter=voter)


def suggest_connections(user, limit=10):
    """'Always recommend friends, connections and followers' — suggests
    people the user isn't already connected to, ranked by how many
    mutual connections/follows they share (the standard 'people you may
    know' logic: a stranger with 5 mutual friends is a better suggestion
    than a stranger with 0)."""
    from .models import Follow, Connection
    from identity.models import User

    already_connected_ids = set(
        Connection.objects.filter(Q(requester=user) | Q(recipient=user))
        .values_list("requester_id", "recipient_id")
    )
    excluded_ids = {user.id}
    for pair in already_connected_ids:
        excluded_ids.update(pair)

    my_follows = set(Follow.objects.filter(follower=user).values_list("followee_id", flat=True))

    candidates = User.objects.exclude(id__in=excluded_ids)
    scored = []
    for candidate in candidates:
        their_follows = set(Follow.objects.filter(follower=candidate).values_list("followee_id", flat=True))
        mutual_count = len(my_follows & their_follows)
        scored.append((candidate, mutual_count))

    scored.sort(key=lambda pair: pair[1], reverse=True)
    return [user for user, score in scored[:limit]]


# ---------------------------------------------------------------------------
# Post creation, reactions, and comments — a real gap this closes: the
# entire recommendation algorithm (real estate priority, boosted
# posts, the dance-content policy) has been built and tested this
# session on top of a feature nothing could actually create, react to,
# or comment on. get_recommended_feed() below has had nothing to
# recommend that a real user ever put there.
# ---------------------------------------------------------------------------
_VIDEO_EXTENSIONS = {".mp4", ".mov", ".m4v", ".webm"}
_AUDIO_EXTENSIONS = {".mp3", ".m4a", ".wav", ".ogg", ".aac"}


def _infer_media_type(url: str) -> str:
    """The API only receives URLs, so the media type is read from the file
    extension — storing every upload as a PHOTO made videos unplayable."""
    from urllib.parse import urlparse
    from .models import PostMedia
    path = urlparse(url).path.lower()
    extension = path[path.rfind("."):] if "." in path else ""
    if extension in _VIDEO_EXTENSIONS:
        return PostMedia.MediaType.VIDEO
    if extension in _AUDIO_EXTENSIONS:
        return PostMedia.MediaType.AUDIO
    return PostMedia.MediaType.PHOTO


def has_video_url(urls) -> bool:
    from .models import PostMedia
    return any(_infer_media_type(url) == PostMedia.MediaType.VIDEO for url in urls)


def create_post(*, author, caption: str = "", post_type=None, tags=None, linked_listing_id=None, poster_role=None, media_urls=None):
    """Creates a real Post AND its mandatory PosterAttribution in one
    step — Post.attribution is a required, one-per-post OneToOne per
    the model's own docstring ('a viewer should never have to guess
    whether they're talking to the landlord directly or an agent
    working on commission'), so a post is never left without one.

    WHY this does NOT publish the post itself: publish_post_with_
    moderation() (trust_safety) is the real, enforced gate — this
    function only creates the draft; the caller (the API view) decides
    when to actually publish, exactly mirroring how Listing creation
    and approval are two separate steps."""
    from .models import Post, PostType, PostMedia, PosterAttribution, PosterRole

    post = Post.objects.create(
        author=author, caption=caption, post_type=post_type or PostType.STANDARD,
        linked_listing_id=linked_listing_id,
    )
    if tags:
        from .models import Tag
        for tag_name in tags:
            clean_name = tag_name.strip().lstrip("#").strip()
            if not clean_name:
                continue
            tag, _ = Tag.objects.get_or_create(name=clean_name)
            post.tags.add(tag)
    for order, url in enumerate(media_urls or []):
        PostMedia.objects.create(post=post, media_type=_infer_media_type(url), file_url=url, order=order)

    PosterAttribution.objects.create(post=post, poster_role=poster_role or poster_role_for(author))
    return post


def poster_role_for(user):
    """Who a viewer is dealing with: an agency, an agent (independent, or working for an agency), else the owner."""
    from .models import PosterRole
    if hasattr(user, "agency_profile"):
        return PosterRole.AGENCY_AGENT
    agent = getattr(user, "agent_profile", None)
    if agent is not None:
        return PosterRole.AGENCY_AGENT if agent.agency_id else PosterRole.INDEPENDENT_AGENT
    return PosterRole.LANDLORD


def publish_users_post(post):
    """The real, enforced pathway a real API view should call —
    reuses trust_safety.publish_post_with_moderation() exactly, never
    a bare post.publish()."""
    from trust_safety.services import publish_post_with_moderation
    return publish_post_with_moderation(post)


def react_to_post(*, post, author, emoji):
    """One reaction per person per post (unique_together on the
    model) — changing your reaction UPDATES the existing row rather
    than erroring on a duplicate, since 'I liked it, now I love it' is
    a normal thing a real person does."""
    from .models import Reaction
    reaction, created = Reaction.objects.update_or_create(post=post, author=author, defaults={"emoji": emoji})
    if created:
        _notify_post_author(
            post, actor=author, notification_type="POST_REACTION", title="New reaction on your post",
            message=f"{author.full_name or author.username} reacted {emoji} to your post.",
            dedupe=f"post-react:{post.pk}:{author.pk}",
        )
    return reaction


def _notify_user(recipient, *, actor, notification_type, title, message, related_reference):
    if recipient.id == actor.id:
        return
    try:
        from notifications.services import notify
        notify(recipient=recipient, notification_type=notification_type, title=title, message=message, related_reference=related_reference)
    except Exception:
        import logging
        logging.getLogger(__name__).exception("Could not send a %s notification", notification_type)


def _notify_post_author(post, *, actor, notification_type, title, message, dedupe=None):
    """Tells a post's author about activity on it. Never for their own activity, once per hour for the same
    reaction (so toggling it can't spam), and a failing notification never undoes the comment or reaction."""
    if post.author_id == actor.id:
        return
    try:
        if dedupe:
            from django.core.cache import cache
            if not cache.add(dedupe, 1, 60 * 60):
                return
        from notifications.services import notify
        notify(recipient=post.author, notification_type=notification_type, title=title, message=message, related_reference=str(post.pk))
    except Exception:
        import logging
        logging.getLogger(__name__).exception("Could not notify the author of post %s", post.pk)


def remove_reaction(*, post, author):
    from .models import Reaction
    Reaction.objects.filter(post=post, author=author).delete()


class EmptyPostError(Exception):
    pass


def edit_post(*, post, editor, caption=None, tags=None):
    """Lets an author fix their own post's text and hashtags. The new text goes through the same moderation
    check as a new post (ContentBlockedError on a clear violation); photos, videos and the property link
    can't change, since those were what the post was moderated and ranked on."""
    from .models import Tag
    from django.utils import timezone
    from trust_safety.services import ContentBlockedError, ModerationAction, _worst_action, score_text
    if post.author_id != editor.id:
        raise PermissionError("Only the author can edit a post.")
    new_caption = post.caption if caption is None else caption
    new_tags = None
    if tags is not None:
        new_tags = []
        for name in tags:
            clean = name.strip().lstrip("#").strip()
            if clean and clean.lower() not in {t.lower() for t in new_tags}:
                new_tags.append(clean)
    if not new_caption.strip() and not post.media.exists():
        raise EmptyPostError("A post needs a caption or at least one photo or video.")
    text = (new_caption or "").strip()
    results = score_text(text, target_post=post) if text else []
    tag_text = " ".join(new_tags if new_tags is not None else [t.name for t in post.tags.all()])
    results += score_text(tag_text, target_post=post) if tag_text else []
    if _worst_action(results) == ModerationAction.AUTO_REMOVE:
        raise ContentBlockedError("This edit was automatically blocked by content moderation.")
    post.caption = new_caption
    post.edited_at = timezone.now()
    post.save(update_fields=["caption", "edited_at"])
    if new_tags is not None:
        post.tags.set([Tag.objects.get_or_create(name=name)[0] for name in new_tags])
    return post


def add_comment(*, post, author, text, parent=None):
    """Saves a comment after the same automatic check posts get: clear violations are refused
    (ContentBlockedError); anything else the check flags stays up but is queued for a person
    as a report from the platform account, so an admin can remove it and strike the author."""
    from .models import Comment
    from trust_safety.services import moderate_comment
    if parent is not None and parent.parent_id:
        parent = parent.parent
    comment = Comment.objects.create(post=post, author=author, text=text, parent=parent)
    moderate_comment(comment)
    name = author.full_name or author.username
    _notify_post_author(
        post, actor=author, notification_type="POST_COMMENT", title="New comment on your post",
        message=f"{name}: {text[:140]}",
    )
    if parent is not None and parent.author_id not in (author.id, post.author_id):
        _notify_user(
            parent.author, actor=author, notification_type="POST_REPLY", title="New reply to your comment",
            message=f"{name}: {text[:140]}", related_reference=str(post.pk),
        )
    return comment


def edit_comment(*, comment, editor, text):
    """Edits the editor's own comment after the same automatic check a new comment gets."""
    from trust_safety.services import ContentBlockedError, ModerationAction, _worst_action, score_text
    if comment.author_id != editor.id:
        raise PermissionError("Only the comment's author can edit it.")
    if _worst_action(score_text(text, target_comment=comment)) == ModerationAction.AUTO_REMOVE:
        raise ContentBlockedError("This comment was blocked by content moderation and cannot be posted.")
    comment.edit(text, editor)
    return comment


def delete_comment(*, comment, requester):
    """Only the comment's own author can delete it — enforced here so
    the rule lives in exactly one place, not re-checked differently by
    every caller."""
    if comment.author_id != requester.id:
        raise PermissionError("Only the comment's own author can delete it.")
    comment.delete()


def get_post_reaction_counts(post) -> dict:
    """Real counts per emoji type, not just a single 'likes' number —
    the platform supports 5 distinct reactions (LIKE/LOVE/LAUGH/WOW/
    SAD) and a feed UI needs to show which ones a post actually got."""
    from django.db.models import Count
    from .models import Reaction
    counts = Reaction.objects.filter(post=post).values("emoji").annotate(count=Count("id"))
    return {row["emoji"]: row["count"] for row in counts}


def get_recommended_feed(user, limit=20):
    """The 'algorithm should always recommend similar or related posts,
    with real estate as top priority' requirement. Ranking, in order:
      1. Real estate posts (linked_listing_id is set) always outrank
         generic posts — this is a hard priority, not just a scoring
         boost, per the founder's explicit instruction.
      2. Within each group, posts sharing a tag with something the user
         has already liked/favorited rank higher ('similar/related').
      3. Most recent first, as the final tiebreaker.

    WHY dance-tagged content is explicitly excluded from ever
    receiving a boost, and ranked below all other content: per the
    founder's explicit content policy, the platform does not encourage
    dancing/dance-entertainment content — it stays allowed to exist
    (never auto-flagged or rejected), but the algorithm must never
    push it, regardless of how well it would otherwise match a user's
    interests. This is a real, enforced tier, not a written guideline
    with nothing behind it.

    WHY boosted posts get their own tier, below real estate but above
    everything else: AdPlacement.FEED_BOOSTED_POST existed as a
    purchasable option, and purchase_campaign_boost() actually charges
    real money for it — but the BoostedContent row it created was
    never checked by this function at all, meaning a paid boost bought
    genuinely nothing. A real estate post still wins even if it isn't
    boosted — boosting doesn't let paid content override the
    platform's core content-priority rule, it only lifts a post above
    the OTHER generic, unboosted content it's actually competing with.
    """
    from .models import Post, ContentStatus
    from django.db.models import Q
    from django.utils import timezone

    now = timezone.now()
    candidates = (
        Post.objects.filter(status=ContentStatus.PUBLISHED)
        .filter(Q(expires_at__isnull=True) | Q(expires_at__gt=now))
        .exclude(author=user)
    )
    return list(rank_posts_for_user(candidates, user)[:limit])


def rank_posts_for_user(posts, user):
    """Orders posts by the tiers described on get_recommended_feed, entirely in the database so the
    feed can be paged without end instead of being cut off after a fixed number of posts."""
    from django.db.models import Case, Exists, IntegerField, OuterRef, Q, Value, When
    from django.utils import timezone
    from .models import Post, Reaction, Favorite
    from monetization.models import BoostedContent, AdStatus, CreatorPremiumSubscription

    now = timezone.now()
    liked_post_ids = Reaction.objects.filter(author=user).values("post_id")
    favorited_post_ids = Favorite.objects.filter(user=user, post__isnull=False).values("post_id")
    interest_tag_ids = set(
        Post.objects.filter(Q(id__in=liked_post_ids) | Q(id__in=favorited_post_ids)).values_list("tags__id", flat=True)
    )
    interest_tag_ids.discard(None)

    post_tags = Post.tags.through.objects.filter(post_id=OuterRef("pk"))
    # Case-insensitive: "Dance", "DANCING" and "dance" are all the same tag to the policy.
    discouraged = Exists(post_tags.filter(Q(tag__name__iexact="dance") | Q(tag__name__iexact="dancing")))
    shares_interest = Exists(post_tags.filter(tag_id__in=interest_tag_ids)) if interest_tag_ids else Value(False)
    boosted = Exists(BoostedContent.objects.filter(
        post_id=OuterRef("pk"), campaign__status=AdStatus.ACTIVE,
        campaign__starts_at__lte=now, campaign__ends_at__gte=now,
    ))
    premium_author = Exists(CreatorPremiumSubscription.objects.filter(
        subscriber_id=OuterRef("author_id"), cancelled_at__isnull=True, renews_at__gte=now,
    ))
    tier = Case(
        When(linked_listing_id__isnull=False, then=Value(10000)),
        When(boosted, then=Value(5000)),
        When(premium_author, then=Value(2500)),
        default=Value(0), output_field=IntegerField(),
    )
    # Dance content sits below every other tier (-1), never boosted, whatever else it matches.
    score = Case(
        When(discouraged, then=Value(-1)),
        default=tier + Case(When(shares_interest, then=Value(1)), default=Value(0), output_field=IntegerField()),
        output_field=IntegerField(),
    )
    return posts.annotate(_feed_score=score).order_by("-_feed_score", "-created_at")


# ---------------------------------------------------------------------------
# Message lifecycle — drafts, scheduled send-later, and the trash
# retention window (Part C of the additional module).
# ---------------------------------------------------------------------------
def save_draft(*, conversation, sender, text):
    from .models import Message, MessageFolder
    return Message.objects.create(conversation=conversation, sender=sender, text=text, folder=MessageFolder.DRAFT)


def schedule_message(*, conversation, sender, text, send_at):
    from .models import Message, MessageFolder
    return Message.objects.create(
        conversation=conversation, sender=sender, text=text,
        folder=MessageFolder.SCHEDULED, scheduled_send_at=send_at,
    )


def send_message_now(*, conversation, sender, text, client_message_id=None, marketplace_listing=None):
    """The primary way an ordinary, immediately-sent message gets
    created — sent_at and folder=SENT are always set together, in one
    place, rather than left to whichever caller remembers to set both.

    WHY this checks client_message_id FIRST: this is what makes offline
    sending safe. If a mobile client's first send attempt actually
    reached the server but the success response was lost (a classic
    offline/flaky-connection failure), retrying with the SAME
    client_message_id returns the original message instead of creating
    a duplicate. Also notifies any offline recipient, so a message sent
    to someone who's offline isn't just silently waiting for them to
    happen to open the app."""
    from django.utils import timezone
    from .models import Message, MessageFolder, PresenceStatus

    if client_message_id:
        existing = Message.objects.filter(client_message_id=client_message_id).first()
        if existing:
            return existing

    message = Message.objects.create(
        conversation=conversation, sender=sender, text=text,
        client_message_id=client_message_id, folder=MessageFolder.SENT, sent_at=timezone.now(),
        marketplace_listing=marketplace_listing,
    )
    create_receipts_for_message(message)

    from notifications.services import notify
    preview = f"About \"{marketplace_listing.title}\": {text}" if marketplace_listing is not None else text
    for recipient in conversation.participants.exclude(id=sender.id):
        if is_user_online(recipient):
            # An online recipient's device is presumed to receive it
            # immediately — the tick moves straight to DELIVERED.
            mark_message_delivered(message=message, recipient=recipient)
        else:
            notify(
                recipient=recipient, notification_type="NEW_MESSAGE_WHILE_OFFLINE",
                title=f"New message from {sender.full_name or sender.username}",
                message=preview[:100], related_reference=str(message.id),
            )

    return message


# ---------------------------------------------------------------------------
# Presence — online/offline/last-seen (the founder's explicit
# 'I have to know when you are offline or not' requirement).
# ---------------------------------------------------------------------------
def record_heartbeat(user):
    """Called periodically by a connected client (e.g. every 60
    seconds) — the ONLY way status moves to/stays ONLINE. last_seen_at
    updates via auto_now every time this is called."""
    from .models import UserPresence, PresenceStatus
    presence, _ = UserPresence.objects.get_or_create(user=user)
    presence.status = PresenceStatus.ONLINE
    presence.save(update_fields=["status", "last_seen_at"])
    return presence


def set_explicitly_offline(user):
    """Called when a user deliberately logs out or closes the app
    cleanly — distinct from just going silent (a crash/lost connection
    still falls back to the last_seen_at timeout in is_user_online)."""
    from .models import UserPresence, PresenceStatus
    presence, _ = UserPresence.objects.get_or_create(user=user)
    presence.status = PresenceStatus.OFFLINE
    presence.save(update_fields=["status", "last_seen_at"])
    return presence


def is_user_online(user) -> bool:
    from .models import UserPresence
    presence = UserPresence.objects.filter(user=user).first()
    if presence is None:
        return False  # never seen — treated as offline, not an error
    return presence.is_currently_online()


def get_presence_display(user, viewer=None) -> str:
    """Returns a human-readable presence string — 'Online' or 'Last
    seen 12 minutes ago' — the actual thing a chat UI would show next to
    someone's name.

    WHY `viewer` matters: if `user` has hidden their online status
    (UserPresence.show_online_status=False), everyone EXCEPT the user
    themselves sees a generic 'Offline' — checking your own profile
    always shows your real status, since hiding it from yourself would
    just be confusing, not private. Pass viewer=user (or leave it
    unset, for 'some other/public viewer') depending on who's asking."""
    from django.utils import timezone
    from .models import UserPresence

    presence = UserPresence.objects.filter(user=user).first()
    if presence is None:
        return "Offline"

    is_own_status_check = viewer is not None and viewer.id == user.id
    if not presence.show_online_status and not is_own_status_check:
        return "Offline"

    if presence.is_currently_online():
        return "Online"

    delta = timezone.now() - presence.last_seen_at
    minutes = int(delta.total_seconds() // 60)
    if minutes < 60:
        return f"Last seen {minutes} minute{'s' if minutes != 1 else ''} ago"
    hours = minutes // 60
    return f"Last seen {hours} hour{'s' if hours != 1 else ''} ago"


def get_presence_info(presence, viewer_is_self: bool = False) -> dict:
    """Structured presence for API clients: a hidden status (and a user
    never seen) reports offline with no last_seen_at, never leaking the
    real value. `presence` is a UserPresence or None."""
    if presence is None or (not presence.show_online_status and not viewer_is_self):
        return {"is_online": False, "last_seen_at": None}
    return {
        "is_online": presence.is_currently_online(),
        "last_seen_at": presence.last_seen_at.isoformat(),
    }


def set_presence_visibility(*, user, visible: bool):
    """Toggles whether OTHER people can see this user's real online
    status. Does NOT affect is_user_online()/is_currently_online() —
    the underlying functional presence detection message delivery
    ticks rely on keeps working correctly regardless of this setting."""
    from .models import UserPresence
    presence, _ = UserPresence.objects.get_or_create(user=user)
    presence.show_online_status = visible
    presence.save(update_fields=["show_online_status"])
    return presence


def send_due_scheduled_messages(now=None):
    """Finds every SCHEDULED message whose time has arrived and marks
    it SENT — meant to run on a schedule, fully callable/testable
    directly."""
    from django.utils import timezone
    from .models import Message, MessageFolder

    now = now or timezone.now()
    due = Message.objects.filter(folder=MessageFolder.SCHEDULED, scheduled_send_at__lte=now)
    sent = []
    for message in due:
        message.folder = MessageFolder.SENT
        message.sent_at = now
        message.save(update_fields=["folder", "sent_at"])
        sent.append(message)
    return sent


def purge_expired_trash(now=None):
    """Permanently deletes messages that have sat in Trash beyond the
    retention window — the actual enforcement of 'recoverable retention
    window', not just a comment saying trash should eventually clear."""
    from django.utils import timezone
    from datetime import timedelta
    from .models import Message, MessageFolder, TRASH_RETENTION_DAYS

    now = now or timezone.now()
    cutoff = now - timedelta(days=TRASH_RETENTION_DAYS)
    expired = Message.objects.filter(folder=MessageFolder.TRASH, trashed_at__lt=cutoff)
    count = expired.count()
    expired.delete()
    return count


# ---------------------------------------------------------------------------
# Follow — one-tap follow/unfollow (the founder's 'tap to give or get
# followers' requirement).
# ---------------------------------------------------------------------------
def follow_user(*, follower, followee):
    if follower.id == followee.id:
        raise ValueError("A user cannot follow themselves.")
    from .models import Follow
    relationship, created = Follow.objects.get_or_create(follower=follower, followee=followee)
    if created:
        try:
            from django.core.cache import cache
            if cache.add(f"new-follower:{follower.pk}:{followee.pk}", 1, 60 * 60):
                from notifications.services import notify
                notify(
                    recipient=followee, notification_type="NEW_FOLLOWER", title="New follower",
                    message=f"{follower.full_name or follower.username} started following you.",
                    related_reference=str(follower.pk),
                )
        except Exception:
            import logging
            logging.getLogger(__name__).exception("Could not notify %s of a new follower", followee.pk)
    return relationship


def unfollow_user(*, follower, followee):
    from .models import Follow
    Follow.objects.filter(follower=follower, followee=followee).delete()


def is_following(*, follower, followee) -> bool:
    from .models import Follow
    return Follow.objects.filter(follower=follower, followee=followee).exists()


def toggle_follow(*, follower, followee):
    """The actual 'one tap' behavior: a single button whose action
    depends on current state — already following, unfollow; not yet
    following, follow. Returns (is_now_following: bool)."""
    if is_following(follower=follower, followee=followee):
        unfollow_user(follower=follower, followee=followee)
        return False
    follow_user(follower=follower, followee=followee)
    return True


def is_mutual_follow(*, user_a, user_b) -> bool:
    """Both follow each other — the 'get followers' half: shown on a
    profile as 'Follows you' alongside the tap-to-follow button."""
    return is_following(follower=user_a, followee=user_b) and is_following(follower=user_b, followee=user_a)


def get_follow_counts(user) -> dict:
    return {"follower_count": user.followers.count(), "following_count": user.following.count()}


# ---------------------------------------------------------------------------
# Message delivery ticks — sent / delivered / seen, WhatsApp-style,
# generalized to group conversations via a per-recipient receipt.
# ---------------------------------------------------------------------------
def create_receipts_for_message(message):
    """Called right after a message is created — one MessageReceipt per
    OTHER participant in the conversation. WHY per-recipient rather than
    a single delivered_at/seen_at on Message itself: a group chat with
    5 people needs to know delivery/read status PER PERSON, not one
    shared timestamp that only makes sense for a 1:1 conversation."""
    from .models import MessageReceipt
    other_participants = message.conversation.participants.exclude(id=message.sender_id)
    return [
        MessageReceipt.objects.get_or_create(message=message, recipient=participant)[0]
        for participant in other_participants
    ]


def mark_message_delivered(*, message, recipient):
    """Idempotent — delivering the same message twice to the same
    device (a common real-world occurrence) never overwrites an
    earlier, more accurate delivered_at with a later one."""
    from django.utils import timezone
    from .models import MessageReceipt
    receipt, _ = MessageReceipt.objects.get_or_create(message=message, recipient=recipient)
    if receipt.delivered_at is None:
        receipt.delivered_at = timezone.now()
        receipt.save(update_fields=["delivered_at"])
    return receipt


def mark_message_seen(*, message, recipient):
    """Seeing a message implies it was also delivered — sets both if
    delivered_at was somehow never recorded, since a message can't be
    read without having arrived."""
    from django.utils import timezone
    from .models import MessageReceipt
    receipt, _ = MessageReceipt.objects.get_or_create(message=message, recipient=recipient)
    now = timezone.now()
    updated_fields = []
    if receipt.delivered_at is None:
        receipt.delivered_at = now
        updated_fields.append("delivered_at")
    if receipt.seen_at is None:
        receipt.seen_at = now
        updated_fields.append("seen_at")
    if updated_fields:
        receipt.save(update_fields=updated_fields)
    return receipt


def get_message_tick_status(message) -> dict:
    """The actual UI-facing answer: how many ticks, what color. ALL
    recipients must have reached a state for the sender to see it at
    that level — a group message shows 'delivered' only once everyone
    has received it, matching how WhatsApp itself behaves for groups."""
    from .models import MessageReceipt

    receipts = MessageReceipt.objects.filter(message=message)
    if not receipts.exists():
        return {"ticks": 1, "color": "GREY", "label": "Sent"}

    if all(r.seen_at is not None for r in receipts):
        return {"ticks": 2, "color": "BLUE", "label": "Seen"}
    if all(r.delivered_at is not None for r in receipts):
        return {"ticks": 2, "color": "GREY", "label": "Delivered"}
    return {"ticks": 1, "color": "GREY", "label": "Sent"}


# ---------------------------------------------------------------------------
# Typing indicators — heartbeat-based (this backend is REST, not
# WebSocket), with a per-user privacy toggle mirroring UserPresence.
# show_online_status exactly: visible by default, hideable, and
# hiding it never touches whether typing is actually being detected.
# ---------------------------------------------------------------------------
TYPING_TIMEOUT_SECONDS = 8  # a heartbeat older than this means "no longer typing"


def send_typing_heartbeat(*, conversation, user):
    """Called repeatedly by the client (every few seconds) while the
    user is actively composing — upserts a single row per (conversation,
    user), so this is safe to call as often as needed without creating
    a growing pile of history nobody needs."""
    from .models import TypingIndicator
    indicator, _ = TypingIndicator.objects.update_or_create(conversation=conversation, user=user)
    return indicator


def get_typing_users(*, conversation, viewer):
    """The actual answer a chat UI polls for: who (other than the
    viewer themselves) is CURRENTLY typing in this conversation right
    now. Two independent reasons a typing user is excluded: their
    heartbeat has gone stale (TYPING_TIMEOUT_SECONDS), or they've
    explicitly turned off show_typing_indicator — checked here, not
    left to the caller to remember, so there's exactly one place this
    privacy rule is enforced."""
    from django.utils import timezone
    from datetime import timedelta
    from .models import TypingIndicator

    cutoff = timezone.now() - timedelta(seconds=TYPING_TIMEOUT_SECONDS)
    active = TypingIndicator.objects.filter(
        conversation=conversation, last_heartbeat_at__gte=cutoff,
    ).exclude(user=viewer).select_related("user", "user__presence")

    visible_typists = []
    for indicator in active:
        presence = getattr(indicator.user, "presence", None)
        if presence is not None and not presence.show_typing_indicator:
            continue  # this user has explicitly hidden their typing status
        visible_typists.append(indicator.user)
    return visible_typists


# ---------------------------------------------------------------------------
# Connected social accounts — display links to a user's other social
# presence (Facebook, TikTok, Instagram, etc.) on their Oaziland profile.
# ---------------------------------------------------------------------------
def link_social_account(*, user, platform: str, handle_or_url: str):
    """Adds or REPLACES the link for a given platform — a user adding
    their TikTok twice (e.g. after changing their handle) updates the
    existing link rather than creating a confusing duplicate."""
    from .models import SocialAccountLink
    link, _ = SocialAccountLink.objects.update_or_create(
        user=user, platform=platform, defaults={"handle_or_url": handle_or_url},
    )
    return link


def unlink_social_account(*, user, platform: str):
    from .models import SocialAccountLink
    SocialAccountLink.objects.filter(user=user, platform=platform).delete()


def list_social_accounts(user):
    from .models import SocialAccountLink
    return SocialAccountLink.objects.filter(user=user)


# ---------------------------------------------------------------------------
# Referral processing — a Referral record is a real, auditable trail
# from a specific promo code to a specific new signup, through
# qualification, to an actual paid reward.
# ---------------------------------------------------------------------------
REFERRAL_REWARD_XAF = 2000  # a real, working starting default — easy to tune later


class InvalidReferralCodeError(Exception):
    pass


def process_referral_signup(*, new_user, referral_code: str):
    """Called right after registration if the new user entered a
    referral code — looks up the real referrer by their persistent
    code and creates the auditable Referral record. Never silently
    fails on an unknown code: a typo shouldn't create a phantom
    referral, and the caller (the registration flow) should tell the
    new user their code didn't match anything."""
    from identity.models import User
    from .models import Referral

    try:
        referrer = User.objects.get(referral_code=referral_code)
    except User.DoesNotExist:
        raise InvalidReferralCodeError("This referral code doesn't match any user.")

    if referrer.id == new_user.id:
        raise InvalidReferralCodeError("You cannot refer yourself.")

    return Referral.objects.create(referrer=referrer, referred_user=new_user)


def qualify_referral(referred_user):
    """A referral only 'counts' once the referred person actually does
    something real on the platform — per this implementation, completing
    KYC (the same real milestone the platform already treats as
    'registration complete' elsewhere) — not just creating an account,
    which would make the reward trivially gameable with throwaway signups."""
    from identity.services import user_has_submitted_kyc
    from .models import Referral, ReferralStatus

    if not user_has_submitted_kyc(referred_user):
        return None

    referral = Referral.objects.filter(referred_user=referred_user, status=ReferralStatus.PENDING).first()
    if referral is None:
        return None

    referral.status = ReferralStatus.QUALIFIED
    referral.save(update_fields=["status"])
    return referral


def award_referral_reward(referral, amount_xaf=None):
    """Actually pays the referrer — credits their real Wallet (the
    same wallet every other payout in this platform uses), with a
    genuine WalletTransaction audit trail, not just a status flip with
    no money behind it."""
    from django.db import transaction as db_transaction
    from monetization.services import get_or_create_wallet
    from monetization.models import WalletTransaction, WalletTransactionType
    from decimal import Decimal
    from .models import ReferralStatus

    if referral.status == ReferralStatus.REWARDED:
        return referral  # never pay the same referral twice

    amount = Decimal(str(amount_xaf if amount_xaf is not None else REFERRAL_REWARD_XAF))
    wallet = get_or_create_wallet(referral.referrer)

    with db_transaction.atomic():
        wallet.balance_xaf += amount
        wallet.save(update_fields=["balance_xaf"])
        WalletTransaction.objects.create(
            wallet=wallet, transaction_type=WalletTransactionType.GIFT_PAYOUT,
            amount_xaf=amount, platform_fee_xaf=Decimal("0"),
            related_reference=f"Referral reward for referring {referral.referred_user.username}",
        )
        referral.status = ReferralStatus.REWARDED
        referral.reward_earned_xaf = amount
        referral.save(update_fields=["status", "reward_earned_xaf"])

    return referral


# ---------------------------------------------------------------------------
# Favorites — a real gap this closes: the Favorite model existed and
# was even USED (feeding get_recommended_feed's interest-tag matching),
# but NOTHING ever actually created one — a user had no way to save a
# listing or post at all.
# ---------------------------------------------------------------------------
def favorite_listing(*, user, listing_id):
    from .models import Favorite
    favorite, _ = Favorite.objects.get_or_create(user=user, listing_id=listing_id, post=None)
    return favorite


def unfavorite_listing(*, user, listing_id):
    from .models import Favorite
    Favorite.objects.filter(user=user, listing_id=listing_id, post=None).delete()


def is_listing_favorited(*, user, listing_id) -> bool:
    from .models import Favorite
    return Favorite.objects.filter(user=user, listing_id=listing_id, post=None).exists()


def toggle_favorite_listing(*, user, listing_id) -> bool:
    """The real 'one tap' behavior, matching toggle_follow()'s exact
    pattern — a single button whose action depends on current state.
    Returns whether the listing is NOW favorited."""
    if is_listing_favorited(user=user, listing_id=listing_id):
        unfavorite_listing(user=user, listing_id=listing_id)
        return False
    favorite_listing(user=user, listing_id=listing_id)
    return True


def favorite_post(*, user, post):
    from .models import Favorite
    favorite, _ = Favorite.objects.get_or_create(user=user, post=post, listing_id=None)
    return favorite


def unfavorite_post(*, user, post):
    from .models import Favorite
    Favorite.objects.filter(user=user, post=post, listing_id=None).delete()


def list_my_favorite_listing_ids(user):
    from .models import Favorite
    return list(Favorite.objects.filter(user=user, listing_id__isnull=False).values_list("listing_id", flat=True))


# ---------------------------------------------------------------------------
# Real gap this closes: Rating and Review both had real models —
# Rating already consumed by agent/agency dashboard aggregation
# (agency.services) for average_rating/rating_count — but zero way
# for a real user to actually create either one.
# ---------------------------------------------------------------------------
class CannotRateSelfError(Exception):
    pass


class RatingNotEarnedError(Exception):
    pass


class ReviewRequiresCompletedBookingError(Exception):
    pass


class AlreadyReviewedError(Exception):
    pass


def _booking_counterparties(booking) -> set:
    """Everyone on the other side of a booking from its requester: whoever gets paid, plus the agent who
    listed the property when it's a property listing."""
    from transactions.services import resolve_target, resolve_target_owner

    parties = {getattr(resolve_target_owner(booking), "pk", None)}
    target = resolve_target(booking) if booking.target_content_type == "property.Listing" else None
    if target is not None:
        parties.add(target.listed_by_id)
    parties.discard(None)
    return parties


def _completed_booking_with(requester, counterparty) -> bool:
    from transactions.models import Booking, BookingStatus

    bookings = Booking.objects.filter(requester=requester, status=BookingStatus.COMPLETED)
    return any(counterparty.pk in _booking_counterparties(booking) for booking in bookings.iterator())


def _author_may_rate(author, subject_user) -> bool:
    """A person can only be rated by someone who has actually done business with them: a completed ride,
    marketplace purchase or rental, technician job, property/hotel/guest-house/venue booking, or hostel stay —
    in either direction, so both sides of the deal can rate each other."""
    from django.db.models import Q
    from marketplace.models import RideBooking, RideStatus, MarketplaceOrder, MarketplaceOrderStatus
    from services.models import ServiceRequest, ServiceRequestStatus
    from student_hostels.models import RoomAllocation, RoomAllocationStatus

    if RideBooking.objects.filter(status=RideStatus.COMPLETED).filter(
        Q(driver=author, rider=subject_user) | Q(driver=subject_user, rider=author)
    ).exists():
        return True
    if MarketplaceOrder.objects.filter(status=MarketplaceOrderStatus.COMPLETED).filter(
        Q(buyer=author, listing__lister_user=subject_user) | Q(buyer=subject_user, listing__lister_user=author)
    ).exists():
        return True
    if ServiceRequest.objects.filter(status=ServiceRequestStatus.COMPLETED).filter(
        Q(requester=author, technician=subject_user) | Q(requester=subject_user, technician=author)
    ).exists():
        return True
    if RoomAllocation.objects.filter(status__in=[RoomAllocationStatus.ACTIVE, RoomAllocationStatus.ENDED]).filter(
        Q(student=author, unit__building__owner=subject_user) | Q(student=subject_user, unit__building__owner=author)
    ).exists():
        return True
    return _completed_booking_with(author, subject_user) or _completed_booking_with(subject_user, author)


def _author_may_rate_property(author, property_id) -> bool:
    """A property can only be rated by someone who completed a booking of it (or of a listing/room/space in it),
    or who has had a hostel room in it."""
    from transactions.models import Booking, BookingStatus
    from transactions.services import resolve_target
    from student_hostels.models import RoomAllocation, RoomAllocationStatus

    property_id = str(property_id)
    if RoomAllocation.objects.filter(
        student=author, unit__building_id=property_id,
        status__in=[RoomAllocationStatus.ACTIVE, RoomAllocationStatus.ENDED],
    ).exists():
        return True
    for booking in Booking.objects.filter(requester=author, status=BookingStatus.COMPLETED).iterator():
        if str(booking.target_id) == property_id:
            return True
        target = resolve_target(booking)
        related = {getattr(target, field, None) for field in ("property_asset_id", "unit_id", "building_id", "hotel_id", "venue_id")}
        if property_id in {str(value) for value in related if value is not None}:
            return True
    return False


RATING_NOT_EARNED_MESSAGE = (
    "You can only rate someone after completing a purchase, rental, booking, ride or job with them."
)
PROPERTY_RATING_NOT_EARNED_MESSAGE = "You can only rate a property after completing a booking or stay there."


def why_cannot_rate(*, author, subject_user=None, subject_property_id=None) -> str | None:
    """None when author may rate the subject now, else the reason they can't."""
    if subject_user is not None:
        if subject_user.pk == author.pk:
            return "You cannot rate yourself."
        if not _author_may_rate(author, subject_user):
            return RATING_NOT_EARNED_MESSAGE
    if subject_property_id is not None and not _author_may_rate_property(author, subject_property_id):
        return PROPERTY_RATING_NOT_EARNED_MESSAGE
    return None


def create_or_update_rating(*, author, score, subject_user=None, subject_property_id=None):
    """WHY update-in-place rather than a new row each time: a person
    re-rating the same agent should move that ONE opinion, not let
    them stack multiple ratings and skew the real average — the same
    integrity concern behind AlreadyEnrolledError/AlreadyAppliedError
    elsewhere in this codebase, applied here as an update instead of a
    rejection since changing a rating is a legitimate, common action
    (unlike re-applying to the same job)."""
    if subject_user is not None and subject_user.id == author.id:
        raise CannotRateSelfError("You cannot rate yourself.")
    if subject_user is not None and not _author_may_rate(author, subject_user):
        raise RatingNotEarnedError(RATING_NOT_EARNED_MESSAGE)
    if subject_property_id is not None and not _author_may_rate_property(author, subject_property_id):
        raise RatingNotEarnedError(PROPERTY_RATING_NOT_EARNED_MESSAGE)

    from .models import Rating
    rating, _ = Rating.objects.update_or_create(
        author=author, subject_user=subject_user, subject_property_id=subject_property_id,
        defaults={"score": score},
    )
    return rating


def create_review(*, author, booking, score: int, text: str = ""):
    """Tied to a completed Booking, per Review's own documented trust
    rationale — only a real transacting party can leave one. Only the
    booking's own requester may review it (the other side of a real
    transaction is who's actually being reviewed — an agent, landlord,
    or technician, depending on booking type)."""
    from transactions.models import BookingStatus
    from .models import Review

    if booking.requester_id != author.id:
        raise PermissionError("Only the booking's own requester can leave a review for it.")
    if booking.status != BookingStatus.COMPLETED:
        raise ReviewRequiresCompletedBookingError("A review can only be left for a completed booking.")
    if Review.objects.filter(author=author, booking=booking).exists():
        raise AlreadyReviewedError("You have already reviewed this booking.")

    return Review.objects.create(author=author, booking=booking, score=score, text=text)
