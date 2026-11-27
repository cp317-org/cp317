"""Submit one storyboard, poll its project, and retrieve a finished private copy."""

import re
import time
from urllib.parse import urlsplit

import httpx
from django.conf import settings


MOVIES_URL = "https://api.json2video.com/v2/movies"
HTTP_TIMEOUT = httpx.Timeout(15, connect=5)
MAX_VIDEO_BYTES = 64 * 1024 * 1024


class ProviderFailure(Exception):
    """Definitive failure with a message suitable for the student."""


class SubmissionUncertain(ProviderFailure):
    """The POST may have created a billable render."""


class ProviderUnavailable(Exception):
    """The existing project can be checked again without creating another render."""


def _plain_excerpt(value, max_words, max_chars):
    # Scene text is data. Neutralize the provider's expression and voice markup delimiters.
    value = value.translate(str.maketrans({"{": "｛", "}": "｝", "<": "‹", ">": "›"}))
    excerpt = " ".join(value.split()[:max_words])
    if len(excerpt) <= max_chars:
        return excerpt
    cut = excerpt[:max_chars - 1].rsplit(" ", 1)[0]
    return cut + "…"


def shorten_storyboard(storyboard):
    """Budget four short scenes for the provider's one-minute educational plan."""
    return [{"title": _plain_excerpt(scene["title"], 12, 70),
             "text": _plain_excerpt(scene["text"], 18, 110)} for scene in storyboard[:4]]


def movie_payload(storyboard, video_format):
    scenes = []
    for scene in storyboard:
        scenes.append({
            "background-color": "#192c3c",
            "elements": [
                {"type": "text", "style": "006" if video_format == "animation" else "001",
                 "text": scene["title"], "duration": -2, "x": 64, "y": 78, "width": 1152, "height": 170,
                 "settings": {"font-size": "68px", "color": "#ffffff"}},
                {"type": "text", "style": "002" if video_format == "animation" else "001",
                 "text": scene["text"], "duration": -2, "x": 96, "y": 287, "width": 1088, "height": 310,
                 "settings": {"font-size": "44px", "color": "#d4ebe7"}},
                {"type": "voice", "model": "azure", "text": scene["text"]},
            ],
        })
    return {"resolution": "hd", "scenes": scenes}


def _headers():
    key = settings.JSON2VIDEO_API_KEY
    if (not key or not key.isascii() or not key.isprintable() or
            any(character.isspace() for character in key)):
        raise ProviderFailure("The video provider key is missing or invalid.")
    return {"x-api-key": key}


def _check_status(response):
    if response.status_code in (401, 403):
        raise ProviderFailure("The video provider refused access. Check the project’s key and available credits.")
    if response.status_code == 429:
        raise ProviderUnavailable("The video provider is busy.")
    if response.status_code == 408 or response.status_code >= 500:
        raise ProviderUnavailable("The video provider is temporarily unavailable.")
    if not response.is_success:
        raise ProviderFailure("The video provider could not complete this request.")


def _data(response):
    try:
        result = response.json()
    except ValueError:
        result = None
    return result if isinstance(result, dict) else {}


def submit(storyboard, video_format):
    uncertain = "The provider may have accepted this video. Check its render history before starting another."
    try:
        response = httpx.post(MOVIES_URL, headers=_headers(), json=movie_payload(storyboard, video_format),
                              timeout=HTTP_TIMEOUT, follow_redirects=False)
        if response.status_code == 429:
            raise ProviderFailure("The video provider is busy. Please try again later.")
        _check_status(response)
    except (httpx.RequestError, ProviderUnavailable) as exc:
        raise SubmissionUncertain(uncertain) from exc
    result = _data(response)
    project = result.get("project")
    if result.get("success") is not True or not isinstance(project, str) or not re.fullmatch(r"[A-Za-z0-9]{16}", project):
        raise SubmissionUncertain(uncertain)
    return project


def _asset_url(value):
    try:
        url = urlsplit(value) if isinstance(value, str) and value.isascii() and value.isprintable() and " " not in value else None
        if (url and url.scheme == "https" and url.netloc.lower() in {"assets.json2video.com", "assets.json2video.com:443"}
                and url.path.lower().endswith(".mp4") and not url.fragment):
            return value
    except ValueError:
        pass
    raise ProviderFailure("The video provider returned an invalid playback address.")


def poll(project_id):
    try:
        response = httpx.get(MOVIES_URL, headers=_headers(), params={"project": project_id, "format": "simple"},
                             timeout=HTTP_TIMEOUT, follow_redirects=False)
    except httpx.RequestError as exc:
        raise ProviderUnavailable("The video status could not be checked.") from exc
    _check_status(response)
    result = _data(response)
    movie = result.get("movie")
    if result.get("success") is not True or not isinstance(movie, dict) or movie.get("project") != project_id:
        raise ProviderUnavailable("The video provider returned an unreadable status.")
    status = movie.get("status")
    if status in ("pending", "running"):
        return None
    if status == "done" and movie.get("success") is True:
        return _asset_url(movie.get("url"))
    if status == "timeout":
        raise ProviderFailure("The video provider timed out while rendering.")
    raise ProviderFailure("The video provider could not finish rendering this video.")


def validate_mp4(file):
    """Check top-level MP4 boxes, including extended sizes, without decoding media."""
    length = file.seek(0, 2)
    if length > MAX_VIDEO_BYTES:
        raise ProviderFailure("The finished video exceeds the download size limit.")
    file.seek(0)
    seen = set()
    while file.tell() < length:
        start = file.tell()
        header = file.read(8)
        if len(header) != 8:
            break
        size = int.from_bytes(header[:4], "big")
        kind = header[4:]
        if not seen and kind != b"ftyp":
            break
        if size == 1:
            extended = file.read(8)
            if len(extended) != 8:
                break
            size = int.from_bytes(extended, "big")
        elif size == 0:
            size = length - start
        if size < file.tell() - start or start + size > length:
            break
        if start + size > file.tell():
            seen.add(kind)
        file.seek(start + size)
    else:
        if {b"ftyp", b"mdat", b"moov"} <= seen:
            return
    raise ProviderFailure("The video provider returned an incomplete MP4.")


def download(url, dest):
    """Stream to a fresh, seekable binary file. The worker publishes it after validation."""
    url = _asset_url(url)
    total = 0
    deadline = time.monotonic() + 60
    try:
        # This is a public, expiring asset URL. Send the key only to the API origin.
        with httpx.stream("GET", url, timeout=HTTP_TIMEOUT, follow_redirects=False) as response:
            _check_status(response)
            for chunk in response.iter_bytes(64 * 1024):
                total += len(chunk)
                if total > MAX_VIDEO_BYTES:
                    raise ProviderFailure("The finished video exceeds the download size limit.")
                if time.monotonic() > deadline:
                    raise ProviderUnavailable("The finished video could not be downloaded in time.")
                dest.write(chunk)
    except httpx.RequestError as exc:
        raise ProviderUnavailable("The finished video could not be downloaded.") from exc
