import base64
import os
import struct
from functools import lru_cache

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.conf import settings

_NONCE_LEN = 12
_KEK_LEN = 32
_DEK_LEN = 32
_WRAP_AAD = b"dek-wrap"


@lru_cache(maxsize=1)
def _kek() -> bytes:
    kek_b64 = settings.LOCAL_KEK_B64
    if not kek_b64:
        raise ValueError("LOCAL_KEK_B64 is not configured in settings.")
    
    kek = base64.urlsafe_b64decode(kek_b64)
    if len(kek) != _KEK_LEN:
        raise ValueError(f"LOCAL_KEK_B64 must decode to {_KEK_LEN} bytes")
    return kek


def _wrap_dek(dek: bytes) -> bytes:
    nonce = os.urandom(_NONCE_LEN)
    return nonce + AESGCM(_kek()).encrypt(nonce, dek, _WRAP_AAD)


def _unwrap_dek(wrapped: bytes) -> bytes:
    return AESGCM(_kek()).decrypt(wrapped[:_NONCE_LEN], wrapped[_NONCE_LEN:], _WRAP_AAD)


def build_aad(user_id: int, key_id) -> bytes:
    return f"user:{user_id}:key:{key_id}".encode("utf-8")


def encrypt_api_key(plaintext: str, aad: bytes) -> bytes:
    dek = os.urandom(_DEK_LEN)
    wrapped_dek = _wrap_dek(dek)
    nonce = os.urandom(_NONCE_LEN)
    ct = AESGCM(dek).encrypt(nonce, plaintext.encode("utf-8"), aad)
    return struct.pack(">I", len(wrapped_dek)) + wrapped_dek + nonce + ct


def decrypt_api_key(ciphertext: bytes, aad: bytes) -> str:
    blob = bytes(ciphertext)
    (dek_len,) = struct.unpack(">I", blob[:4])
    wrapped_dek = blob[4 : 4 + dek_len]
    nonce = blob[4 + dek_len : 4 + dek_len + _NONCE_LEN]
    ct = blob[4 + dek_len + _NONCE_LEN :]
    dek = _unwrap_dek(wrapped_dek)
    return AESGCM(dek).decrypt(nonce, ct, aad).decode("utf-8")