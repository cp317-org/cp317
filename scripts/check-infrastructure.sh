#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
checks_python=${CP317_CHECKS_PYTHON:-python3}
if ! "$checks_python" -c 'import sys; raise SystemExit(sys.version_info[:2] != (3, 12))'; then
    printf 'Pinned infrastructure checks require Python 3.12; set CP317_CHECKS_PYTHON to its executable.\n' >&2
    exit 1
fi
if ! "$checks_python" -c 'import cfnlint, guardpycfn' >/dev/null 2>&1; then
    printf 'Infrastructure checks need the pinned local tools. In your virtual environment, run:\n  python -m pip install -r infra/requirements-checks.txt\n' >&2
    exit 1
fi

# These checks use packaged schemas and local rules; they make no AWS calls.
"$checks_python" -c 'from cfnlint.runner import main; main()' --regions us-east-2 --template infra/study-resources.yaml
"$checks_python" - <<'PY'
import copy
import json
from pathlib import Path

from cfnlint.decode import decode
from guardpycfn import validate_with_guard

template, errors = decode('infra/study-resources.yaml')
if errors:
    raise SystemExit('Could not parse storage template for security checks.')
rules = Path('infra/study-resources.guard').read_text()


def status(value):
    result = validate_with_guard(json.dumps(value), rules, verbose=True)
    return result.get('result', {}).get('container', {}).get('FileCheck', {}).get('status'), result


outcome, result = status(template)
if outcome != 'PASS':
    print(json.dumps(result, indent=2))
    raise SystemExit('Storage security rules failed.')

# Confirm the rule runner rejects dangerous changes, not just parses the rules.
for mutation in ('public_access', 'wide_resource', 'wrong_region'):
    unsafe = copy.deepcopy(template)
    if mutation == 'public_access':
        unsafe['Resources']['StudyResourcesBucket']['Properties']['PublicAccessBlockConfiguration']['BlockPublicPolicy'] = False
    elif mutation == 'wide_resource':
        unsafe['Resources']['BackendResourcesPolicy']['Properties']['PolicyDocument']['Statement'][0]['Resource'] = '*'
    else:
        unsafe['Rules']['SelectedRegionOnly']['Assertions'][0]['Assert']['Fn::Equals'][1] = 'us-east-1'
    if status(unsafe)[0] != 'FAIL':
        raise SystemExit(f'Security-rule negative check did not reject {mutation}.')
print('Storage template: schema and security checks passed; unsafe mutations rejected.')
PY
