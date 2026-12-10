"""
social.video_download — a downloaded video is never the raw file: ffmpeg burns the Oaziland watermark into every
frame, together with the name of the creator it came from, so a clip that leaves the platform still says where it
was made and by whom. The file's metadata carries the same information plus the link back to the video.

The watermarked copy depends only on the video and its creator, so it is made once and cached on disk (outside the
publicly served MEDIA_ROOT) and reused for every later download.
"""
import hashlib
import logging
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.parse import unquote, urlparse

from django.conf import settings
from django.core import signing

logger = logging.getLogger(__name__)

# Bump when the look of the watermark changes, so cached copies are regenerated.
WATERMARK_VERSION = "2"
CACHE_MAX_AGE_SECONDS = 7 * 24 * 3600
TOKEN_SALT = "social.video-download"
TOKEN_MAX_AGE_SECONDS = 10 * 60
BRAND = "Oaziland"


class NoVideoError(Exception):
    """The post has no video file."""


class DownloadUnavailable(Exception):
    """The watermarked copy could not be produced (no ffmpeg, an unreadable file, or ffmpeg failed)."""


def _display_name(author) -> str:
    return author.full_name or author.username


def ffmpeg_binary() -> str:
    configured = getattr(settings, "FFMPEG_BINARY", "")
    if configured:
        return configured
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:  # not installed, or its binary is missing for this platform
        pass
    found = shutil.which("ffmpeg")
    if found:
        return found
    raise DownloadUnavailable("ffmpeg is not available on this server.")


def _video_url(post) -> str:
    for media in post.media.all():
        if media.media_type == "VIDEO":
            return media.file_url
    raise NoVideoError("This post has no video.")


def _source_for(url: str) -> str:
    """What ffmpeg reads: the file on disk for videos this server stores, the URL for Cloudinary ones. Anything
    else is refused, so a download can never be used to make the server fetch an arbitrary address."""
    from uploads.services import is_platform_media_url

    if not is_platform_media_url(url):
        raise DownloadUnavailable("This video is not stored on Oaziland.")
    parsed = urlparse(url)
    backend = urlparse(settings.BACKEND_BASE_URL)
    prefix = "/" + settings.MEDIA_URL.strip("/") + "/"
    if parsed.netloc == backend.netloc and parsed.path.startswith(prefix):
        root = Path(settings.MEDIA_ROOT).resolve()
        path = (root / unquote(parsed.path[len(prefix):])).resolve()
        if root not in path.parents or not path.is_file():
            raise DownloadUnavailable("The video file could not be found.")
        return str(path)
    return url


def _run(args: list[str], timeout: int) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, errors="replace")
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise DownloadUnavailable(f"ffmpeg could not run: {exc}") from exc


def probe_dimensions(ffmpeg: str, source: str) -> tuple[int, int]:
    """The size of the frames as they are played (a phone video stored sideways with a rotation flag counts
    as upright), read from ffmpeg's own report."""
    report = _run([ffmpeg, "-hide_banner", "-i", source], timeout=60).stderr
    match = re.search(r"Video:.*?\b(\d{2,5})x(\d{2,5})\b", report)
    if not match:
        raise DownloadUnavailable("The video's size could not be read.")
    width, height = int(match.group(1)), int(match.group(2))
    rotation = re.search(r"rotat\w*\s*(?:of|:)\s*(-?\d+(?:\.\d+)?)", report)
    if rotation and round(abs(float(rotation.group(1)))) % 180 == 90:
        width, height = height, width
    return width, height


def _font(size: int, bold: bool):
    from PIL import ImageFont

    names = ["DejaVuSans-Bold.ttf", "DejaVuSans.ttf"] if bold else ["DejaVuSans.ttf"]
    folders = ["/usr/share/fonts/truetype/dejavu", "C:/Windows/Fonts", "/Library/Fonts", "/System/Library/Fonts/Supplemental"]
    windows = ["segoeuib.ttf", "arialbd.ttf"] if bold else ["segoeui.ttf", "arial.ttf"]
    for folder in folders:
        for name in [*names, *windows]:
            try:
                return ImageFont.truetype(str(Path(folder) / name), size)
            except OSError:
                continue
    return ImageFont.load_default(size)


def _brand_logo():
    from PIL import Image

    for candidate in (
        Path(__file__).resolve().parent / "assets" / "logo.png",
        Path(settings.BASE_DIR).parent / "web" / "public" / "logo.png",
    ):
        if candidate.is_file():
            try:
                return Image.open(candidate).convert("RGBA")
            except OSError:
                continue
    return None


