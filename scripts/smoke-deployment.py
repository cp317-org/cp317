#!/usr/bin/env python3
"""Opt-in HTTP acceptance against an explicitly selected running deployment.

Required environment: CP317_SMOKE_BASE_URL (origin, without /api),
CP317_SMOKE_USERNAME/PASSWORD and CP317_SMOKE_SECOND_USERNAME/PASSWORD.
Use dedicated existing non-staff student accounts. Supply an environment or
--env-file /private/path/smoke.env; never pass credentials as arguments.
The file uses one KEY=VALUE per line, with literal unquoted values (no shell
expansion/escaping); blank lines and lines starting # are ignored. An = or #
inside a value is literal. File values override the environment. On POSIX it must
be owned by the current user, with no group/other permissions (chmod 600).
Only the documented CP317_SMOKE_* keys are accepted. Never source this file.
--check-config makes no requests.
HTTP is permitted only for literal loopback with CP317_SMOKE_ALLOW_LOOPBACK_HTTP=1.
For redirected file downloads, set CP317_SMOKE_DOWNLOAD_HOST to the exact trusted
HTTPS storage hostname. Download redirects never receive application credentials.

Creates uniquely labeled notes, quizzes, a group, posts, replies, reports and files.
They remain after the run (including failures); these APIs have no cleanup route.
Also creates and deletes one fake personal API key; existing keys are untouched.
Only new fixtures are moderated/changed. --ai makes two real provider requests and
saves the generated quiz; it may incur provider cost. Nothing here proves browser,
restart/recovery, or production acceptance when run against a local target.
"""

import argparse
from dataclasses import dataclass, field
from datetime import datetime, timezone
from http.client import HTTPException
from http.cookiejar import CookieJar
import json
import os
import re
import stat
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, Request, build_opener
from uuid import UUID, uuid4


class SmokeError(Exception):
    """Safe diagnostics: never include credentials, response bodies or signed URLs."""


def require(condition, message):
    if not condition:
        raise SmokeError(message)


def read_env_file(path):
    allowed = {'BASE_URL', 'USERNAME', 'PASSWORD', 'SECOND_USERNAME', 'SECOND_PASSWORD',
               'DOWNLOAD_HOST', 'ALLOW_LOOPBACK_HTTP'}
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0))
        with os.fdopen(fd, 'r', encoding='utf-8') as source:
            info = os.fstat(source.fileno())
            require(stat.S_ISREG(info.st_mode), 'Smoke configuration must be a regular file.')
            if os.name == 'posix':
                require(info.st_uid == os.getuid() and not info.st_mode & 0o077,
                        'Smoke configuration must be owned by you and private; use chmod 600.')
            contents = source.read(65537)
        require(len(contents) <= 65536, 'Smoke configuration file is too large.')
    except (OSError, UnicodeError):
        raise SmokeError('Cannot read the private smoke configuration file; check its path and permissions.') from None
    values = {}
    for line in contents.splitlines():
        if not line or line.startswith('#'):
            continue
        key, separator, value = line.partition('=')
        require(separator and key in {'CP317_SMOKE_' + name for name in allowed},
                'Use only documented CP317_SMOKE_KEY=VALUE lines; no shell syntax or expansion.')
        require(key not in values, 'Duplicate smoke configuration key.')
        values[key] = value
    return values


