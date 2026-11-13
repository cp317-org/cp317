"""Safety and transport checks; never contact an application or cloud service."""

import contextlib
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
from pathlib import Path
import os
import sys
from threading import Thread
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError
from urllib.request import Request

spec = importlib.util.spec_from_file_location('smoke_deployment', Path(__file__).with_name('smoke-deployment.py'))
smoke = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = smoke
spec.loader.exec_module(smoke)

ENV = {'CP317_SMOKE_BASE_URL': 'https://study.example.test', 'CP317_SMOKE_USERNAME': 'smoke-owner',
       'CP317_SMOKE_PASSWORD': 'owner-secret', 'CP317_SMOKE_SECOND_USERNAME': 'smoke-student',
       'CP317_SMOKE_SECOND_PASSWORD': 'student-secret'}


def response(status, body=b'{}', headers=None):
    result = io.BytesIO(body)
    result.status = status
    result.headers = Message()
    for key, value in (headers or {}).items():
        result.headers[key] = value
    return result


class ConfigTests(unittest.TestCase):
    def test_private_file_is_literal_data_and_rejects_shell_syntax_or_permissions(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'smoke.env'
            path.write_text('# smoke config\nCP317_SMOKE_PASSWORD=$(echo never-run)=#literal\n')
            path.chmod(0o600)
            self.assertEqual(smoke.read_env_file(path), {'CP317_SMOKE_PASSWORD': '$(echo never-run)=#literal'})
            if os.name == 'posix':
                path.chmod(0o644)
                with self.assertRaises(smoke.SmokeError):
                    smoke.read_env_file(path)
                path.chmod(0o600)
            for content in ('export CP317_SMOKE_PASSWORD=secret', 'GEMINI_API_KEY=secret',
                            'CP317_SMOKE_TYPO=secret', 'CP317_SMOKE_PASSWORD=x\nCP317_SMOKE_PASSWORD=y'):
                path.write_text(content)
                with self.assertRaises(smoke.SmokeError) as raised:
                    smoke.read_env_file(path)
                self.assertNotIn('secret', str(raised.exception))

    def test_env_file_dry_run_does_not_call_network_or_print_credentials(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'smoke.env'
            path.write_text('\n'.join(key + '=' + value for key, value in ENV.items()))
            path.chmod(0o600)
            output = io.StringIO()
            with patch.dict(smoke.os.environ, {}, clear=True), patch.object(smoke, 'run') as run, contextlib.redirect_stdout(output):
                self.assertEqual(smoke.main(['--env-file', str(path), '--check-config']), 0)
                run.assert_not_called()
            self.assertNotIn('secret', output.getvalue())

    def test_origin_and_credentials_fail_closed_without_echoing_values(self):
        invalid = ['http://study.example.test', 'https://user:secret@example.test', 'https://example.test/api',
                   'https://example.test/?token=secret', 'https://example.test/#secret', 'https://example.test:bad',
                   'https://example.test:0', 'https://example.test\\@evil.test', ' https://example.test',
                   'https://@example.test', 'https://example.test?', 'https://example.test#']
        for base in invalid:
            with self.subTest(base=base):
                with self.assertRaises(smoke.SmokeError) as raised:
                    smoke.Config.from_env({**ENV, 'CP317_SMOKE_BASE_URL': base})
                self.assertNotIn('secret', str(raised.exception))
        for missing in ('CP317_SMOKE_USERNAME', 'CP317_SMOKE_PASSWORD', 'CP317_SMOKE_SECOND_PASSWORD'):
            with self.subTest(missing=missing), self.assertRaises(smoke.SmokeError):
                smoke.Config.from_env({**ENV, missing: ''})
        with self.assertRaises(smoke.SmokeError):
            smoke.Config.from_env({**ENV, 'CP317_SMOKE_SECOND_USERNAME': ENV['CP317_SMOKE_USERNAME'].upper()})
        config = smoke.Config.from_env(ENV)
        self.assertNotIn('owner-secret', repr(config))
        self.assertNotIn('smoke-owner', repr(config))

    def test_http_exception_is_explicit_and_only_literal_loopback(self):
        for host in ('localhost:8001', '127.0.0.1:8001', '[::1]:8001'):
            env = {**ENV, 'CP317_SMOKE_BASE_URL': 'http://' + host}
            with self.assertRaises(smoke.SmokeError):
                smoke.Config.from_env(env)
            self.assertTrue(smoke.Config.from_env({**env, 'CP317_SMOKE_ALLOW_LOOPBACK_HTTP': '1'}).base_url.startswith('http:'))
        for host in ('localhost.evil.test', '127.0.0.2', '2130706433', '192.168.1.10'):
            with self.subTest(host=host), self.assertRaises(smoke.SmokeError):
                smoke.Config.from_env({**ENV, 'CP317_SMOKE_BASE_URL': 'http://' + host, 'CP317_SMOKE_ALLOW_LOOPBACK_HTTP': '1'})

    def test_partial_mode_and_dry_config_never_make_requests(self):
        single = {**ENV, 'CP317_SMOKE_SECOND_USERNAME': '', 'CP317_SMOKE_SECOND_PASSWORD': ''}
        with self.assertRaises(smoke.SmokeError):
            smoke.Config.from_env(single)
        smoke.Config.from_env(single, single_account=True)
        output = io.StringIO()
        with patch.dict(smoke.os.environ, ENV, clear=True), patch.object(smoke, 'run') as run, contextlib.redirect_stdout(output):
            self.assertEqual(smoke.main(['--check-config']), 0)
            run.assert_not_called()
        self.assertNotIn('secret', output.getvalue())
        self.assertNotIn('smoke-owner', output.getvalue())


class TransportTests(unittest.TestCase):
    def test_key_check_cleans_only_its_fixture_even_when_ownership_check_fails(self):
        identifier = '11111111-1111-4111-8111-111111111111'
        saved = {'id': identifier, 'created_at': '2026-11-13T00:00:00Z'}
        existing = [{'id': '22222222-2222-4222-8222-222222222222', 'created_at': 'earlier'}]
        for fail in (False, True):
            with self.subTest(fail=fail):
                owner, second = Mock(), Mock()
                owner.api.side_effect = [existing, None, saved, [saved, *existing], None, None, existing]
                second.api.side_effect = smoke.SmokeError('ownership failed') if fail else [[], None]
                if fail:
                    with self.assertRaises(smoke.SmokeError):
                        smoke.check_api_keys(owner, second)
                else:
                    with contextlib.redirect_stdout(io.StringIO()):
                        smoke.check_api_keys(owner, second)
                deletes = [call for call in owner.api.call_args_list if len(call.args) > 1 and call.args[1] == 'DELETE']
                self.assertTrue(deletes)
                self.assertTrue(all(call.args[0] == f'/api/keys/{identifier}/' for call in deletes))
                self.assertEqual(deletes[-1].kwargs, {'expected': (204,)})

    def test_real_loopback_transport_stores_and_rotates_cookies_without_following_redirects(self):
        seen = []
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                seen.append(self.path)
                if self.path.endswith('/csrf/'):
                    body = {'csrfToken': 'initial'}
                    cookies = ['csrftoken=initial; Path=/; SameSite=Lax']
                else:
                    body = {'user': {'id': '1', 'username': 'smoke-owner'}}
                    cookies = []
                self.send_response(200)
                for cookie in cookies:
                    self.send_header('Set-Cookie', cookie)
                self.end_headers()
                self.wfile.write(json.dumps(body).encode())

            def do_POST(self):
                seen.append(self.path)
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                if self.path.endswith('/login/') and body.get('password') == 'owner-secret' and self.headers.get('X-CSRFToken') == 'initial':
                    self.send_response(200)
                    self.send_header('Set-Cookie', 'csrftoken=rotated; Path=/; SameSite=Lax')
                    self.send_header('Set-Cookie', 'sessionid=session; Path=/; HttpOnly; SameSite=Lax')
                    self.end_headers()
                    self.wfile.write(b'{"user":{"id":"1","username":"smoke-owner"}}')
                else:
                    self.send_response(303)
                    self.send_header('Location', '/credential-leak')
                    self.end_headers()

        server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            config = smoke.Config.from_env({**ENV, 'CP317_SMOKE_BASE_URL': f'http://127.0.0.1:{server.server_port}', 'CP317_SMOKE_ALLOW_LOOPBACK_HTTP': '1'})
            session = smoke.Session(config)
            session.login(config.username, config.password)
            self.assertEqual(session.cookie('csrftoken').value, 'rotated')
            self.assertEqual(session.cookie('sessionid').value, 'session')
            with self.assertRaises(smoke.SmokeError):
                session.api('/api/redirect/', 'POST', {'fixture': True})
            self.assertNotIn('/credential-leak', seen)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()

    def test_login_requires_rotation_secure_and_httponly_cookies(self):
        for defect in ('rotation', 'secure', 'httponly', 'samesite'):
            with self.subTest(defect=defect):
                session = smoke.Session(smoke.Config.from_env(ENV))
                csrf = Mock(value='before', secure=True)
                cookie = Mock(value='session', secure=defect != 'secure')
                cookie.has_nonstandard_attr.return_value = defect != 'httponly'
                csrf.get_nonstandard_attr.return_value = 'Lax'
                cookie.get_nonstandard_attr.return_value = 'None' if defect == 'samesite' else 'Lax'
                session.cookie = lambda name: csrf if name == 'csrftoken' else cookie
                def api(path, *args):
                    if path.endswith('/csrf/'):
                        return {'csrfToken': 'token'}
                    if defect != 'rotation':
                        csrf.value = 'after'
                    return {'user': {'id': '1', 'username': 'smoke-owner'}}
                session.api = api
                with self.assertRaises(smoke.SmokeError):
                    session.login('smoke-owner', 'owner-secret')

    def test_authenticated_redirects_are_never_followed(self):
        request = Request('https://study.example.test/api/auth/login/', data=b'credentials', method='POST')
        for status in (301, 302, 303, 307, 308):
            self.assertIsNone(smoke.NoRedirect().redirect_request(request, None, status, '', {}, 'https://evil.test'))
            opener = Mock()
            opener.open.side_effect = HTTPError(request.full_url, status, 'redirect', Message(), io.BytesIO(b'secret body'))
            with self.assertRaises(smoke.SmokeError) as raised:
                smoke.open_response(opener, request, (200,))
            self.assertNotIn('secret', str(raised.exception))
            opener.open.assert_called_once()

    def test_network_and_server_error_diagnostics_do_not_echo_secrets(self):
        for error in (URLError('https://user:secret@host'), HTTPError('https://host?secret', 500, 'secret', Message(), io.BytesIO(b'secret'))):
            opener = Mock()
            opener.open.side_effect = error
            with self.assertRaises(smoke.SmokeError) as raised:
                smoke.open_response(opener, Request('https://host'), (200,))
            self.assertNotIn('secret', str(raised.exception))

    def test_requests_use_csrf_and_only_the_configured_origin(self):
        session = smoke.Session(smoke.Config.from_env(ENV))
        session.cookie = Mock(return_value=Mock(value='csrf-value'))
        session.opener = Mock()
        session.opener.open.return_value = response(201, headers={'Cache-Control': 'no-store'})
        session.api('/api/notes/', 'POST', {'title': 'fixture'}, (201,))
        request = session.opener.open.call_args.args[0]
        self.assertEqual(request.full_url, ENV['CP317_SMOKE_BASE_URL'] + '/api/notes/')
        self.assertEqual(request.get_header('X-csrftoken'), 'csrf-value')
        self.assertEqual(request.get_header('Origin'), ENV['CP317_SMOKE_BASE_URL'])
        with self.assertRaises(smoke.SmokeError):
            session.raw('https://evil.test/api/notes/')
        with self.assertRaises(smoke.SmokeError):
            session.raw('//evil.test/api/notes/')

    def test_download_redirects_require_exact_https_host_and_no_app_credentials(self):
        host = 'files.example.test'
        target = 'https://' + host + '/fixture?signature=secret'
        smoke.validate_download_url(target, host)
        for url in ('http://' + host, 'https://evil.test', 'https://' + host + '.evil.test',
                    'https://user:secret@' + host, 'https://' + host + ':444', 'https://' + host + '#fragment'):
            with self.subTest(url=url), self.assertRaises(smoke.SmokeError):
                smoke.validate_download_url(url, host)
        with self.assertRaises(smoke.SmokeError):
            smoke.validate_download_url(target, '')
        session = smoke.Session(smoke.Config.from_env({**ENV, 'CP317_SMOKE_DOWNLOAD_HOST': host}))
        session.raw = Mock(return_value=(302, {'Location': target}, b''))
        opener = Mock()
        opener.open.return_value = response(200, b'fixture', {'Content-Disposition': 'attachment; filename="smoke.md"'})
        resource_id = '11111111-1111-4111-8111-111111111111'
        resource = {'id': resource_id, 'download_url': '/api/resources/' + resource_id + '/download/'}
        with patch.object(smoke, 'build_opener', return_value=opener) as build:
            session.download(resource, b'fixture')
        self.assertEqual(len(build.call_args.args), 1)
        self.assertIsInstance(build.call_args.args[0], smoke.NoRedirect)
        request = opener.open.call_args.args[0]
        self.assertEqual(request.full_url, target)
        self.assertEqual(request.header_items(), [])

    def test_corrupt_download_and_missing_secure_policy_fail(self):
        session = smoke.Session(smoke.Config.from_env(ENV))
        resource_id = '11111111-1111-4111-8111-111111111111'
        resource = {'id': resource_id, 'download_url': '/api/resources/' + resource_id + '/download/'}
        session.raw = Mock(return_value=(200, {'Content-Disposition': 'attachment'}, b'wrong'))
        with self.assertRaises(smoke.SmokeError):
            session.download(resource, b'expected')
        session = smoke.Session(smoke.Config.from_env(ENV))
        session.opener = Mock()
        session.opener.open.return_value = response(200)
        with self.assertRaises(smoke.SmokeError):
            session.api('/api/health/')

    def test_fixture_pdf_has_consistent_object_offsets(self):
        data = smoke.fixture_pdf()
        self.assertTrue(data.startswith(b'%PDF-1.4'))
        table = data.split(b'xref\n', 1)[1].split(b'trailer', 1)[0].splitlines()
        for index, line in enumerate(table[2:], 1):
            self.assertTrue(data[int(line[:10]):].startswith(f'{index} 0 obj'.encode()))
        xref = int(data.split(b'startxref\n')[1].splitlines()[0])
        self.assertTrue(data[xref:].startswith(b'xref'))


if __name__ == '__main__':
    unittest.main()
