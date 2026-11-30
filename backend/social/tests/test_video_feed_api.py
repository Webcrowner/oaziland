"""
Tests for the TikTok-style video feed: only posts with a video appear, the
scope/search/kind filters work, views/saves/shares are counted, and a video
linked to a listing carries a preview card for the description page.
"""
import uuid
from decimal import Decimal

import pytest
from django.conf import settings
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from geo.models import Country, Region, Division, Subdivision, VillageOrDistrict, Quarter
from identity.models import User
from property.models import House, Listing, ListingPhoto, ListingType, ListingStatus
from social.models import Favorite, Follow, Post, ShareEvent

MEDIA = f"{settings.BACKEND_BASE_URL.rstrip('/')}/media/"
VIDEO = f"{MEDIA}clips/tour.mp4"
PHOTO = f"{MEDIA}clips/front.jpg"


def _auth_client(user):
    client = APIClient()
    token = RefreshToken.for_user(user)
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {token.access_token}")
    return client


def _user(name, phone):
    return User.objects.create(username=name, phone=phone)


def _post_video(author, caption="A tour", **extra):
    payload = {"caption": caption, "post_type": "REEL", "media_urls": [VIDEO], **extra}
    response = _auth_client(author).post("/api/posts/", payload, format="json")
    assert response.status_code == 201, response.data
    return response.data


def _listing(owner, listing_type=ListingType.RENT):
    country = Country.objects.create(name="Cameroon", iso_code="CMR")
    region = Region.objects.create(country=country, name="Centre")
    division = Division.objects.create(region=region, name="Mfoundi")
    subdivision = Subdivision.objects.create(division=division, name="Bastos District")
    village = VillageOrDistrict.objects.create(subdivision=subdivision, name="Bastos")
    quarter = Quarter.objects.create(village_or_district=village, name="Bastos")
    house = House.objects.create(owner=owner, quarter=quarter, type="HOUSE", bedrooms=3, bathrooms=2)
    listing = Listing.objects.create(
        property_asset=house, listed_by=owner, listing_type=listing_type,
        status=ListingStatus.PUBLISHED, price_xaf=Decimal("90000"),
    )
    ListingPhoto.objects.create(listing=listing, url="https://cdn.example.com/cover.jpg", media_type="PHOTO")
    return listing


@pytest.mark.django_db
def test_creator_profile_is_public_and_totals_only_visible_videos():
    author = _user("creator_one", "+237699700091")
    fan = _user("creator_fan", "+237699700092")
    _post_video(author)
    _post_video(author, caption="Second")
    _auth_client(author).post("/api/posts/", {"caption": "photo", "media_urls": [PHOTO]}, format="json")
    Follow.objects.create(follower=fan, followee=author)

    anon = APIClient().get(f"/api/posts/creator/{author.id}/")
    assert anon.status_code == 200
    assert anon.data["video_count"] == 2 and anon.data["follower_count"] == 1
    assert anon.data["is_following"] is False and anon.data["is_me"] is False

    assert _auth_client(fan).get(f"/api/posts/creator/{author.id}/").data["is_following"] is True
    assert _auth_client(author).get(f"/api/posts/creator/{author.id}/").data["is_me"] is True
    assert APIClient().get(f"/api/posts/creator/{uuid.uuid4()}/").status_code == 404


@pytest.mark.django_db
def test_reels_only_lists_posts_with_a_video_and_is_public():
    author = _user("reel_author", "+237699700001")
    video = _post_video(author)
    photo_only = _auth_client(author).post("/api/posts/", {"caption": "photo", "media_urls": [PHOTO]}, format="json")
    assert photo_only.status_code == 201

    response = APIClient().get("/api/posts/reels/")

    assert response.status_code == 200
    assert [p["id"] for p in response.data["results"]] == [video["id"]]
    assert response.data["results"][0]["media"][0]["media_type"] == "VIDEO"


@pytest.mark.django_db
def test_a_video_post_must_include_a_video_file():
    author = _user("reel_no_video", "+237699700002")

    response = _auth_client(author).post(
        "/api/posts/", {"caption": "x", "post_type": "REEL", "media_urls": [PHOTO]}, format="json",
    )

    assert response.status_code == 400


