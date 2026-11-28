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
"$checks_python" -c 'from cfnlint.runner import main; main()' --regions us-east-2 --template infra/study-resources.yaml infra/backend-identity.yaml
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

template, errors = decode('infra/backend-identity.yaml')
if errors:
    raise SystemExit('Could not parse backend identity template for security checks.')
rules = Path('infra/backend-identity.guard').read_text()
outcome, result = status(template)
if outcome != 'PASS':
    print(json.dumps(result, indent=2))
    raise SystemExit('Backend identity security rules failed.')

for mutation in ('public_trust', 'wrong_source_account', 'wide_source', 'wide_policy',
                 'extra_policy', 'bedrock_action', 'bedrock_model', 'bedrock_project',
                 'extra_bedrock_resource', 'wide_resource', 'wrong_region', 'lost_certificate',
                 'lost_attachment', 'lost_credential_policy', 'unrestricted_policy_parameter'):
    unsafe = copy.deepcopy(template)
    role = unsafe['Resources']['BackendStorageRole']['Properties']
    trust = role['AssumeRolePolicyDocument']['Statement'][0]
    invocation = role['Policies'][0]['PolicyDocument']['Statement'][0]
    if mutation == 'public_trust':
        trust['Principal'] = '*'
    elif mutation == 'wrong_source_account':
        trust['Condition']['StringEquals']['aws:SourceAccount'] = '000000000000'
    elif mutation == 'wide_source':
        trust['Condition']['ArnEquals']['aws:SourceArn'] = '*'
    elif mutation == 'wide_policy':
        role['ManagedPolicyArns'][0] = 'arn:aws:iam::aws:policy/AdministratorAccess'
    elif mutation == 'extra_policy':
        role['Policies'].append({'PolicyName': 'BroadAccess', 'PolicyDocument': {
            'Version': '2012-10-17', 'Statement': [{'Effect': 'Allow', 'Action': '*', 'Resource': '*'}]}})
    elif mutation == 'bedrock_action':
        invocation['Action'] = 'bedrock:*'
    elif mutation == 'bedrock_model':
        invocation['Resource'][0]['Fn::Sub'] = 'arn:${AWS::Partition}:bedrock:${AWS::Region}::foundation-model/*'
    elif mutation == 'bedrock_project':
        invocation['Resource'][1]['Fn::Sub'] = 'arn:${AWS::Partition}:bedrock:${AWS::Region}:${AWS::AccountId}:project/*'
    elif mutation == 'extra_bedrock_resource':
        invocation['Resource'].append('*')
    elif mutation == 'wide_resource':
        unsafe['Resources']['BackendCredentialPolicy']['Properties']['PolicyDocument']['Statement'][0]['Resource'] = '*'
    elif mutation == 'wrong_region':
        unsafe['Rules']['SelectedRegionOnly']['Assertions'][0]['Assert']['Fn::Equals'][1] = 'us-east-1'
    elif mutation == 'lost_certificate':
        unsafe['Resources']['BackendCertificate']['UpdateReplacePolicy'] = 'Delete'
    elif mutation == 'lost_attachment':
        unsafe['Resources']['BackendCertificatePolicyAttachment']['UpdateReplacePolicy'] = 'Delete'
    elif mutation == 'lost_credential_policy':
        unsafe['Resources']['BackendCredentialPolicy']['DeletionPolicy'] = 'Delete'
    else:
        unsafe['Parameters']['BackendResourcesPolicyArn']['AllowedPattern'] = '.*'
    if status(unsafe)[0] != 'FAIL':
        raise SystemExit(f'Backend identity negative check did not reject {mutation}.')
print('Backend identity template: schema and security checks passed; unsafe mutations rejected.')
PY
