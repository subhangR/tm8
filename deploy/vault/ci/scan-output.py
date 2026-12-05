#!/usr/bin/env python3
"""When to use: scan vault CI output before publishing logs or artifacts.
Summary: bounded binary scan for synthetic canaries and obvious token/private-key
leaks, including base64, hex, percent and JSON-escaped forms. No values printed.
This is defense in depth, not proof arbitrary secrets or encoded images are safe.
"""
import base64
import binascii
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote_to_bytes

# Tests generate canary-<UUID>[-password|-notes|-fixture|...]. Cookie fixtures
# use cookie-canary-<UUID>. Avoid matching prose such as "canary in a response".
CANARY = rb"(?:canary-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"
PATTERN = re.compile(
    CANARY + rb"|-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----"
    rb"|(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}"
    rb"|AKIA[0-9A-Z]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{24,}", re.I)
ENCODED = re.compile(rb"[A-Za-z0-9+/_=-]{20,65536}")
HEX = re.compile(rb"[0-9a-fA-F]{32,65536}")
CHUNK = 1024 * 1024
OVERLAP = 131072


def leaked(data):
    views = [data, unquote_to_bytes(data)]
    # Decode JSON string escapes without interpreting/evaluating arbitrary input.
    for match in re.finditer(rb'"(?:[^"\\\r\n]|\\.){1,65536}"', data):
        try:
            value = json.loads(match.group().decode('utf-8'))
            if isinstance(value, str):
                views.append(value.encode('utf-8'))
        except (ValueError, UnicodeError):
            pass
    for view in views:
        if PATTERN.search(view):
            return True
        for match in ENCODED.finditer(view):
            raw = match.group()
            try:
                decoded = base64.b64decode(raw + b'=' * (-len(raw) % 4), altchars=b'-_', validate=True)
                if PATTERN.search(decoded):
                    return True
            except (ValueError, binascii.Error):
                pass
        for match in HEX.finditer(view):
            try:
                if PATTERN.search(bytes.fromhex(match.group().decode('ascii'))):
                    return True
            except ValueError:
                pass
    return False


def scan(root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError('invalid evidence root')
    count = 0
    for path in sorted(root.rglob('*')):
        if path.is_symlink():
            raise ValueError('symlink in evidence')
        if path.is_dir():
            continue
        if not path.is_file():
            raise ValueError('non-file evidence')
        count += 1
        with path.open('rb') as stream:
            tail = b''
            while block := stream.read(CHUNK):
                data = tail + block
                # Archives need extraction and a separately reviewed scan policy.
                if not tail and data.startswith((b'PK\x03\x04', b'\x1f\x8b')):
                    raise ValueError('archive evidence is not supported')
                if leaked(data):
                    raise ValueError('potential leak; evidence withheld')
                tail = data[-OVERLAP:]
    if not count:
        raise ValueError('no evidence files')
    return count


def self_test():
    import tempfile
    from urllib.parse import quote_from_bytes
    canary = b'canary-11111111-2222-4333-8444-555555555555-password'
    samples = [canary, base64.b64encode(canary), base64.urlsafe_b64encode(canary).rstrip(b'='),
               canary.hex().encode(), quote_from_bytes(canary, safe='').replace('canary', '%63anary').encode(),
               b'"' + b''.join(('\\u%04x' % c).encode() for c in canary) + b'"',
               b'-----BEGIN PRIVATE KEY-----', b'ghp_' + b'x' * 30]
    assert all(leaked(b'prefix ' + x + b' suffix') for x in samples)
    assert not leaked(b'canary test passed; 18 tests; postgres://tm8:fixture-only-ci-password@127.0.0.1:55432/postgres')
    with tempfile.TemporaryDirectory(prefix='vault-output-scan-') as tmp:
        root = Path(tmp)
        p = root / 'output.log'
        p.write_bytes(b'x' * (CHUNK - 12) + canary)
        try:
            scan(root)
        except ValueError:
            pass
        else:
            raise AssertionError('missed chunk-boundary canary')
        p.write_text('all checks passed')
        assert scan(root) == 1
        p.write_bytes(b'PK\x03\x04fake')
        try:
            scan(root)
        except ValueError:
            pass
        else:
            raise AssertionError('accepted unscanned archive')
    print('Output scanner self-test: PASS (8 leak forms, benign output, chunk boundary, archive refusal)')


if __name__ == '__main__':
    try:
        if len(sys.argv) == 2 and sys.argv[1] == '--self-test':
            self_test()
        elif len(sys.argv) == 2:
            print(f'Output scan: PASS ({scan(Path(sys.argv[1]))} files)')
        else:
            raise ValueError('expected evidence directory or --self-test')
    except Exception:
        # Even an exception's path or text can carry a canary. Fixed diagnostic only.
        print('Output scan: FAIL; publish no evidence; restricted operator review required', file=sys.stderr)
        sys.exit(1)
