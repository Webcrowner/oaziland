"""
Tests for the real social feed API — the biggest gap found this
session: get_recommended_feed(), boosted-post ranking, and the dance-
content policy have all been built and tested on top of a feature
that had NO way to create a post, view a feed, react, or comment,
anywhere at any layer.
"""
import pytest
from django.conf import settings
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from identity.models import User
from social.models import Post, Comment, Reaction, ContentStatus, EmojiType
from social.tests.test_video_feed_api import _listing

MEDIA = f"{settings.BACKEND_BASE_URL.rstrip('/')}/media/"


def _auth_client(user):
    client = APIClient()
    token = RefreshToken.for_user(user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")
    return client


@pytest.mark.django_db
def test_creating_a_post_publishes_it_with_a_real_attribution():
    author = User.objects.create(username="feed_author", phone="+237699888801")
    client = _auth_client(author)

    response = client.post("/api/posts/", {"caption": "Just listed a new place!", "tags": ["Bastos", "ForRent"]}, format="json")
    assert response.status_code == 201
    assert response.data["status"] == ContentStatus.PUBLISHED
    assert set(response.data["tag_names"]) == {"Bastos", "ForRent"}

    post = Post.objects.get(id=response.data["id"])
    assert hasattr(post, "attribution")  # the mandatory attribution the model requires


@pytest.mark.django_db
def test_moderation_blocked_post_is_rejected_with_a_clean_error():
    author = User.objects.create(username="feed_blocked_author", phone="+237699888802")
    client = _auth_client(author)

    response = client.post("/api/posts/", {"caption": "This contains a badword in it."}, format="json")
    assert response.status_code == 400
    assert Post.objects.filter(author=author).exists() is False or \
        Post.objects.get(author=author).status != ContentStatus.PUBLISHED


@pytest.mark.django_db
def test_the_public_feed_is_browsable_without_login():
    author = User.objects.create(username="feed_public_author", phone="+237699888803")
    _auth_client(author).post("/api/posts/", {"caption": "A real public post"}, format="json")

    response = APIClient().get("/api/posts/")
    assert response.status_code == 200
    assert response.data["count"] >= 1


@pytest.mark.django_db
def test_reacting_to_a_post_and_changing_the_reaction():
    author = User.objects.create(username="feed_react_author", phone="+237699888804")
    reactor = User.objects.create(username="feed_reactor", phone="+237699888805")
    create_response = _auth_client(author).post("/api/posts/", {"caption": "React to this"}, format="json")
    post_id = create_response.data["id"]

    client = _auth_client(reactor)
    like_response = client.post(f"/api/posts/{post_id}/react/", {"emoji": EmojiType.LIKE})
    assert like_response.status_code == 200
    assert like_response.data["reaction_counts"][EmojiType.LIKE] == 1

    # Changing to LOVE updates in place — still exactly one reaction from this person.
    love_response = client.post(f"/api/posts/{post_id}/react/", {"emoji": EmojiType.LOVE})
    assert love_response.data["reaction_counts"].get(EmojiType.LIKE, 0) == 0
    assert love_response.data["reaction_counts"][EmojiType.LOVE] == 1
    assert Reaction.objects.filter(post_id=post_id, author=reactor).count() == 1


@pytest.mark.django_db
def test_invalid_emoji_is_rejected():
    author = User.objects.create(username="feed_bad_emoji_author", phone="+237699888806")
    create_response = _auth_client(author).post("/api/posts/", {"caption": "React to this"}, format="json")
    post_id = create_response.data["id"]

    response = _auth_client(author).post(f"/api/posts/{post_id}/react/", {"emoji": "NOT_A_REAL_EMOJI"})
    assert response.status_code == 400


@pytest.mark.django_db
def test_commenting_on_a_post_and_deleting_your_own_comment():
    author = User.objects.create(username="feed_comment_author", phone="+237699888807")
    commenter = User.objects.create(username="feed_commenter", phone="+237699888808")
    stranger = User.objects.create(username="feed_comment_stranger", phone="+237699888809")

    create_response = _auth_client(author).post("/api/posts/", {"caption": "Comment on this"}, format="json")
    post_id = create_response.data["id"]

    comment_response = _auth_client(commenter).post("/api/comments/", {"post": post_id, "text": "Nice place!"})
    assert comment_response.status_code == 201
    comment_id = comment_response.data["id"]

    comments_list = APIClient().get(f"/api/posts/{post_id}/comments/")
    assert comments_list.data[0]["text"] == "Nice place!"

    # A stranger cannot delete someone else's comment.
    stranger_delete = _auth_client(stranger).delete(f"/api/comments/{comment_id}/")
    assert stranger_delete.status_code in (403, 404)
    assert Comment.objects.filter(id=comment_id).exists()

    # The real author can.
    own_delete = _auth_client(commenter).delete(f"/api/comments/{comment_id}/")
    assert own_delete.status_code == 204
    assert Comment.objects.filter(id=comment_id).exists() is False


@pytest.mark.django_db
def test_creating_a_post_requires_authentication():
    response = APIClient().post("/api/posts/", {"caption": "Anonymous post attempt"})
    assert response.status_code == 401


def _make_post(author, caption="A post", **kwargs):
    response = _auth_client(author).post("/api/posts/", {"caption": caption, **kwargs}, format="json")
    assert response.status_code == 201, response.data
    return response.data


@pytest.mark.django_db
def test_only_the_author_can_delete_a_post_and_nobody_else_can_edit_one():
    author = User.objects.create(username="own_author", phone="+237699888811")
    stranger = User.objects.create(username="own_stranger", phone="+237699888812")
    post_id = _make_post(author)["id"]

    assert _auth_client(stranger).delete(f"/api/posts/{post_id}/").status_code == 404
    assert Post.objects.filter(id=post_id).exists()
    assert _auth_client(stranger).patch(f"/api/posts/{post_id}/", {"caption": "hijacked"}, format="json").status_code == 404
    assert Post.objects.get(id=post_id).caption == "A post"
    assert _auth_client(author).delete(f"/api/posts/{post_id}/").status_code == 204
    assert Post.objects.filter(id=post_id).exists() is False


@pytest.mark.django_db
def test_unpublished_posts_are_not_visible_reactable_or_commentable_by_others():
    author = User.objects.create(username="draft_author", phone="+237699888813")
    viewer = User.objects.create(username="draft_viewer", phone="+237699888814")
    post_id = _make_post(author)["id"]
    Post.objects.filter(id=post_id).update(status=ContentStatus.DRAFT)

    assert APIClient().get(f"/api/posts/{post_id}/").status_code == 404
    assert _auth_client(viewer).post(f"/api/posts/{post_id}/react/", {"emoji": EmojiType.LIKE}).status_code == 404
    assert _auth_client(viewer).post("/api/comments/", {"post": post_id, "text": "hi"}).status_code == 400
    assert _auth_client(author).get(f"/api/posts/{post_id}/").status_code == 200


@pytest.mark.django_db
def test_logged_in_feed_keeps_the_ranking_order_real_estate_first():
    author = User.objects.create(username="rank_author", phone="+237699888815")
    viewer = User.objects.create(username="rank_viewer", phone="+237699888816")
    plain_ids = [_make_post(author, f"plain {i}")["id"] for i in range(3)]
    property_id = _make_post(author, "a property", linked_listing_id=str(_listing(author).id))["id"]

    results = _auth_client(viewer).get("/api/posts/").data["results"]
    assert results[0]["id"] == property_id
    assert {r["id"] for r in results} == {property_id, *plain_ids}


@pytest.mark.django_db
def test_anonymous_feed_and_topic_feed_put_real_estate_first():
    author = User.objects.create(username="anon_rank_author", phone="+237699888817")
    _make_post(author, "newer plain", tags=["Bastos"])
    property_id = _make_post(author, "older property", tags=["Bastos"], linked_listing_id=str(_listing(author).id))["id"]
    _make_post(author, "newest plain", tags=["Bastos"])

    assert APIClient().get("/api/posts/").data["results"][0]["id"] == property_id
    assert APIClient().get("/api/posts/topic/?tag=bastos").data["results"][0]["id"] == property_id


@pytest.mark.django_db
def test_expired_stories_and_blocked_authors_are_hidden_everywhere():
    from datetime import timedelta
    from django.utils import timezone
    from engagement.models import BlockRelationship

    author = User.objects.create(username="hide_author", phone="+237699888818")
    blocked_author = User.objects.create(username="hide_blocked", phone="+237699888819")
    viewer = User.objects.create(username="hide_viewer", phone="+237699888820")
    expired_id = _make_post(author, "expired story zzz")["id"]
    Post.objects.filter(id=expired_id).update(expires_at=timezone.now() - timedelta(hours=1))
    _make_post(blocked_author, "blocked content zzz")
    BlockRelationship.objects.create(blocker=viewer, blocked=blocked_author)

    for url in ("/api/posts/", "/api/posts/search/?q=zzz"):
        ids = {r["caption"] for r in _auth_client(viewer).get(url).data["results"]}
        assert "expired story zzz" not in ids and "blocked content zzz" not in ids


@pytest.mark.django_db
def test_my_posts_and_reaction_state_are_reported_to_the_viewer():
    author = User.objects.create(username="mine_author", phone="+237699888821")
    viewer = User.objects.create(username="mine_viewer", phone="+237699888822")
    post_id = _make_post(author)["id"]

    mine = _auth_client(author).get("/api/posts/mine/").data["results"]
    assert [p["id"] for p in mine] == [post_id] and mine[0]["is_mine"] is True
    assert APIClient().get("/api/posts/mine/").status_code == 401

    reacted = _auth_client(viewer).post(f"/api/posts/{post_id}/react/", {"emoji": EmojiType.LOVE}).data
    assert reacted["my_reaction"] == EmojiType.LOVE and reacted["is_mine"] is False
    assert reacted["reaction_counts"] == {EmojiType.LOVE: 1}
    removed = _auth_client(viewer).post(f"/api/posts/{post_id}/remove-reaction/").data
    assert removed["my_reaction"] is None and removed["reaction_counts"] == {}


@pytest.mark.django_db
def test_post_validation_and_media_type_detection():
    author = User.objects.create(username="valid_author", phone="+237699888823")
    client = _auth_client(author)

    assert client.post("/api/posts/", {"caption": "   "}, format="json").status_code == 400
    assert client.post("/api/posts/", {"caption": "x" * 2201}, format="json").status_code == 400

    data = _make_post(
        author, "", media_urls=[f"{MEDIA}a.jpg", f"{MEDIA}b.MP4?x=1", f"{MEDIA}c.mp3"],
    )
    assert [m["media_type"] for m in data["media"]] == ["PHOTO", "VIDEO", "AUDIO"]


@pytest.mark.django_db
def test_comments_report_ownership_and_hide_blocked_authors():
    from engagement.models import BlockRelationship
    author = User.objects.create(username="cm_author", phone="+237699888824")
    commenter = User.objects.create(username="cm_commenter", phone="+237699888825")
    viewer = User.objects.create(username="cm_viewer", phone="+237699888826")
    post_id = _make_post(author)["id"]
    created = _auth_client(commenter).post("/api/comments/", {"post": post_id, "text": "  hello  "}).data
    assert created["is_mine"] is True and created["text"] == "hello" and created["author_name"] == "cm_commenter"

    assert _auth_client(commenter).post("/api/comments/", {"post": post_id, "text": "   "}).status_code == 400
    assert _auth_client(viewer).patch(f"/api/comments/{created['id']}/", {"text": "x"}, format="json").status_code == 404
    assert _auth_client(commenter).put(f"/api/comments/{created['id']}/", {"post": post_id, "text": "x"}, format="json").status_code == 405

    assert _auth_client(viewer).get(f"/api/posts/{post_id}/comments/").data[0]["is_mine"] is False
    BlockRelationship.objects.create(blocker=viewer, blocked=commenter)
    assert _auth_client(viewer).get(f"/api/posts/{post_id}/comments/").data == []


@pytest.mark.django_db
def test_signed_in_for_you_feed_pages_past_the_old_fifty_post_cap():
    author = User.objects.create(username="deep_author", phone="+237699888830")
    viewer = User.objects.create(username="deep_viewer", phone="+237699888831")
    from social.services import create_post
    ids = []
    for i in range(55):
        post = create_post(author=author, caption=f"post {i}")
        post.publish()
        ids.append(str(post.id))

    client = _auth_client(viewer)
    seen = []
    url = "/api/posts/"
    while url:
        page = client.get(url).data
        seen += [r["id"] for r in page["results"]]
        url = page["next"].replace("http://testserver", "") if page["next"] else None
    assert sorted(seen) == sorted(ids)


@pytest.mark.django_db
def test_for_you_feed_hides_your_own_posts_and_ranks_by_interest_after_the_tiers():
    author = User.objects.create(username="tier_author", phone="+237699888832")
    viewer = User.objects.create(username="tier_viewer", phone="+237699888833")
    mine = _make_post(viewer, "my own post")["id"]
    liked = _make_post(author, "liked once", tags=["Bastos"])["id"]
    related = _make_post(author, "older but related", tags=["Bastos"])["id"]
    newest_plain = _make_post(author, "newest plain", tags=["Other"])["id"]
    dance = _make_post(author, "dance", tags=["Dance"])["id"]
    client = _auth_client(viewer)
    client.post(f"/api/posts/{liked}/react/", {"emoji": EmojiType.LIKE})

    ids = [r["id"] for r in client.get("/api/posts/").data["results"]]
    assert mine not in ids
    assert ids.index(liked) < ids.index(newest_plain) and ids.index(related) < ids.index(newest_plain)
    assert ids[-1] == dance


@pytest.mark.django_db
def test_post_activity_notifies_the_author_but_never_for_your_own_activity():
    from notifications.models import Notification
    author = User.objects.create(username="notif_author", phone="+237699888834", first_name="Ada")
    fan = User.objects.create(username="notif_fan", phone="+237699888835", first_name="Fan")
    post_id = _make_post(author, "Notify me")["id"]

    fan_client = _auth_client(fan)
    fan_client.post(f"/api/posts/{post_id}/react/", {"emoji": EmojiType.LOVE})
    fan_client.post(f"/api/posts/{post_id}/react/", {"emoji": EmojiType.LIKE})  # changing it doesn't notify again
    fan_client.post("/api/comments/", {"post": post_id, "text": "Great place"})
    _auth_client(author).post("/api/comments/", {"post": post_id, "text": "Thanks"})
    fan_client.post(f"/api/users/{author.id}/follow/")

    types = list(Notification.objects.filter(recipient=author).values_list("notification_type", flat=True))
    assert sorted(types) == ["NEW_FOLLOWER", "POST_COMMENT", "POST_REACTION"]
    assert not Notification.objects.filter(recipient=fan).exists()

    rows = {r["notification_type"]: r for r in _auth_client(author).get("/api/my-notifications/").data["results"]}
    assert rows["POST_COMMENT"]["target"] == {"kind": "post", "id": post_id}
    assert rows["NEW_FOLLOWER"]["target"] == {"kind": "user", "id": str(fan.id)}


@pytest.mark.django_db
def test_feed_cards_report_follow_and_save_state_and_saved_list(django_assert_max_num_queries):
    author = User.objects.create(username="state_author", phone="+237699888836")
    viewer = User.objects.create(username="state_viewer", phone="+237699888837")
    post_id = _make_post(author, "Save me")["id"]
    other_id = _make_post(author, "Not saved")["id"]
    client = _auth_client(viewer)

    card = client.get("/api/posts/").data["results"][0]
    assert card["is_following_author"] is False and card["is_saved"] is False

    client.post(f"/api/users/{author.id}/follow/")
    assert client.post(f"/api/posts/{post_id}/save/").data == {"saved": True}

    with django_assert_max_num_queries(40):
        cards = {c["id"]: c for c in client.get("/api/posts/").data["results"]}
    assert cards[post_id]["is_following_author"] is True and cards[post_id]["is_saved"] is True
    assert cards[other_id]["is_saved"] is False
    assert [c["id"] for c in client.get("/api/posts/saved/").data["results"]] == [post_id]
    assert APIClient().get("/api/posts/saved/").status_code == 401
    assert APIClient().get("/api/posts/").data["results"][0]["is_following_author"] is False



@pytest.mark.django_db
def test_an_author_can_edit_their_posts_text_and_tags_but_nobody_else_can():
    author = User.objects.create(username="edit_author", phone="+237699888840")
    stranger = User.objects.create(username="edit_stranger", phone="+237699888841")
    post = _make_post(author, "Original", tags=["Old"])
    url = f"/api/posts/{post['id']}/"

    edited = _auth_client(author).patch(url, {"caption": "Better text", "tags": ["#New", "new", "Bastos"]}, format="json")
    assert edited.status_code == 200
    assert edited.data["caption"] == "Better text" and edited.data["edited_at"] is not None
    assert sorted(edited.data["tag_names"]) == ["Bastos", "New"]

    assert _auth_client(stranger).patch(url, {"caption": "Hijack"}, format="json").status_code == 404
    assert _auth_client(author).put(url, {"caption": "x"}, format="json").status_code == 405
    assert _auth_client(author).patch(url, {"caption": "   "}, format="json").status_code == 400
    blocked = _auth_client(author).patch(url, {"caption": "This contains a badword in it."}, format="json")
    assert blocked.status_code == 400
    assert Post.objects.get(id=post["id"]).caption == "Better text"


@pytest.mark.django_db
def test_comment_replies_edits_and_paged_threads():
    from notifications.models import Notification
    author = User.objects.create(username="thread_author", phone="+237699888842")
    first = User.objects.create(username="thread_first", phone="+237699888843")
    second = User.objects.create(username="thread_second", phone="+237699888844")
    post_id = _make_post(author, "Thread")["id"]
    other_post_id = _make_post(author, "Another")["id"]

    top = _auth_client(first).post("/api/comments/", {"post": post_id, "text": "Top"}).data
    reply = _auth_client(second).post("/api/comments/", {"post": post_id, "text": "Reply", "parent": top["id"]})
    assert reply.status_code == 201 and reply.data["parent"] == top["id"]
    # Replying to a reply stays one level deep, under the same top-level comment.
    deep = _auth_client(first).post("/api/comments/", {"post": post_id, "text": "Deep", "parent": reply.data["id"]}).data
    assert deep["parent"] == top["id"]
    wrong_post = _auth_client(second).post("/api/comments/", {"post": other_post_id, "text": "No", "parent": top["id"]})
    assert wrong_post.status_code == 400
    assert Notification.objects.filter(recipient=first, notification_type="POST_REPLY").count() == 1

    paged = APIClient().get(f"/api/posts/{post_id}/comments/?page=1").data
    assert paged["count"] == 1
    assert [r["text"] for r in paged["results"][0]["replies"]] == ["Reply", "Deep"]
    assert len(APIClient().get(f"/api/posts/{post_id}/comments/").data) == 3  # the original flat list

    own = _auth_client(first).patch(f"/api/comments/{top['id']}/", {"text": "Top, edited"}, format="json")
    assert own.status_code == 200 and own.data["text"] == "Top, edited" and own.data["edited_at"] is not None
    assert _auth_client(second).patch(f"/api/comments/{top['id']}/", {"text": "x"}, format="json").status_code == 404
    assert _auth_client(first).patch(f"/api/comments/{top['id']}/", {"text": "badword"}, format="json").status_code == 400

    _auth_client(first).delete(f"/api/comments/{top['id']}/")
    assert Comment.objects.filter(post_id=post_id).count() == 0  # replies go with their parent


@pytest.mark.django_db
def test_stories_live_in_their_own_bar_and_not_in_the_feeds():
    author = User.objects.create(username="story_author", phone="+237699888845")
    viewer = User.objects.create(username="story_viewer", phone="+237699888846")
    stranger = User.objects.create(username="story_stranger", phone="+237699888847")
    story = _make_post(author, "Today at the market", post_type="STORY")
    _make_post(stranger, "Not followed", post_type="STATUS")
    normal = _make_post(author, "A normal post")
    client = _auth_client(viewer)
    client.post(f"/api/users/{author.id}/follow/")

    groups = client.get("/api/posts/stories/").data
    assert [g["author_name"] for g in groups] == ["story_author"]
    assert [p["id"] for p in groups[0]["posts"]] == [story["id"]]
    assert APIClient().get("/api/posts/stories/").data == []

    feed_ids = {r["id"] for r in client.get("/api/posts/").data["results"]}
    assert normal["id"] in feed_ids and story["id"] not in feed_ids
    assert story["id"] not in {r["id"] for r in client.get("/api/posts/following/").data["results"]}
    # A story is still reachable by its own link while it lives, and mine shows my own first.
    assert client.get(f"/api/posts/{story['id']}/").status_code == 200
    mine = _auth_client(author).get("/api/posts/stories/").data
    assert mine[0]["is_mine"] is True


@pytest.mark.django_db
def test_posts_can_be_listed_by_author():
    author = User.objects.create(username="by_author", phone="+237699888848")
    other = User.objects.create(username="by_other", phone="+237699888849")
    mine = _make_post(author, "Mine")["id"]
    _make_post(other, "Theirs")
    results = APIClient().get(f"/api/posts/?author={author.id}").data["results"]
    assert [r["id"] for r in results] == [mine]
    assert APIClient().get("/api/posts/?author=nonsense").data["results"] == []

@pytest.mark.django_db
def test_story_views_mark_stories_seen_and_the_author_sees_who_watched():
    author = User.objects.create(username="sv_author", phone="+237699888850")
    fan = User.objects.create(username="sv_fan", phone="+237699888851", first_name="Fan")
    other = User.objects.create(username="sv_other", phone="+237699888852")
    first = _make_post(author, "First story", post_type="STORY")["id"]
    second = _make_post(author, "Second story", post_type="STORY")["id"]
    normal = _make_post(author, "Normal")["id"]
    other_story = _make_post(other, "Other story", post_type="STORY")["id"]
    fan_client = _auth_client(fan)
    fan_client.post(f"/api/users/{author.id}/follow/")
    fan_client.post(f"/api/users/{other.id}/follow/")

    groups = fan_client.get("/api/posts/stories/").data
    assert all(not g["all_seen"] for g in groups)
    assert fan_client.post(f"/api/posts/{normal}/story-view/").status_code == 400

    assert fan_client.post(f"/api/posts/{first}/story-view/").data == {"seen": True}
    fan_client.post(f"/api/posts/{first}/story-view/")  # watching twice counts once
    groups = {g["author_name"]: g for g in fan_client.get("/api/posts/stories/").data}
    assert [p["seen"] for p in groups["sv_author"]["posts"]] == [True, False]
    assert groups["sv_author"]["all_seen"] is False
    fan_client.post(f"/api/posts/{second}/story-view/")
    fan_client.post(f"/api/posts/{other_story}/story-view/")
    after = fan_client.get("/api/posts/stories/").data
    assert all(g["all_seen"] for g in after)
    assert after[0]["posts"][0]["viewer_count"] is None  # only the author sees counts

    # People with something unwatched come first.
    other_client = _auth_client(other)
    other_client.post(f"/api/users/{author.id}/follow/")
    unseen_first = other_client.get("/api/posts/stories/").data
    assert unseen_first[0]["is_mine"] is True and unseen_first[1]["author_name"] == "sv_author"

    mine = _auth_client(author).get("/api/posts/stories/").data[0]
    assert [p["viewer_count"] for p in mine["posts"]] == [1, 1]
    viewers = _auth_client(author).get(f"/api/posts/{first}/story-viewers/").data
    assert viewers["count"] == 1 and viewers["viewers"][0]["name"] == "Fan"
    assert fan_client.get(f"/api/posts/{first}/story-viewers/").status_code == 403
    assert _auth_client(author).post(f"/api/posts/{first}/story-view/").data == {"seen": True}
    assert _auth_client(author).get(f"/api/posts/{first}/story-viewers/").data["count"] == 1