@pytest.mark.django_db
def test_search_matches_caption_tag_and_author_and_tag_filter_narrows():
    author = _user("tour_guy", "+237699700003")
    other = _user("someone_else", "+237699700004")
    first = _post_video(author, caption="Studio in Bastos", tags=["Bastos"])
    _post_video(other, caption="Beach day", tags=["Kribi"])
    client = APIClient()

    by_caption = client.get("/api/posts/reels/?q=studio").data["results"]
    by_tag = client.get("/api/posts/reels/?q=%23kribi").data["results"]
    by_author = client.get("/api/posts/reels/?q=tour_guy").data["results"]
    by_filter = client.get("/api/posts/reels/?tag=bastos").data["results"]

    assert [p["id"] for p in by_caption] == [first["id"]]
    assert len(by_tag) == 1 and by_tag[0]["caption"] == "Beach day"
    assert [p["id"] for p in by_author] == [first["id"]]
    assert [p["id"] for p in by_filter] == [first["id"]]


@pytest.mark.django_db
def test_following_and_saved_scopes_need_login_and_filter_correctly():
    viewer = _user("reel_viewer", "+237699700005")
    followed = _user("reel_followed", "+237699700006")
    stranger = _user("reel_stranger", "+237699700007")
    mine = _post_video(followed, caption="From someone I follow")
    other = _post_video(stranger, caption="From a stranger")
    Follow.objects.create(follower=viewer, followee=followed)
    client = _auth_client(viewer)

    assert APIClient().get("/api/posts/reels/?scope=following").data["results"] == []
    assert [p["id"] for p in client.get("/api/posts/reels/?scope=following").data["results"]] == [mine["id"]]

    assert client.post(f"/api/posts/{other['id']}/save/").data == {"saved": True}
    saved = client.get("/api/posts/reels/?scope=saved").data["results"]
    assert [p["id"] for p in saved] == [other["id"]] and saved[0]["is_saved"] is True
    assert client.post(f"/api/posts/{other['id']}/save/").data == {"saved": False}
    assert Favorite.objects.filter(user=viewer).count() == 0


@pytest.mark.django_db
def test_views_count_for_everyone_except_the_author():
    author = _user("view_author", "+237699700008")
    post_id = _post_video(author)["id"]

    assert APIClient().post(f"/api/posts/{post_id}/view/", REMOTE_ADDR="10.0.0.1").data["view_count"] == 1
    assert APIClient().post(f"/api/posts/{post_id}/view/", REMOTE_ADDR="10.0.0.2").data["view_count"] == 2
    assert _auth_client(author).post(f"/api/posts/{post_id}/view/").data["view_count"] == 2
    assert Post.objects.get(id=post_id).view_count == 2


@pytest.mark.django_db
def test_trending_orders_by_engagement():
    author = _user("trend_author", "+237699700009")
    quiet = _post_video(author, caption="quiet")
    popular = _post_video(author, caption="popular")
    for i in range(3):
        APIClient().post(f"/api/posts/{popular['id']}/view/", REMOTE_ADDR=f"10.1.0.{i}")

    results = APIClient().get("/api/posts/reels/?scope=trending").data["results"]

    assert [p["id"] for p in results] == [popular["id"], quiet["id"]]


@pytest.mark.django_db
def test_sharing_is_recorded_and_validated():
    author = _user("share_author", "+237699700010")
    sharer = _user("sharer", "+237699700011")
    post_id = _post_video(author)["id"]
    client = _auth_client(sharer)

    assert client.post(f"/api/posts/{post_id}/share/", {"channel": "WHATSAPP"}, format="json").data == {"share_count": 1}
    assert client.post(f"/api/posts/{post_id}/share/", {"channel": "NOPE"}, format="json").status_code == 400
    assert APIClient().post(f"/api/posts/{post_id}/share/", {"channel": "IN_APP"}, format="json").status_code == 401
    assert ShareEvent.objects.filter(post_id=post_id).count() == 1
    assert APIClient().get(f"/api/posts/{post_id}/reel/").data["share_count"] == 1