@dataclass
class Config:
    base_url: str
    username: str = field(repr=False)
    password: str = field(repr=False)
    second_username: str = field(default='', repr=False)
    second_password: str = field(default='', repr=False)
    download_host: str = ''

    @classmethod
    def from_env(cls, env, single_account=False):
        base = env.get('CP317_SMOKE_BASE_URL', '')
        try:
            parsed = urlsplit(base)
            port = parsed.port
        except ValueError:
            raise SmokeError('CP317_SMOKE_BASE_URL is not a valid origin.') from None
        require(bool(parsed.hostname) and '@' not in parsed.netloc
                and parsed.path in ('', '/') and not parsed.query and not parsed.fragment
                and not re.search(r'[\s\\?#]', base) and port != 0,
                'CP317_SMOKE_BASE_URL must be an origin without credentials, path, query or fragment.')
        local = parsed.hostname in ('localhost', '127.0.0.1', '::1')
        require(parsed.scheme == 'https' or (parsed.scheme == 'http' and local
                and env.get('CP317_SMOKE_ALLOW_LOOPBACK_HTTP') == '1'),
                'Use HTTPS; HTTP requires a literal loopback target and CP317_SMOKE_ALLOW_LOOPBACK_HTTP=1.')
        values = [env.get('CP317_SMOKE_' + name, '') for name in
                  ('USERNAME', 'PASSWORD', 'SECOND_USERNAME', 'SECOND_PASSWORD')]
        require(all(values[:2]), 'Set CP317_SMOKE_USERNAME and CP317_SMOKE_PASSWORD.')
        require(bool(values[2]) == bool(values[3]), 'Provide both second-account environment values.')
        require(single_account or all(values[2:]), 'Full HTTP checks require two accounts; --single-account explicitly accepts partial checks.')
        require(not values[2] or values[0].casefold() != values[2].casefold(), 'Use two distinct student accounts.')
        require(all(not any(ord(char) < 32 for char in value) for value in values), 'Credentials must not contain control characters.')
        host = env.get('CP317_SMOKE_DOWNLOAD_HOST', '').lower()
        require(not host or (re.fullmatch(r'[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?', host)
                and '..' not in host), 'CP317_SMOKE_DOWNLOAD_HOST must be one exact DNS hostname, without a URL or port.')
        return cls(base.rstrip('/'), *values, download_host=host)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def open_response(opener, request, expected):
    try:
        try:
            response = opener.open(request, timeout=150)
        except HTTPError as error:
            response = error
        with response:
            require(response.status in expected,
                    f'Unexpected HTTP {response.status}; expected {"/".join(map(str, expected))}. No response content was logged.')
            body = response.read(16 * 1024 * 1024 + 1)
            require(len(body) <= 16 * 1024 * 1024, 'Response exceeds the smoke-check size limit.')
            return response.status, response.headers, body
    except (URLError, OSError, TimeoutError, HTTPException):
        raise SmokeError('Network or TLS request failed. Verify the target and connection; details are withheld to protect credentials.') from None


