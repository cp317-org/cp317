"""Host identity and request boundary for the user's loopback-only Studyspace runtime."""

import ipaddress
import os
import re
import stat
import tempfile
import uuid
from pathlib import Path

from django.conf import settings


def is_local_request(request):
    origin = settings.STUDYSPACE_LOCAL_ORIGIN
    # An explicit IPv4 loopback literal also meets OpenAI's callback contract.
    match = re.fullmatch(r"http://(127\.0\.0\.1:([1-9][0-9]{0,4}))", origin)
    if (not settings.STUDYSPACE_LOCAL_CHATGPT or not settings.DEBUG or not match
            or int(match[2]) > 65535 or request.META.get("HTTP_HOST") != match[1]
            or request.META.get("HTTP_ORIGIN", origin) != origin
            or not settings.STUDYSPACE_LOCAL_STATE_DIR
            or not Path(settings.STUDYSPACE_LOCAL_STATE_DIR).is_absolute()):
        return False
    if any(key.startswith("HTTP_X_FORWARDED_") or key in {"HTTP_FORWARDED", "HTTP_X_REAL_IP"}
           for key in request.META):
        return False
    try:
        return ipaddress.ip_address(request.META.get("REMOTE_ADDR", "")).is_loopback
    except ValueError:
        return False


def host_id():
    directory = Path(settings.STUDYSPACE_LOCAL_STATE_DIR)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Private local state directory required")
    path = directory / "chatgpt-host-id"
    if not path.exists():
        # Install the completed file once. Concurrent processes reuse the winner's UUID.
        with tempfile.NamedTemporaryFile(mode="w", encoding="ascii", dir=directory) as draft:
            draft.write(uuid.uuid4().urn)
            draft.flush()
            try:
                os.link(draft.name, path)
            except FileExistsError:
                pass
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(path, flags), "r", encoding="ascii") as saved:
        info = os.fstat(saved.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError("Private host identifier required")
        value = saved.read(100)
    identifier = uuid.UUID(value)
    if identifier.version != 4 or identifier.urn != value:
        raise ValueError("Invalid host identifier")
    return value
