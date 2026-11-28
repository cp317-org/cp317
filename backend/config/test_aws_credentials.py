from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
import io
import json
import os
from pathlib import Path
import shlex
import ssl
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

from botocore.credentials import ProcessProvider
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from config import aws_credentials as provider


class WorkloadCredentialsTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.certificate = self.directory / "certificate.pem"
        self.key = self.directory / "private-key.pem"
        self.environ = {
            "AWS_IOT_CREDENTIAL_ENDPOINT": "abc123.credentials.iot.us-east-2.amazonaws.com",
            "AWS_IOT_ROLE_ALIAS": "cp317-backend",
        }
        private_key = ec.generate_private_key(ec.SECP256R1())
        subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "workload-test")])
        certificate = (
            x509.CertificateBuilder().subject_name(subject).issuer_name(subject)
            .public_key(private_key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(datetime.now(timezone.utc) - timedelta(days=1))
            .not_valid_after(datetime.now(timezone.utc) + timedelta(days=1))
            .sign(private_key, hashes.SHA256())
        )
        self.certificate.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
        self.key.write_bytes(private_key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        ))
        self.key.chmod(0o600)

    def configuration(self, environ=None):
        return provider.validate_configuration(
            self.environ if environ is None else environ,
            certificate_path=self.certificate, private_key_path=self.key,
        )

    def response(self, **updates):
        credentials = {
            "accessKeyId": "ASIAEXAMPLEONLY000000",
            "secretAccessKey": "test-secret-value",
            "sessionToken": "test-session-token",
            "expiration": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
        }
        credentials.update(updates)
        return json.dumps({"credentials": credentials}).encode()

    def test_offline_validation_keeps_hostname_and_ca_verification_enabled(self):
        with patch.object(provider, "HTTPSConnection") as connection:
            config = self.configuration()
        connection.assert_not_called()
        self.assertEqual(config.endpoint, self.environ["AWS_IOT_CREDENTIAL_ENDPOINT"])
        self.assertTrue(config.ssl_context.check_hostname)
        self.assertEqual(config.ssl_context.verify_mode, ssl.CERT_REQUIRED)
        self.assertGreaterEqual(config.ssl_context.minimum_version, ssl.TLSVersion.TLSv1_2)

    def test_rejects_non_selected_region_and_endpoint_injection(self):
        for endpoint in (
            "", "https://abc.credentials.iot.us-east-2.amazonaws.com", "127.0.0.1",
            "abc.credentials.iot.us-east-1.amazonaws.com", "abc.credentials.iot.us-east-2.amazonaws.com.evil.test",
            "abc.credentials.iot.us-east-2.amazonaws.com:443", "abc.credentials.iot.us-east-2.amazonaws.com/path",
            "abc.credentials.iot.us-east-2.amazonaws.com\n", "a-b.credentials.iot.us-east-2.amazonaws.com",
        ):
            with self.subTest(endpoint=endpoint), self.assertRaises(provider.CredentialProcessError):
                self.configuration({**self.environ, "AWS_IOT_CREDENTIAL_ENDPOINT": endpoint})

    def test_role_alias_allows_only_bounded_ascii_identifier_characters(self):
        self.configuration({**self.environ, "AWS_IOT_ROLE_ALIAS": "alias_1=,@-"})
        for alias in ("", "a" * 129, "../alias", "alias?query", "alias#fragment", "alias\r\nHeader: value", "alias name", "réseau"):
            with self.subTest(alias=alias), self.assertRaises(provider.CredentialProcessError):
                self.configuration({**self.environ, "AWS_IOT_ROLE_ALIAS": alias})

    def test_rejects_public_private_key_permissions(self):
        self.key.chmod(0o640)
        with self.assertRaises(provider.CredentialProcessError):
            self.configuration()

    def test_rejects_missing_symlink_and_nonregular_key_without_blocking(self):
        self.key.unlink()
        with self.assertRaises(provider.CredentialProcessError):
            self.configuration()
        self.key.symlink_to(self.certificate)
        with self.assertRaises(provider.CredentialProcessError):
            self.configuration()
        self.key.unlink()
        os.mkfifo(self.key, 0o600)
        with self.assertRaises(provider.CredentialProcessError):
            self.configuration()

    def test_rejects_invalid_mismatched_and_encrypted_keys_without_leaking(self):
        self.key.write_text("private-material-must-not-appear")
        with self.assertRaises(provider.CredentialProcessError) as failure:
            self.configuration()
        self.assertNotIn("private-material", str(failure.exception))
        other = ec.generate_private_key(ec.SECP256R1())
        self.key.write_bytes(other.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        with self.assertRaises(provider.CredentialProcessError):
            self.configuration()
        self.key.write_bytes(other.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.BestAvailableEncryption(b"test-password")))
        with self.assertRaises(provider.CredentialProcessError):
            self.configuration()

    def test_requests_credentials_over_verified_mtls_and_emits_only_version_one_fields(self):
        config = self.configuration()
        response = Mock(status=200)
        response.read.return_value = self.response()
        connection = Mock()
        connection.getresponse.return_value = response
        with patch.object(provider, "HTTPSConnection", return_value=connection) as constructor:
            credentials = provider.get_credentials(config)
        constructor.assert_called_once_with(config.endpoint, port=443, context=config.ssl_context, timeout=10)
        connection.request.assert_called_once_with("GET", "/role-aliases/cp317-backend/credentials", headers={"Accept": "application/json"})
        response.read.assert_called_once_with(provider.MAX_RESPONSE_BYTES + 1)
        connection.close.assert_called_once()
        self.assertEqual(set(credentials), {"Version", "AccessKeyId", "SecretAccessKey", "SessionToken", "Expiration"})
        self.assertEqual(credentials["Version"], 1)
        self.assertEqual(credentials["AccessKeyId"], "ASIAEXAMPLEONLY000000")
        self.assertGreater(datetime.fromisoformat(credentials["Expiration"].replace("Z", "+00:00")), datetime.now(timezone.utc))

    def test_does_not_follow_redirects_or_expose_provider_errors(self):
        for status in (301, 302, 403, 429, 500):
            connection = Mock()
            connection.getresponse.return_value = Mock(status=status)
            with self.subTest(status=status), patch.object(provider, "HTTPSConnection", return_value=connection):
                with self.assertRaises(provider.CredentialProcessError):
                    provider.get_credentials(self.configuration())
            connection.getresponse.return_value.read.assert_not_called()
            connection.request.assert_called_once()
            connection.close.assert_called_once()

    def test_response_size_is_bounded(self):
        connection = Mock()
        connection.getresponse.return_value = Mock(status=200)
        connection.getresponse.return_value.read.return_value = b"x" * (provider.MAX_RESPONSE_BYTES + 1)
        with patch.object(provider, "HTTPSConnection", return_value=connection), self.assertRaises(provider.CredentialProcessError):
            provider.get_credentials(self.configuration())
        connection.close.assert_called_once()

    def test_connection_timeout_and_tls_failures_are_sanitized(self):
        for error in (TimeoutError("private timeout details"), ssl.SSLError("private TLS details")):
            connection = Mock()
            connection.request.side_effect = error
            with patch.object(provider, "HTTPSConnection", return_value=connection), self.assertRaises(provider.CredentialProcessError) as failure:
                provider.get_credentials(self.configuration())
            self.assertNotIn("private", str(failure.exception))
            connection.close.assert_called_once()

    def test_rejects_expired_missing_or_malformed_credential_fields(self):
        bodies = [b"not json", b"null", b"[]", b"{}", b'{"credentials":null}', b'{"credentials":{}}']
        for field in ("accessKeyId", "secretAccessKey", "sessionToken"):
            bodies.extend(self.response(**{field: value}) for value in (None, "", "bad value", "bad\nvalue", "résumé"))
        for expiration in ("", "2099-01-01T00:00:00", "2099-01-01 00:00:00Z", "2099-99-01T00:00:00Z", "2000-01-01T00:00:00Z", 42):
            bodies.append(self.response(expiration=expiration))
        for body in bodies:
            with self.subTest(body=body), self.assertRaises(provider.CredentialProcessError):
                provider._credential_output(body)

    def test_cli_prints_only_success_json_and_safe_errors(self):
        output = {"Version": 1, "AccessKeyId": "example"}
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(provider, "get_credentials", return_value=output), redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(provider.main([]), 0)
        self.assertEqual(json.loads(stdout.getvalue()), output)
        self.assertEqual(stderr.getvalue(), "")
        for error in (provider.CredentialProcessError("Safe configuration error."), RuntimeError("private-credential-value")):
            stdout, stderr = io.StringIO(), io.StringIO()
            with patch.object(provider, "get_credentials", side_effect=error), redirect_stdout(stdout), redirect_stderr(stderr):
                self.assertEqual(provider.main([]), 1)
            self.assertEqual(stdout.getvalue(), "")
            self.assertNotIn("private-credential-value", stderr.getvalue())
            self.assertTrue(stderr.getvalue())

    def test_cli_refuses_path_or_endpoint_overrides(self):
        with patch.object(provider, "get_credentials") as request, redirect_stderr(io.StringIO()):
            self.assertEqual(provider.main(["--endpoint", "private-value"]), 1)
        request.assert_not_called()

    def test_sdk_refreshes_expired_process_credentials_without_network(self):
        script = self.directory / "process.py"
        counter = self.directory / "calls"
        script.write_text(
            "import json,sys\nfrom pathlib import Path\nfrom datetime import datetime,timedelta,timezone\n"
            "path=Path(sys.argv[1])\ncount=int(path.read_text())+1 if path.exists() else 1\npath.write_text(str(count))\n"
            "print(json.dumps({'Version':1,'AccessKeyId':'TEST'+str(count),'SecretAccessKey':'test-secret',"
            "'SessionToken':'test-token-'+str(count),'Expiration':(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat()}))\n"
        )
        command = shlex.join([sys.executable, str(script), str(counter)])
        process = ProcessProvider("workload", lambda: {"profiles": {"workload": {"credential_process": command}}})
        with patch("socket.create_connection", side_effect=AssertionError("No network allowed")):
            credentials = process.load()
            self.assertEqual(credentials.get_frozen_credentials().access_key, "TEST1")
            credentials._expiry_time = datetime.now(timezone.utc) - timedelta(seconds=1)
            refreshed = credentials.get_frozen_credentials()
        self.assertEqual(refreshed.access_key, "TEST2")
        self.assertEqual(refreshed.token, "test-token-2")
        self.assertEqual(counter.read_text(), "2")
