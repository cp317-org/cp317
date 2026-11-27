import os
import re

from django.conf import settings
from django.http import FileResponse, HttpResponse, StreamingHttpResponse
from rest_framework.exceptions import APIException

from .files import output_path


class VideoFileUnavailable(APIException):
    status_code = 503
    default_detail = "The video file is unavailable. Please try again later."


def open_preview():
    try:
        stream = open(settings.VIDEO_PREVIEW_FILE, "rb")
        try:
            if stream.read(8)[4:] != b"ftyp":
                raise VideoFileUnavailable()
            stream.seek(0)
        except BaseException:
            stream.close()
            raise
        return stream
    except OSError as exc:
        raise VideoFileUnavailable() from exc


class ByteRange:
    def __init__(self, stream, start, length):
        self.stream = stream
        self.stream.seek(start)
        self.length = length

    def __iter__(self):
        remaining = self.length
        while remaining:
            chunk = self.stream.read(min(64 * 1024, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk

    def close(self):
        self.stream.close()


def _range_bounds(value, size):
    match = re.fullmatch(r"bytes=([0-9]{0,19})-([0-9]{0,19})", value, re.IGNORECASE)
    if not match or not any(match.groups()):
        return None
    first, last = match.groups()
    if not first:
        length = int(last)
        return (max(0, size - length), size - 1) if length else None
    start = int(first)
    end = min(int(last), size - 1) if last else size - 1
    return (start, end) if start <= end else None


def playback_response(request, job):
    if job.renderer == "preview":
        stream = open_preview()
    else:
        try:
            stream = output_path(job.pk).open("rb")
        except OSError as exc:
            raise VideoFileUnavailable() from exc
    size = os.fstat(stream.fileno()).st_size
    headers = {"Cache-Control": "private, no-store", "Accept-Ranges": "bytes",
               "Content-Disposition": 'inline; filename="study-video.mp4"'}
    if request.method == "HEAD":
        stream.close()
        return HttpResponse(content_type="video/mp4", headers={**headers, "Content-Length": str(size)})
    requested = request.headers.get("Range", "")
    if not requested.lower().startswith("bytes=") or request.headers.get("If-Range"):
        return FileResponse(stream, content_type="video/mp4", headers=headers)
    bounds = _range_bounds(requested, size)
    if bounds is None:
        stream.close()
        return HttpResponse(status=416, headers={**headers, "Content-Range": f"bytes */{size}"})
    start, end = bounds
    length = end - start + 1
    headers.update({"Content-Length": str(length), "Content-Range": f"bytes {start}-{end}/{size}"})
    return StreamingHttpResponse(ByteRange(stream, start, length), status=206,
                                 content_type="video/mp4", headers=headers)