def build_watermark(path: Path, *, width: int, height: int, username: str, name: str) -> None:
    """A transparent frame-sized PNG: TikTok-style bottom-left pill with the Oaziland logo, brand, @username, and
    site URL, plus a compact logo + brand mark at the top right."""
    from PIL import Image, ImageDraw

    unit = max(14, round(min(width, height) * 0.036))
    host = urlparse(settings.WEB_BASE_URL).netloc or BRAND.lower()
    creator = f"@{username}" if name == username else f"@{username} · {name}"

    image = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    logo = _brand_logo()

    lines = [(BRAND, _font(round(unit * 1.25), True), 255), (creator, _font(unit, True), 245), (host, _font(round(unit * 0.78), False), 205)]
    pad = round(unit * 0.7)
    gap = round(unit * 0.25)
    sizes = [draw.textbbox((0, 0), text, font=font)[2:] for text, font, _ in lines]
    text_w = max(w for w, _ in sizes)
    text_h = sum(h for _, h in sizes) + gap * (len(lines) - 1)

    logo_size = round(unit * 2.6) if logo is not None else 0
    logo_gap = round(unit * 0.65) if logo is not None else 0
    box_w = min(width - 2 * pad, text_w + logo_size + logo_gap + 2 * pad)
    box_h = max(text_h, logo_size) + 2 * pad
    left, top = pad, height - box_h - pad * 2
    draw.rounded_rectangle((left, top, left + box_w, top + box_h), radius=pad, fill=(10, 15, 30, 145))

    if logo is not None:
        badge_logo = logo.resize((logo_size, logo_size), Image.Resampling.LANCZOS)
        image.alpha_composite(badge_logo, (left + pad, top + (box_h - logo_size) // 2))

    y = top + (box_h - text_h) // 2
    text_x = left + pad + logo_size + logo_gap
    for (text, font, alpha), (_, h) in zip(lines, sizes):
        draw.text((text_x, y), text, font=font, fill=(255, 255, 255, alpha))
        y += h + gap

    mark_font = _font(round(unit * 1.15), True)
    mark_w, mark_h = draw.textbbox((0, 0), BRAND, font=mark_font)[2:]
    top_logo_size = round(unit * 1.55) if logo is not None else 0
    top_gap = round(unit * 0.35) if logo is not None else 0
    total_top_w = top_logo_size + top_gap + mark_w
    mx = width - total_top_w - pad * 2
    my = pad * 2
    if logo is not None:
        top_logo = logo.resize((top_logo_size, top_logo_size), Image.Resampling.LANCZOS)
        top_logo.putalpha(top_logo.getchannel("A").point(lambda a: round(a * 0.85)))
        image.alpha_composite(top_logo, (mx, my + max(0, (mark_h - top_logo_size) // 2)))
    tx = mx + top_logo_size + top_gap
    draw.text((tx + 2, my + 2), BRAND, font=mark_font, fill=(0, 0, 0, 120))
    draw.text((tx, my), BRAND, font=mark_font, fill=(255, 255, 255, 210))
    image.save(path, "PNG")


def _prune(cache_dir: Path) -> None:
    cutoff = time.time() - CACHE_MAX_AGE_SECONDS
    for old in cache_dir.glob("*.mp4"):
        try:
            if old.stat().st_mtime < cutoff:
                old.unlink()
        except OSError:
            pass


def prepare_watermarked(post) -> Path:
    """The watermarked MP4 of this post's video, made now if there is no cached copy. Raises NoVideoError when
    the post has no video and DownloadUnavailable when it cannot be produced."""
    url = _video_url(post)
    author = post.author
    name = _display_name(author)
    link = f"{settings.WEB_BASE_URL}/videos/{post.pk}"

    cache_dir = Path(settings.VIDEO_DOWNLOAD_DIR)
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha1(f"{WATERMARK_VERSION}|{url}|{author.username}|{name}|{settings.WEB_BASE_URL}".encode()).hexdigest()[:12]
    target = cache_dir / f"{post.pk}-{key}.mp4"
    if target.is_file():
        os.utime(target)
        return target

    source = _source_for(url)
    try:
        ffmpeg = ffmpeg_binary()
    except DownloadUnavailable:
        if settings.DEBUG and os.path.isfile(source):
            return Path(source)
        raise
    width, height = probe_dimensions(ffmpeg, source)
    width, height = width - width % 2, height - height % 2  # H.264 needs even sizes

    fd, tmp_video = tempfile.mkstemp(dir=cache_dir, suffix=".part.mp4")
    os.close(fd)
    fd, tmp_png = tempfile.mkstemp(dir=cache_dir, suffix=".png")
    os.close(fd)
    try:
        build_watermark(Path(tmp_png), width=width, height=height, username=author.username, name=name)
        result = _run([
            ffmpeg, "-hide_banner", "-loglevel", "error", "-y", "-i", source, "-i", tmp_png,
            "-filter_complex", f"[0:v]scale={width}:{height}[v];[v][1:v]overlay=0:0:format=auto,format=yuv420p[out]",
            "-map", "[out]", "-map", "0:a?",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-b:a", "128k",
            # The source's own metadata (a phone's location, for one) is dropped; ours says where this came from.
            "-map_metadata", "-1",
            "-metadata", f"title=Oaziland video by @{author.username}",
            "-metadata", f"artist={name}",
            "-metadata", f"comment=Downloaded from Oaziland. Creator: @{author.username}. Original: {link}",
            "-movflags", "+faststart", tmp_video,
        ], timeout=getattr(settings, "VIDEO_DOWNLOAD_TIMEOUT_SECONDS", 540))
        if result.returncode != 0 or os.path.getsize(tmp_video) == 0:
            logger.error("ffmpeg failed for post %s: %s", post.pk, result.stderr[-1000:])
            raise DownloadUnavailable("The video could not be prepared.")
        os.replace(tmp_video, target)
    finally:
        for leftover in (tmp_video, tmp_png):
            try:
                os.unlink(leftover)
            except OSError:
                pass
    _prune(cache_dir)
    return target


def download_filename(post) -> str:
    username = re.sub(r"[^A-Za-z0-9_.-]", "", post.author.username) or "creator"
    return f"oaziland-{username}-{str(post.pk)[:8]}.mp4"


def make_download_token(post_id, user_id) -> str:
    return signing.dumps({"p": str(post_id), "u": str(user_id)}, salt=TOKEN_SALT)


def read_download_token(token: str, post_id) -> bool:
    """True when the token is genuine, fresh, and was issued for this very video."""
    try:
        data = signing.loads(token, salt=TOKEN_SALT, max_age=TOKEN_MAX_AGE_SECONDS)
    except signing.BadSignature:
        return False
    return data.get("p") == str(post_id)
