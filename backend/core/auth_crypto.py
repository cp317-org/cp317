import base64
import os
import struct
from functools import lru_cache

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.conf import settings

_NONCE_LEN = 12
_KEK_LEN = 32
_DEK_LEN = 32
_WRAP_AAD = b"dek-wrap"
_WRAPPED_DEK_LEN = _NONCE_LEN + _DEK_LEN + 16
_ENVELOPE_OVERHEAD = 4 + _WRAPPED_DEK_LEN + _NONCE_LEN + 16
_MAX_PLAINTEXT_BYTES = 16_384


class KeyStorageError(ValueError):
    """A configuration or envelope failure that never exposes key material."""

    def __init__(self):
        super().__init__("API key storage is unavailable. Please try again later.")


def validate_local_kek(value: str) -> bytes:
    """Validate configuration without reading settings or caching a secret."""
    if not isinstance(value, str) or len(value.strip()) != 44:
        raise KeyStorageError()
    try:
        kek = base64.b64decode(value.strip().encode("ascii"), altchars=b"-_", validate=True)
    except (ValueError, UnicodeError) as exc:
        raise KeyStorageError() from exc
    if len(kek) != _KEK_LEN:
        raise KeyStorageError()
    return kek


@lru_cache(maxsize=1)
def _kek() -> bytes:
    return validate_local_kek(settings.LOCAL_KEK_B64)


def _wrap_dek(dek: bytes) -> bytes:
    nonce = os.urandom(_NONCE_LEN)
    return nonce + AESGCM(_kek()).encrypt(nonce, dek, _WRAP_AAD)


def _unwrap_dek(wrapped: bytes) -> bytes:
    return AESGCM(_kek()).decrypt(wrapped[:_NONCE_LEN], wrapped[_NONCE_LEN:], _WRAP_AAD)


def build_aad(user_id: int, key_id) -> bytes:
    return f"user:{user_id}:key:{key_id}".encode("utf-8")


def encrypt_api_key(plaintext: str, aad: bytes) -> bytes:
    if not isinstance(plaintext, str) or len(plaintext) > _MAX_PLAINTEXT_BYTES:
        raise KeyStorageError()
    try:
        encoded = plaintext.encode("utf-8")
        if len(encoded) > _MAX_PLAINTEXT_BYTES:
            raise KeyStorageError()
        dek = os.urandom(_DEK_LEN)
        wrapped_dek = _wrap_dek(dek)
        nonce = os.urandom(_NONCE_LEN)
        ct = AESGCM(dek).encrypt(nonce, encoded, aad)
        return struct.pack(">I", len(wrapped_dek)) + wrapped_dek + nonce + ct
    except (ValueError, TypeError) as exc:
        raise KeyStorageError() from exc


def decrypt_api_key(ciphertext: bytes, aad: bytes) -> str:
    if not isinstance(ciphertext, (bytes, bytearray, memoryview)) or not (
        _ENVELOPE_OVERHEAD <= len(ciphertext) <= _ENVELOPE_OVERHEAD + _MAX_PLAINTEXT_BYTES
    ):
        raise KeyStorageError()
    blob = bytes(ciphertext)
    (dek_len,) = struct.unpack(">I", blob[:4])
    if dek_len != _WRAPPED_DEK_LEN:
        raise KeyStorageError()
    wrapped_dek = blob[4 : 4 + dek_len]
    nonce = blob[4 + dek_len : 4 + dek_len + _NONCE_LEN]
    ct = blob[4 + dek_len + _NONCE_LEN :]
    try:
        dek = _unwrap_dek(wrapped_dek)
        return AESGCM(dek).decrypt(nonce, ct, aad).decode("utf-8")
    except (InvalidTag, ValueError, TypeError) as exc:
        raise KeyStorageError() from exc