class Session:
    def __init__(self, config):
        self.config = config
        self.cookies = CookieJar()
        self.opener = build_opener(NoRedirect(), HTTPCookieProcessor(self.cookies))
        self.user = None

    def cookie(self, name):
        matches = [cookie for cookie in self.cookies if cookie.name == name]
        require(len(matches) == 1, f'Expected exactly one {name} cookie.')
        return matches[0]

    def raw(self, path, method='GET', body=None, expected=(200,), content_type='application/json', csrf=True):
        require(path.startswith('/api/') and not re.search(r'[\s\\#]', path), 'Refusing a non-API request path.')
        headers = {'Accept': 'application/json'}
        if body is not None:
            headers['Content-Type'] = content_type
        if method != 'GET':
            headers['Origin'] = self.config.base_url
            headers['Referer'] = self.config.base_url + '/'
            if csrf:
                headers['X-CSRFToken'] = self.cookie('csrftoken').value
        result = open_response(self.opener, Request(self.config.base_url + path, data=body, headers=headers, method=method), expected)
        if self.config.base_url.startswith('https:'):
            require('no-store' in result[1].get('Cache-Control', ''), 'API response is missing Cache-Control: no-store.')
        return result

    def api(self, path, method='GET', body=None, expected=(200,), csrf=True):
        _, _, data = self.raw(path, method, None if body is None else json.dumps(body).encode(), expected, csrf=csrf)
        if not data:
            return None
        if expected == (403,) or expected == (404,):
            return None  # CSRF failures may deliberately return an HTML error page.
        try:
            return json.loads(data)
        except (ValueError, UnicodeError):
            raise SmokeError('Expected a JSON API response; content was not logged.') from None

    def login(self, username, password):
        token = self.api('/api/auth/csrf/')
        require(isinstance(token, dict) and bool(token.get('csrfToken')), 'CSRF bootstrap response is invalid.')
        old_csrf = self.cookie('csrftoken').value
        self.user = self.api('/api/auth/login/', 'POST', {'username': username, 'password': password})['user']
        require(self.cookie('csrftoken').value != old_csrf, 'CSRF cookie was not rotated at login.')
        session = self.cookie('sessionid')
        require(session.has_nonstandard_attr('HttpOnly'), 'Session cookie must be HttpOnly.')
        for cookie in (session, self.cookie('csrftoken')):
            require(str(cookie.get_nonstandard_attr('SameSite', '')).lower() in ('lax', 'strict'), 'Session/CSRF cookies must use SameSite=Lax or Strict.')
            if self.config.base_url.startswith('https:'):
                require(cookie.secure, 'Session/CSRF cookies must be Secure on HTTPS.')
        require(self.api('/api/auth/me/')['user'] == self.user, 'Authenticated identity did not persist.')

    def logout(self):
        self.api('/api/auth/logout/', 'POST', {})
        self.api('/api/auth/me/', expected=(403,))
        self.api('/api/notes/', expected=(403,))

    def upload(self, forum, filename, content, expected=(201,)):
        boundary = 'cp317-' + uuid4().hex
        data = (f'--{boundary}\r\nContent-Disposition: form-data; name="forum"\r\n\r\n{forum}\r\n'
                f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\n'
                'Content-Type: application/octet-stream\r\n\r\n').encode() + content + f'\r\n--{boundary}--\r\n'.encode()
        _, _, body = self.raw('/api/resources/', 'POST', data, expected, 'multipart/form-data; boundary=' + boundary)
        return json.loads(body) if expected == (201,) else None

    def download(self, resource, content):
        path = f'/api/resources/{record_id(resource)}/download/'
        require(resource.get('download_url') == path, 'Unexpected resource download path.')
        status, headers, body = self.raw(path, expected=(200, 302))
        if status == 302:
            target = headers.get('Location', '')
            validate_download_url(target, self.config.download_host)
            # A fresh opener sends neither app cookies, CSRF, Origin nor Referer.
            _, headers, body = open_response(build_opener(NoRedirect()), Request(target), (200,))
        require('attachment' in headers.get('Content-Disposition', '').lower(), 'File download must be an attachment.')
        require(body == content, 'Downloaded fixture bytes do not match the uploaded file.')


def validate_download_url(target, allowed_host):
    try:
        url = urlsplit(target)
        valid = (bool(allowed_host) and url.scheme == 'https' and url.hostname == allowed_host
                 and url.port in (None, 443) and '@' not in url.netloc
                 and not url.fragment and not re.search(r'[\s\\#]', target))
    except ValueError:
        valid = False
    require(valid, 'Download redirect refused. Set CP317_SMOKE_DOWNLOAD_HOST to the exact trusted HTTPS storage host.')


def record_id(record):
    try:
        return str(UUID(record['id']))
    except (ValueError, TypeError, KeyError):
        raise SmokeError('API returned an invalid fixture identifier.') from None


def contains(records, identifier):
    require(isinstance(records, list), 'Expected an API array response.')
    return any(isinstance(item, dict) and item.get('id') == identifier for item in records)


def fixture_pdf():
    """A minimal actual PDF, built without a document-generation dependency."""
    stream = b'BT /F1 12 Tf 20 100 Td (CP317 smoke fixture) Tj ET\n'
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
               b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 150] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
               b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
               f'<< /Length {len(stream)} >>\nstream\n'.encode() + stream + b'endstream']
    data = b'%PDF-1.4\n'
    offsets = []
    for index, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data += f'{index} 0 obj\n'.encode() + obj + b'\nendobj\n'
    xref = len(data)
    data += b'xref\n0 6\n0000000000 65535 f \n'
    data += b''.join(f'{offset:010} 00000 n \n'.encode() for offset in offsets)
    return data + f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode()