@pytest.mark.django_db
def test_linked_listing_gets_a_preview_and_kind_filter():
    owner = _user("reel_owner", "+237699700012")
    listing = _listing(owner)
    with_listing = _post_video(owner, caption="Tour", linked_listing_id=str(listing.id))
    _post_video(owner, caption="General clip")
    client = APIClient()

    detail = client.get(f"/api/posts/{with_listing['id']}/reel/").data
    assert detail["listing_preview"] == {
        "id": str(listing.id), "listing_type": "RENT", "property_type": "HOUSE", "price_xaf": "90000.00",
        "quarter": "Bastos", "cover_url": "https://cdn.example.com/cover.jpg", "is_available": True,
    }
    assert [p["id"] for p in client.get("/api/posts/reels/?kind=rent").data["results"]] == [with_listing["id"]]
    assert client.get("/api/posts/reels/?kind=sale").data["results"] == []
    assert len(client.get("/api/posts/reels/?kind=general").data["results"]) == 1
    assert [p["id"] for p in client.get(f"/api/posts/reels/?listing={listing.id}").data["results"]] == [with_listing["id"]]
    assert client.get("/api/posts/reels/?listing=not-a-uuid").data["results"] == []
    assert uuid.UUID(detail["listing_preview"]["id"]) == listing.id


@pytest.mark.django_db
def test_trending_tags_lists_tags_on_video_posts_only():
    author = _user("tag_author", "+237699700013")
    _post_video(author, tags=["Bastos", "ForRent"])
    _post_video(author, tags=["Bastos"])
    _auth_client(author).post("/api/posts/", {"caption": "photo", "tags": ["PhotoOnly"], "media_urls": [PHOTO]}, format="json")

    tags = APIClient().get("/api/posts/trending-tags/").data

    assert tags[0] == {"name": "Bastos", "count": 2}
    assert {t["name"] for t in tags} == {"Bastos", "ForRent"}


@pytest.mark.django_db
def test_a_video_can_only_be_linked_to_a_property_its_author_listed():
    owner = _user("link_owner", "+237699700020")
    stranger = _user("link_stranger", "+237699700021")
    listing = _listing(owner)
    payload = {"caption": "Tour", "post_type": "REEL", "media_urls": [VIDEO]}

    other = _auth_client(stranger).post("/api/posts/", {**payload, "linked_listing_id": str(listing.id)}, format="json")
    missing = _auth_client(stranger).post("/api/posts/", {**payload, "linked_listing_id": str(uuid.uuid4())}, format="json")
    own = _auth_client(owner).post("/api/posts/", {**payload, "linked_listing_id": str(listing.id)}, format="json")

    assert other.status_code == 400 and "linked_listing_id" in other.data
    assert missing.status_code == 400 and "linked_listing_id" in missing.data
    assert own.status_code == 201
    assert not Post.objects.filter(author=stranger).exists()


@pytest.mark.django_db
def test_media_must_be_hosted_by_oaziland():
    author = _user("hotlink_author", "+237699700022")

    response = _auth_client(author).post(
        "/api/posts/", {"caption": "x", "post_type": "REEL", "media_urls": ["https://cdn.example.com/huge.mp4"]}, format="json",
    )

    assert response.status_code == 400 and "media_urls" in response.data
    assert not Post.objects.filter(author=author).exists()


@pytest.mark.django_db
def test_a_video_can_be_reported_once_and_not_by_its_author():
    author = _user("report_author", "+237699700023")
    viewer = _user("report_viewer", "+237699700024")
    post_id = _post_video(author)["id"]
    body = {"target_post": post_id, "reason": "INAPPROPRIATE_CONTENT", "notes": "not ok"}

    assert _auth_client(viewer).post("/api/content-reports/", body, format="json").status_code == 201
    assert _auth_client(viewer).post("/api/content-reports/", body, format="json").status_code == 400
    assert _auth_client(author).post("/api/content-reports/", body, format="json").status_code == 400

@pytest.mark.django_db
def test_the_same_viewer_counts_once_per_clip():
    author = _user("dedupe_author", "+237699700030")
    viewer = _user("dedupe_viewer", "+237699700031")
    post_id = _post_video(author)["id"]

    for _ in range(3):
        assert _auth_client(viewer).post(f"/api/posts/{post_id}/view/").status_code == 200
        APIClient().post(f"/api/posts/{post_id}/view/", REMOTE_ADDR="10.2.0.1")

    assert Post.objects.get(id=post_id).view_count == 2


