#!/usr/bin/env python3
"""Check and zip the Sadhan plugin for ChatGPT (platform.openai.com/plugins). Only the listed files go in the ZIP.

  python3 scripts/package-sadhan-chatgpt.py OUT.zip           # submission: the demo video URL must be set
  python3 scripts/package-sadhan-chatgpt.py OUT.zip --draft   # allows the placeholder, for a dry run
"""
import json, re, sys, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / 'plugins' / 'sadhan-chatgpt'
FILES = ('plugin.json', 'mcp.json', 'assets/logo.png')
HTTPS = re.compile(r'^https://[^\s@]+$')

def check(draft: bool) -> list[str]:
    bad = []
    p = json.loads((ROOT / 'plugin.json').read_text()); m = json.loads((ROOT / 'mcp.json').read_text())
    if not re.fullmatch(r'[a-z0-9]+(-[a-z0-9]+)*', p['name']) or len(p['name']) > 64: bad.append('name: lowercase letters, numbers and single hyphens')
    o = p['extensions']['com.openai']; i = o['interface']; r = o['review']
    for field, limit in (('displayName', 30), ('shortDescription', 30), ('longDescription', 4000), ('developerName', 80)):
        if not i.get(field) or len(i[field]) > limit: bad.append(f'{field}: required, at most {limit} characters (has {len(i.get(field) or "")})')
    if len(i.get('capabilities', [])) > 20 or any(len(c) > 120 for c in i.get('capabilities', [])): bad.append('capabilities: at most 20, 120 characters each')
    if len(i.get('defaultPrompt', [])) > 3 or any(len(c) > 128 for c in i.get('defaultPrompt', [])): bad.append('defaultPrompt: at most 3, 128 characters each')
    for field in ('websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL'):
        if not HTTPS.match(i.get(field, '')) or len(i[field]) > 1024: bad.append(f'{field}: required HTTPS URL')
    for word in ('MCP', 'Plugin'):
        if word.lower() in i['displayName'].lower(): bad.append(f'displayName must not contain "{word}"')
    if len(r['test_cases']['positive']) != 5 or len(r['test_cases']['negative']) != 3: bad.append('test cases: exactly 5 positive and 3 negative')
    for c in r['test_cases']['positive']:
        if not all(c.get(k) for k in ('description', 'prompt', 'tools_triggered', 'expected_behavior')): bad.append(f'positive case incomplete: {c.get("description")}')
    demo = r.get('demo_recording_url', '')
    if not HTTPS.match(demo) and not (draft and demo.startswith('REPLACE_')): bad.append('demo_recording_url: set a reviewer-accessible HTTPS video link')
    if 'test_credentials' in json.dumps(p) or 'reviewer_instructions' in json.dumps(p): bad.append('reviewer credentials go in the dashboard, not the ZIP')
    for name, server in m['mcpServers'].items():
        a = server['extensions']['com.openai']['auth']
        if server['type'] != 'streamable-http' or not HTTPS.match(server['url']): bad.append(f'{name}: streamable-http over HTTPS')
        if a['type'] != 'oauth' or a['client'] != {'mode': 'dcr'} or not all(HTTPS.match(a[k]) for k in ('authorizationUrl', 'tokenUrl', 'registrationUrl')): bad.append(f'{name}: OAuth with dynamic client registration')
        if server.get('headers'): bad.append(f'{name}: no fixed headers in a public submission')
    for f in FILES:
        if not (ROOT / f).is_file(): bad.append(f'missing {f}')
    if (ROOT / 'assets/logo.png').read_bytes()[:8] != b'\x89PNG\r\n\x1a\n': bad.append('logo must be a PNG')
    return bad

def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith('--')]; draft = '--draft' in sys.argv
    if len(args) != 1: sys.exit(__doc__)
    bad = check(draft)
    if bad: sys.exit('Not ready:\n- ' + '\n- '.join(bad))
    with zipfile.ZipFile(args[0], 'x', zipfile.ZIP_DEFLATED) as z:
        for f in FILES:
            info = zipfile.ZipInfo(f, date_time=(2026, 12, 21, 0, 0, 0)); info.compress_type = zipfile.ZIP_DEFLATED
            z.writestr(info, (ROOT / f).read_bytes())
    print(f'Wrote {args[0]}' + (' (draft: demo video URL still a placeholder)' if draft else ''))

main()