def check_api_keys(owner, second=None):
    before = owner.api('/api/keys/')
    require(isinstance(before, list), 'Expected API-key metadata list.')
    fake_key = 'cp317-smoke-not-a-provider-key-' + uuid4().hex
    owner.api('/api/keys/', 'POST', {'api_key': fake_key}, (403,), csrf=False)
    saved = owner.api('/api/keys/', 'POST', {'api_key': fake_key}, (201,))
    identifier = record_id(saved)
    try:
        require(set(saved) == {'id', 'created_at'}, 'API-key save returned unexpected fields.')
        records = owner.api('/api/keys/')
        require(contains(records, identifier) and all(set(item) == {'id', 'created_at'} for item in records),
                'API-key listing must contain only saved metadata.')
        if second:
            require(not contains(second.api('/api/keys/'), identifier), 'Another student can list the private key.')
            second.api(f'/api/keys/{identifier}/', 'DELETE', expected=(404,))
        owner.api(f'/api/keys/{identifier}/', 'DELETE', expected=(403,), csrf=False)
    finally:
        # Delete only the synthetic record; never touch an operator's existing key.
        owner.api(f'/api/keys/{identifier}/', 'DELETE', expected=(204,))
    require(owner.api('/api/keys/') == before, 'API-key metadata changed beyond the disposable fixture.')
    print('PASS personal API-key save/list/delete and CSRF' + ('/ownership checks' if second else ''), flush=True)