@pytest.mark.django_db
def test_poster_role_follows_the_account_type():
    from decimal import Decimal
    from identity.models import AgencyProfile, AgentProfile

    owner = _user("role_owner", "+237699700032")
    independent = _user("role_independent", "+237699700033")
    agency_user = _user("role_agency", "+237699700034")
    employed = _user("role_employed", "+237699700035")
    AgentProfile.objects.create(user=independent, agent_commission_percent=Decimal("10"))
    agency = AgencyProfile.objects.create(user=agency_user, registration_number="RC-ROLE-1", agency_commission_percent=Decimal("20"))
    AgentProfile.objects.create(user=employed, agency=agency, agent_commission_percent=Decimal("10"))

    roles = {u.username: _post_video(u)["poster_role"] for u in (owner, independent, agency_user, employed)}

    assert roles == {
        "role_owner": "LANDLORD", "role_independent": "INDEPENDENT_AGENT",
        "role_agency": "AGENCY_AGENT", "role_employed": "AGENCY_AGENT",
    }


@pytest.mark.django_db
def test_comments_carry_the_commenters_avatar():
    author = _user("avatar_author", "+237699700093")
    commenter = _user("avatar_commenter", "+237699700094")
    commenter.profile_image_url = "https://cdn.example.com/me.jpg"
    commenter.save(update_fields=["profile_image_url"])
    post_id = _post_video(author)["id"]
    assert _auth_client(commenter).post("/api/comments/", {"post": post_id, "text": "Hi"}, format="json").status_code == 201

    [comment] = APIClient().get(f"/api/posts/{post_id}/comments/").data
    assert comment["author_avatar"] == "https://cdn.example.com/me.jpg"


@pytest.mark.django_db
def test_comments_are_moderated():
    from trust_safety.models import ContentReport

    author = _user("cmt_author", "+237699700036")
    commenter = _user("cmt_commenter", "+237699700037")
    post_id = _post_video(author)["id"]
    client = _auth_client(commenter)

    clean = client.post("/api/comments/", {"post": post_id, "text": "Nice place"}, format="json")
    blocked = client.post("/api/comments/", {"post": post_id, "text": "this is a badword"}, format="json")
    flagged = client.post("/api/comments/", {"post": post_id, "text": "reviewtest please"}, format="json")

    assert clean.status_code == 201
    assert blocked.status_code == 400 and "text" in blocked.data
    assert flagged.status_code == 201
    assert [c["text"] for c in APIClient().get(f"/api/posts/{post_id}/comments/").data] == ["Nice place", "reviewtest please"]
    report = ContentReport.objects.get(target_kind="comment", target_object_id=str(flagged.data["id"]))
    assert report.reported_by.is_platform_account and report.status == "OPEN"
    assert ContentReport.objects.count() == 1

@pytest.mark.django_db
def test_only_the_author_sees_video_analytics_and_who_liked():
    author = _user("ana_author", "+237699700041")
    fan = _user("ana_fan", "+237699700042")
    other = _user("ana_other", "+237699700043")
    post_id = _post_video(author)["id"]
    _auth_client(fan).post(f"/api/posts/{post_id}/react/", {"emoji": "LOVE"}, format="json")
    _auth_client(fan).post(f"/api/posts/{post_id}/share/", {"channel": "WHATSAPP"}, format="json")
    _auth_client(fan).post(f"/api/posts/{post_id}/save/")
    _auth_client(fan).post(f"/api/comments/", {"post": post_id, "text": "Nice"}, format="json")
    _auth_client(other).post(f"/api/posts/{post_id}/view/")
    Follow.objects.create(follower=author, followee=fan)

    mine = _auth_client(author)
    stats = mine.get(f"/api/posts/{post_id}/analytics/").data
    assert (stats["views"], stats["likes"], stats["comments"], stats["shares"], stats["saves"]) == (1, 1, 1, 1, 1)
    assert stats["shares_by_channel"] == {"WHATSAPP": 1} and stats["engagement_rate"] == 400.0
    assert len(stats["likes_by_day"]) == 14 and stats["likes_by_day"][-1]["count"] == 1

    [liker] = mine.get(f"/api/posts/{post_id}/likers/").data["results"]
    assert liker["id"] == str(fan.id) and liker["emoji"] == "LOVE" and liker["is_following"] is True

    for path in ("analytics", "likers"):
        assert _auth_client(fan).get(f"/api/posts/{post_id}/{path}/").status_code == 403
        assert APIClient().get(f"/api/posts/{post_id}/{path}/").status_code == 401


