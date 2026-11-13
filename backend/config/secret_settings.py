"""Resolve the encryption key from one runtime source without exposing it."""

import os
import stat

from django.core.exceptions import ImproperlyConfigured


_MAX_SECRET_BYTES = 4096
_CONFIG_ERROR = "Configure API key encryption using one valid environment or secret-file source."


def load_local_kek(environ=None):
    environ = os.environ if environ is None else environ
    value = environ.get("LOCAL_KEK_B64", "").strip()
    path = environ.get("LOCAL_KEK_B64_FILE", "").strip()
    if value and path:
        raise ImproperlyConfigured(_CONFIG_ERROR)
    if not path:
        return value
    try:
        # Nonblocking/no-follow keeps a bad FIFO or symlink from hanging startup.
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW), "rb") as source:
            if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
                raise ValueError
            content = source.read(_MAX_SECRET_BYTES + 1)
        if len(content) > _MAX_SECRET_BYTES:
            raise ValueError
        value = content.decode("utf-8").strip()
        if not value:
            raise ValueError
        return value
    except (OSError, UnicodeError, ValueError):
        raise ImproperlyConfigured(_CONFIG_ERROR) from None