def run(config, ai=False):
    marker = 'CP317 smoke ' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + '-' + uuid4().hex[:8]
    print(f'Fixture label: {marker}. Created fixture data will remain, including after a failed check.', flush=True)
    anonymous = Session(config)
    require(anonymous.api('/api/health/') == {'status': 'ok', 'database': 'ok'}, 'Health/database readiness failed.')
    anonymous.api('/api/notes/', expected=(403,))
    anonymous.api('/api/keys/', expected=(403,))
    anonymous.api('/api/auth/login/', 'POST', {}, expected=(403,), csrf=False)
    owner = Session(config)
    owner.login(config.username, config.password)
    owner.api('/api/notes/', 'POST', {}, expected=(403,), csrf=False)
    print('PASS health, authentication, CSRF and cookie checks', flush=True)

    note = owner.api('/api/notes/', 'POST', {'title': marker, 'content': '# Smoke fixture\nA database transaction commits its changes atomically.'}, (201,))
    nid = record_id(note)
    quiz_draft = {'note_id': nid, 'title': marker + ' fixture quiz', 'questions': [
        {'id': 'q1', 'prompt': 'What does a transaction do?', 'options': ['Commits atomically', 'Loses all writes'],
         'answer_index': 0, 'explanation': 'A transaction commits its changes atomically.'}]}
    quiz = owner.api('/api/quizzes/', 'POST', quiz_draft, (201,))
    qid = record_id(quiz)
    second = None
    if config.second_username:
        second = Session(config)
        second.login(config.second_username, config.second_password)
        require(second.user['id'] != owner.user['id'], 'The supplied accounts resolve to the same identity.')
        require(not contains(second.api('/api/notes/'), nid), 'Another student can list the private fixture note.')
        require(not contains(second.api('/api/quizzes/'), qid), 'Another student can list the private fixture quiz.')
        second.api(f'/api/notes/{nid}/', 'PATCH', {'content': 'CP317 smoke forbidden update'}, (404,))
        second.api('/api/quizzes/', 'POST', quiz_draft, (404,))
        # Foreign-note requests must fail before a provider is invoked, even without --ai.
        second.api(f'/api/notes/{nid}/chat/', 'POST', {'messages': [{'role': 'user', 'content': 'Smoke authorization check'}]}, (404,))
        second.api(f'/api/notes/{nid}/quiz/', 'POST', {}, (404,))
        print('PASS second-account note/quiz isolation', flush=True)

    check_api_keys(owner, second)

    group = owner.api('/api/forums/groups/', 'POST', {'name': marker, 'description': 'Retained acceptance fixture', 'tags': ['smoke-test'], 'visibility': 'public'}, (201,))
    gid = record_id(group)
    gp = f'/api/forums/groups/{gid}/'
    require(group['joined'] and group['role'] == 'owner', 'Creator did not become the group owner/member.')
    post = owner.api('/api/forums/posts/', 'POST', {'title': marker, 'content': 'Disposable smoke discussion', 'category': 'General Discussion', 'course': '', 'tags': ['smoke-test'], 'group': gid}, (201,))
    pid = record_id(post)
    require(post['group'] == gid, 'The post lost its group audience.')
    if second:
        public = second.api(gp)
        require(not public['joined'] and not public['can_post'], 'Use a non-staff second account: outsider posting must be denied.')
        second.api(f'/api/forums/posts/{pid}/comments/', 'POST', {'content': 'CP317 smoke forbidden reply'}, (403,))
        second.upload(pid, 'forbidden-smoke.md', b'# CP317 smoke forbidden upload', (403,))
        require(second.api(gp + 'membership/', 'POST', {}, (201,))['joined'], 'Public join failed.')
        second.api(gp + 'membership/', 'DELETE', expected=(204,))
        require(not second.api(gp)['joined'], 'Public leave was not persisted.')
    owner.api(gp, 'PATCH', {'visibility': 'private'})
    if second:
        require(not contains(second.api('/api/forums/groups/'), gid), 'Private group is visible to an outsider.')
        require(not contains(second.api('/api/forums/posts/'), pid), 'Private post is visible to an outsider.')
        second.api(gp, expected=(404,))
        second.api(gp + 'membership/', 'POST', {}, (404,))
        second.api(f'/api/forums/posts/{pid}/comments/', expected=(404,))
    print('PASS group audience and membership checks' if second else 'PASS owner group persistence (outsider checks skipped)', flush=True)

    files = [('smoke.md', b'# CP317 smoke fixture\nPrivate shared resource.\n'), ('smoke.pdf', fixture_pdf())]
    resources = []
    for filename, content in files:
        resource = owner.upload(pid, filename, content)
        record_id(resource)
        resources.append(resource)
        owner.download(resource, content)
        anonymous.raw(resource['download_url'], expected=(403,))
        if second:
            second.raw(resource['download_url'], expected=(404,))
    if second:
        member = owner.api(gp + 'members/', 'POST', {'username': second.user['username'], 'role': 'member'}, (201,))
        require(member['role'] == 'member' and second.api(gp)['can_post'], 'Private membership did not grant posting access.')
        for resource, (_, content) in zip(resources, files):
            second.download(resource, content)
        comment = second.api(f'/api/forums/posts/{pid}/comments/', 'POST', {'content': 'CP317 smoke reply'}, (201,))
        cid = record_id(comment)
        reply = owner.api(f'/api/forums/posts/{pid}/comments/', 'POST', {'content': 'CP317 smoke nested reply', 'parent': cid}, (201,))
        require(reply['parent'] == cid, 'Nested reply lost its parent.')
        for target, action in (({'comment': cid}, 'remove'), ({'resource': record_id(resources[0])}, 'remove'), ({'forum': pid}, 'dismiss')):
            report = second.api('/api/forums/reports/', 'POST', {**target, 'reason': marker + ' moderator fixture'}, (201,))
            rid = record_id(report)
            second.api(f'/api/forums/reports/{rid}/', 'PATCH', {'action': action}, (404,))
            require(contains(owner.api('/api/forums/reports/'), rid), 'Group owner cannot review the fixture report.')
            resolved = owner.api(f'/api/forums/reports/{rid}/', 'PATCH', {'action': action})
            require(resolved['is_resolved'] and resolved['resolution'] == action, 'Moderation action was not confirmed.')
        require(not contains(second.api(f'/api/forums/posts/{pid}/comments/'), cid), 'Removed comment remains visible.')
        second.raw(resources[0]['download_url'], expected=(404,))
        require(not contains(second.api(f'/api/resources/?forum={pid}'), record_id(resources[0])), 'Removed file remains listed.')
        require(contains(second.api('/api/forums/posts/'), pid), 'Dismissing the report removed the fixture post.')
        print('PASS private Markdown/PDF download authorization and group-owner moderation', flush=True)
    else:
        print('PASS owner Markdown/PDF byte round-trips (isolation/moderation skipped)', flush=True)

    generated_id = None
    if ai:
        answer = owner.api(f'/api/notes/{nid}/chat/', 'POST', {'messages': [{'role': 'user', 'content': 'Explain atomic transactions in one sentence.'}]})
        require(answer.get('role') == 'assistant' and isinstance(answer.get('content'), str) and bool(answer['content'].strip()), 'Real chat did not return an assistant response.')
        generated = owner.api(f'/api/notes/{nid}/quiz/', 'POST', {})
        require(generated.get('note_id') == nid and len(generated.get('questions', [])) == 5, 'Real quiz generation returned an invalid draft.')
        generated['title'] = marker + ' generated quiz'
        generated_id = record_id(owner.api('/api/quizzes/', 'POST', generated, (201,)))
        print('PASS real chat and generated-quiz request/save (output quality still needs human review)', flush=True)

    owner.logout()
    owner.login(config.username, config.password)
    persisted = next((item for item in owner.api('/api/notes/') if item.get('id') == nid), None)
    require(persisted == note, 'The saved note did not persist across sign-out/sign-in.')
    saved = owner.api('/api/quizzes/')
    persisted_quiz = next((item for item in saved if item.get('id') == qid), None)
    require(persisted_quiz == quiz and (not generated_id or contains(saved, generated_id)), 'Saved quizzes did not persist across sign-out/sign-in.')
    require(owner.api(gp)['visibility'] == 'private', 'Group privacy did not persist.')
    if second:
        second.logout()
        second.login(config.second_username, config.second_password)
        require(second.api(gp)['joined'], 'Membership did not persist across sign-out/sign-in.')
        second.download(resources[1], files[1][1])
        second.logout()
    owner.logout()
    print('PASS sign-out/sign-in persistence; this does not test a service restart.', flush=True)
    print(f'Retained fixture IDs: note={nid} quiz={qid} group={gid} post={pid}', flush=True)
    print(('PASS two-account HTTP checks.' if second else 'PARTIAL single-account HTTP checks.') +
          (' Real AI requests checked.' if ai else ' AI skipped; pass --ai to check the real provider.'))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--check-config', action='store_true', help='Validate environment only; no HTTP requests or writes.')
    parser.add_argument('--env-file', help='Read a private KEY=VALUE file as data, without shell expansion.')
    parser.add_argument('--single-account', action='store_true', help='Allow partial checks without a second account.')
    parser.add_argument('--ai', action='store_true', help='Call the actual chat/quiz endpoints and save a generated quiz.')
    args = parser.parse_args(argv)
    try:
        env = {**os.environ, **(read_env_file(args.env_file) if args.env_file else {})}
        config = Config.from_env(env, args.single_account)
        if args.check_config:
            print('PASS configuration. No requests made; credentials were not printed.')
        else:
            run(config, args.ai)
        return 0
    except SmokeError as error:
        print(f'FAIL: {error}', file=sys.stderr)
    except (KeyError, TypeError, ValueError):
        print('FAIL: Unexpected API response shape; response content was not logged.', file=sys.stderr)
    return 1


if __name__ == '__main__':
    sys.exit(main())
