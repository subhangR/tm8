"""Retain test names, statuses and counts only; never fixture values or stack traces."""
import json
import pathlib
import subprocess
import sys

source, target = map(pathlib.Path, sys.argv[1:3])
report = json.loads(source.read_text())
root = pathlib.Path(__file__).resolve().parents[2]
files = []
for suite in report['testResults']:
    path = pathlib.Path(suite['name'])
    files.append({
        'file': str(path.relative_to(root)),
        'status': suite['status'],
        'tests': [{'name': test['fullName'], 'status': test['status']}
                  for test in suite['assertionResults']],
    })
output = {
    'reviewedHeadAtReceipt': subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip(),
    'counts': {key: report[key] for key in ['numTotalTests', 'numPassedTests', 'numFailedTests', 'numPendingTests']},
    'files': files,
}
if len(sys.argv) > 3:
    sha = subprocess.check_output(['git', 'rev-parse', sys.argv[3]], text=True).strip()
    subprocess.run(['git', 'diff', '--exit-code', sha, '--', '.', ':!review/a2'], check=True)
    output['reviewedProductTarget'] = sha
target.write_text(json.dumps(output, indent=2) + '\n')
print(json.dumps({'counts': output['counts'], 'files': len(files), 'failed': [f['file'] for f in files if f['status'] != 'passed']}))