@pytest.mark.django_db
def test_creator_insights_and_audience_lists():
    creator = _user("ins_creator", "+237699700051")
    fan = _user("ins_fan", "+237699700052")
    post_id = _post_video(creator)["id"]
    _post_video(creator, caption="Second")
    Follow.objects.create(follower=fan, followee=creator)
    Follow.objects.create(follower=creator, followee=fan)
    _auth_client(fan).post(f"/api/posts/{post_id}/react/", {"emoji": "LOVE"}, format="json")

    client = _auth_client(creator)
    insights = client.get("/api/posts/insights/").data
    assert insights["video_count"] == 2 and insights["likes"] == 1
    assert insights["follower_count"] == 1 and insights["new_followers_30d"] == 1
    assert insights["followers_by_day"][-1]["count"] == 1
    assert insights["top_videos"][0]["video_url"] == VIDEO

    [follower] = client.get("/api/posts/audience/").data["results"]
    assert follower["id"] == str(fan.id) and follower["is_following"] is True and follower["follows_me"] is True
    [followed] = client.get("/api/posts/audience/?type=following").data["results"]
    assert followed["id"] == str(fan.id)
    assert APIClient().get("/api/posts/audience/").status_code == 401
    assert APIClient().get("/api/posts/insights/").status_code == 401

@pytest.mark.django_db
def test_analytics_charts_follow_the_viewers_timezone():
    import datetime
    from zoneinfo import ZoneInfo
    from django.utils import timezone
    from social.models import Reaction

    author = _user("tz_author", "+237699700061")
    fan = _user("tz_fan", "+237699700062")
    post_id = _post_video(author)["id"]
    _auth_client(fan).post(f"/api/posts/{post_id}/react/", {"emoji": "LOVE"}, format="json")

    # 23:30 on the evening before "today" in UTC is already "today" in Auckland (UTC+12/13) but not in UTC.
    utc_today = timezone.now().date()
    late = datetime.datetime.combine(utc_today - datetime.timedelta(days=1), datetime.time(23, 30), tzinfo=datetime.timezone.utc)
    Reaction.objects.filter(post_id=post_id).update(created_at=late)

    client = _auth_client(author)
    utc_days = {d["date"]: d["count"] for d in client.get(f"/api/posts/{post_id}/analytics/?tz=UTC").data["likes_by_day"]}
    nz_days = {d["date"]: d["count"] for d in client.get(f"/api/posts/{post_id}/analytics/?tz=Pacific/Auckland").data["likes_by_day"]}
    nz_late = late.astimezone(ZoneInfo("Pacific/Auckland")).date().isoformat()
    assert utc_days[(utc_today - datetime.timedelta(days=1)).isoformat()] == 1
    assert nz_days[nz_late] == 1 and nz_late != (utc_today - datetime.timedelta(days=1)).isoformat()

    junk = client.get(f"/api/posts/{post_id}/analytics/?tz=Not/AZone")
    assert junk.status_code == 200 and len(junk.data["likes_by_day"]) == 14

def _make_clip(path, ffmpeg):
    import subprocess
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        ffmpeg, "-y", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10:duration=2",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-shortest", str(path),
    ], check=True)


def _grey_frame(ffmpeg, video, out):
    import subprocess
    from PIL import Image
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-i", str(video), "-frames:v", "1", str(out)], check=True)
    return Image.open(out).convert("L")


def _mean(image, box):
    from PIL import ImageStat
    return ImageStat.Stat(image.crop(box)).mean[0]


@pytest.fixture
def ffmpeg_exe():
    from social.video_download import DownloadUnavailable, ffmpeg_binary
    try:
        return ffmpeg_binary()
    except DownloadUnavailable:
        pytest.skip("ffmpeg is not available here")


