"""Exchange the backend's workload certificate for renewable AWS credentials."""

from dataclasses import dataclass, field
from datetime import datetime, timezone
from http.client import HTTPSConnection, HTTPException
import json
import os
import re
import ssl
import stat
import sys


CERTIFICATE_PATH = "/run/cp317-aws/certificate.pem"
PRIVATE_KEY_PATH = "/run/cp317-aws/private-key.pem"
REQUEST_TIMEOUT_SECONDS = 10
MAX_RESPONSE_BYTES = 65536
_ENDPOINT = re.compile(r"[a-zA-Z0-9]{1,63}\.credentials\.iot\.us-east-2\.amazonaws\.com")
_ROLE_ALIAS = re.compile(r"[a-zA-Z0-9_=,@-]{1,128}")
_EXPIRATION = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})")


class CredentialProcessError(Exception):
    """An operator-safe failure containing no remote response or secret values."""


@dataclass(frozen=True)
class CredentialConfiguration:
    endpoint: str
    role_alias: str
    ssl_context: ssl.SSLContext = field(repr=False)


def _check_file(path, *, private=False):
    try:
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as source:
            info = os.fstat(source.fileno())
            if (
                not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= 65536
                or info.st_uid not in (0, os.geteuid())
                or info.st_mode & (0o077 if private else 0o022)
            ):
                raise ValueError
            if not source.read(1):
                raise ValueError
    except (OSError, ValueError, TypeError):
        raise CredentialProcessError("AWS workload certificate files must be readable, regular and securely permissioned.") from None


def validate_configuration(environ=None, *, certificate_path=CERTIFICATE_PATH, private_key_path=PRIVATE_KEY_PATH):
    """Validate the fixed runtime configuration and TLS material without a network call."""
    environ = os.environ if environ is None else environ
    endpoint = environ.get("AWS_IOT_CREDENTIAL_ENDPOINT", "")
    role_alias = environ.get("AWS_IOT_ROLE_ALIAS", "")
    if not isinstance(endpoint, str) or not _ENDPOINT.fullmatch(endpoint):
        raise CredentialProcessError("AWS_IOT_CREDENTIAL_ENDPOINT must be the IoT credential endpoint in us-east-2.")
    if not isinstance(role_alias, str) or not _ROLE_ALIAS.fullmatch(role_alias):
        raise CredentialProcessError("AWS_IOT_ROLE_ALIAS must be a valid role alias of 1–128 ASCII characters.")
    _check_file(certificate_path)
    _check_file(private_key_path, private=True)
    try:
        context = ssl.create_default_context()
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        # An encrypted or mismatched key must fail rather than prompt on stdin.
        context.load_cert_chain(certificate_path, private_key_path, password=lambda: b"")
    except (OSError, ValueError, TypeError):
        raise CredentialProcessError("AWS workload certificate and private key could not be loaded.") from None
    return CredentialConfiguration(endpoint, role_alias, context)


def _credential_output(body):
    try:
        payload = json.loads(body)
        credentials = payload["credentials"]
        if not isinstance(credentials, dict):
            raise ValueError
        output = {"Version": 1}
        for remote, local in (
            ("accessKeyId", "AccessKeyId"),
            ("secretAccessKey", "SecretAccessKey"),
            ("sessionToken", "SessionToken"),
        ):
            value = credentials[remote]
            if not isinstance(value, str) or not value or not all("!" <= character <= "~" for character in value):
                raise ValueError
            output[local] = value
        expiration = credentials["expiration"]
        if not isinstance(expiration, str) or not _EXPIRATION.fullmatch(expiration):
            raise ValueError
        expires = datetime.fromisoformat(expiration.replace("Z", "+00:00"))
        if expires <= datetime.now(timezone.utc):
            raise ValueError
        output["Expiration"] = expires.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        return output
    except (ValueError, TypeError, KeyError, UnicodeError, OverflowError, RecursionError):
        raise CredentialProcessError("AWS workload credential response was invalid or expired.") from None


def get_credentials(configuration=None):
    configuration = validate_configuration() if configuration is None else configuration
    connection = HTTPSConnection(
        configuration.endpoint, port=443,
        context=configuration.ssl_context, timeout=REQUEST_TIMEOUT_SECONDS,
    )
    try:
        connection.request("GET", f"/role-aliases/{configuration.role_alias}/credentials", headers={"Accept": "application/json"})
        response = connection.getresponse()
        if response.status != 200:
            raise CredentialProcessError("AWS workload credential request was rejected.")
        body = response.read(MAX_RESPONSE_BYTES + 1)
        if len(body) > MAX_RESPONSE_BYTES:
            raise CredentialProcessError("AWS workload credential response exceeded the size limit.")
        return _credential_output(body)
    except (OSError, HTTPException):
        raise CredentialProcessError("AWS workload credential service could not be reached securely.") from None
    finally:
        connection.close()


def main(argv=None):
    try:
        arguments = sys.argv[1:] if argv is None else argv
        if arguments:
            raise CredentialProcessError("AWS workload credential process does not accept command-line arguments.")
        output = get_credentials()
    except CredentialProcessError as error:
        print(str(error), file=sys.stderr)
        return 1
    except Exception:
        # SDKs can log stderr, so even unexpected failures must not expose details.
        print("AWS workload credential process failed.", file=sys.stderr)
        return 1
    print(json.dumps(output))
    return 0


if __name__ == "__main__":
    sys.exit(main())