@pytest.mark.django_db
def test_downloaded_video_carries_the_watermark_and_the_creators_info(settings, tmp_path, ffmpeg_exe):
    import subprocess
    settings.MEDIA_ROOT = tmp_path / "media"
    settings.VIDEO_DOWNLOAD_DIR = str(tmp_path / "downloads")
    _make_clip(tmp_path / "media" / "clips" / "tour.mp4", ffmpeg_exe)

    author = _user("dl_author", "+237699700071")
    viewer = _user("dl_viewer", "+237699700072")
    post_id = _post_video(author)["id"]

    assert APIClient().post(f"/api/posts/{post_id}/download/").status_code == 401

    client = _auth_client(viewer)
    link = client.post(f"/api/posts/{post_id}/download/")
    assert link.status_code == 200
    assert link.data["filename"] == f"oaziland-dl_author-{post_id[:8]}.mp4"

    # The link works without a login (it is what the browser or phone opens), and downloads as a file.
    response = APIClient().get(link.data["url"].replace(settings.BACKEND_BASE_URL, ""))
    assert response.status_code == 200
    assert response["Content-Type"] == "video/mp4" and "attachment" in response["Content-Disposition"]
    out = tmp_path / "downloaded.mp4"
    out.write_bytes(b"".join(response.streaming_content))

    original = _grey_frame(ffmpeg_exe, tmp_path / "media" / "clips" / "tour.mp4", tmp_path / "a.png")
    marked = _grey_frame(ffmpeg_exe, out, tmp_path / "b.png")
    assert marked.size == original.size == (320, 240)
    caption_box = (0, 150, 170, 220)
    assert _mean(original, caption_box) - _mean(marked, caption_box) > 8  # the dark caption box is burned in
    clear_corner = (0, 0, 100, 60)
    assert abs(_mean(original, clear_corner) - _mean(marked, clear_corner)) < 8  # the rest of the picture is untouched

    report = subprocess.run([ffmpeg_exe, "-hide_banner", "-i", str(out)], capture_output=True, text=True).stderr
    assert "Downloaded from Oaziland. Creator: @dl_author" in report and f"/videos/{post_id}" in report

    # A second download reuses the cached copy instead of encoding again.
    client.post(f"/api/posts/{post_id}/download/")
    assert len(list((tmp_path / "downloads").glob("*.mp4"))) == 1


@pytest.mark.django_db
def test_download_links_are_per_video_and_need_a_video(settings, tmp_path, ffmpeg_exe):
    settings.MEDIA_ROOT = tmp_path / "media"
    settings.VIDEO_DOWNLOAD_DIR = str(tmp_path / "downloads")
    _make_clip(tmp_path / "media" / "clips" / "tour.mp4", ffmpeg_exe)
    author = _user("dl2_author", "+237699700073")
    viewer = _user("dl2_viewer", "+237699700074")
    first, second = _post_video(author)["id"], _post_video(author, caption="Other")["id"]
    client = _auth_client(viewer)

    url = client.post(f"/api/posts/{first}/download/").data["url"].replace(settings.BACKEND_BASE_URL, "")
    token = url.split("token=")[1]
    assert APIClient().get(f"/api/posts/{first}/download-file/").status_code == 403
    assert APIClient().get(f"/api/posts/{first}/download-file/?token=garbage").status_code == 403
    assert APIClient().get(f"/api/posts/{second}/download-file/?token={token}").status_code == 403

    photo = _auth_client(author).post("/api/posts/", {"caption": "photo", "media_urls": [PHOTO]}, format="json").data["id"]
    assert client.post(f"/api/posts/{photo}/download/").status_code == 400


@pytest.mark.django_db
def test_download_is_refused_cleanly_when_the_file_is_missing(settings, tmp_path):
    settings.MEDIA_ROOT = tmp_path / "media"
    settings.VIDEO_DOWNLOAD_DIR = str(tmp_path / "downloads")
    author = _user("dl3_author", "+237699700075")
    post_id = _post_video(author)["id"]
    assert _auth_client(author).post(f"/api/posts/{post_id}/download/").status_code == 503