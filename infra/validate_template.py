#!/usr/bin/env python3
"""Structural validator for infra/template.yaml. It is NOT CloudFormation: it cannot prove the stack deploys. It catches the
mistakes that are easy to make by hand and expensive to find during a deploy: dangling !Ref / !GetAtt / !Sub names, undefined
conditions, Fn::Equals/Fn::Not used outside Conditions, over-broad IAM, hard-coded account ids / regions / keys, missing
retention on data resources, secrets without a KMS key, public database. Run: python3 infra/validate_template.py [template]"""
import re
import sys
import yaml

PSEUDO = {'AWS::Region', 'AWS::AccountId', 'AWS::Partition', 'AWS::StackName', 'AWS::StackId', 'AWS::URLSuffix', 'AWS::NoValue', 'AWS::NotificationARNs'}
# IAM actions that genuinely do not support resource-level permissions (each is justified in the template next to its use)
STAR_RESOURCE_OK = {'transcribe:StartStreamTranscription', 'polly:SynthesizeSpeech'}


class Loader(yaml.SafeLoader):
    pass


def _tag(name):
    def ctor(loader, node):
        if isinstance(node, yaml.ScalarNode):
            val = loader.construct_scalar(node)
        elif isinstance(node, yaml.SequenceNode):
            val = loader.construct_sequence(node, deep=True)
        else:
            val = loader.construct_mapping(node, deep=True)
        return {name: val}
    return ctor


for t in ['Ref', 'Sub', 'GetAtt', 'If', 'Equals', 'Not', 'And', 'Or', 'Select', 'Join', 'Split', 'Base64', 'FindInMap', 'GetAZs', 'ImportValue', 'Cidr']:
    Loader.add_constructor(f'!{t}', _tag('Ref' if t == 'Ref' else f'Fn::{t}'))


def walk(node, fn, path=''):
    fn(node, path)
    if isinstance(node, dict):
        for k, v in node.items():
            walk(v, fn, f'{path}/{k}')
    elif isinstance(node, list):
        for i, v in enumerate(node):
            walk(v, fn, f'{path}[{i}]')


def validate(text):
    errors, warnings = [], []
    tpl = yaml.load(text, Loader)  # noqa: S506 - SafeLoader subclass
    params, res, conds, outs = tpl.get('Parameters', {}), tpl.get('Resources', {}), tpl.get('Conditions', {}), tpl.get('Outputs', {})
    names = set(params) | set(res)

    def check_name(n, where):
        if n not in names and n not in PSEUDO:
            errors.append(f'{where}: unknown reference "{n}"')

    for pth, section in (('Resources', res), ('Outputs', outs)):
        def visit(node, path, pth=pth):
            if isinstance(node, dict) and len(node) == 1:
                (k, v), = node.items()
                if k == 'Ref' and isinstance(v, str):
                    check_name(v, f'{pth}{path}')
                elif k == 'Fn::GetAtt':
                    target = v.split('.')[0] if isinstance(v, str) else v[0]
                    if target not in res:
                        errors.append(f'{pth}{path}: GetAtt on unknown resource "{target}"')
                elif k == 'Fn::Sub':
                    body, local = (v, {}) if isinstance(v, str) else (v[0], v[1] if len(v) > 1 else {})
                    for var in re.findall(r'\$\{([^!}][^}]*)\}', body if isinstance(body, str) else ''):
                        base = var.split('.')[0]
                        if base not in local:
                            check_name(base, f'{pth}{path} (Sub)')
                elif k == 'Fn::If':
                    if v[0] not in conds:
                        errors.append(f'{pth}{path}: undefined condition "{v[0]}"')
                elif k in ('Fn::Equals', 'Fn::Not', 'Fn::And', 'Fn::Or'):
                    errors.append(f'{pth}{path}: {k} is only valid inside Conditions (use Fn::If)')
        walk(section, visit, f'/{pth}' if False else '')
    for rname, r in res.items():
        c = r.get('Condition')
        if c and c not in conds:
            errors.append(f'Resources/{rname}: undefined Condition "{c}"')
        deps = r.get('DependsOn', [])
        for d in ([deps] if isinstance(deps, str) else deps):
            if d not in res:
                errors.append(f'Resources/{rname}: DependsOn unknown "{d}"')
    for oname, o in outs.items():
        c = o.get('Condition')
        if c and c not in conds:
            errors.append(f'Outputs/{oname}: undefined Condition "{c}"')

    # --- IAM least privilege
    def iam(node, path):
        if isinstance(node, dict) and 'Effect' in node and 'Action' in node and node.get('Effect') == 'Allow':
            acts = node['Action'] if isinstance(node['Action'], list) else [node['Action']]
            resource = node.get('Resource')
            for a in acts:
                if a in ('*', '*:*'):
                    errors.append(f'{path}: Allow with Action "*"')
                elif a.endswith(':*') and a != 'kms:*':
                    errors.append(f'{path}: service-wide wildcard action "{a}"')
                elif a == 'kms:*' and 'AccountAdministration' not in str(node.get('Sid')):
                    errors.append(f'{path}: kms:* outside the key-policy root statement')
            res_list = resource if isinstance(resource, list) else [resource]
            if any(r == '*' for r in res_list) and not all(a in STAR_RESOURCE_OK for a in acts) and 'AccountAdministration' not in str(node.get('Sid')):
                errors.append(f'{path}: Resource "*" for actions {acts}')
    walk(res, iam, 'Resources')

    # --- hard-coded environment specifics
    flat = text
    if re.search(r'(?<![\w-])\d{12}(?![\w-])', flat):
        errors.append('a 12-digit number (possible AWS account id) appears in the template')
    if re.search(r'AKIA[0-9A-Z]{12,}|ASIA[0-9A-Z]{12,}|aws_secret_access_key', flat, re.I):
        errors.append('something that looks like an AWS access key appears in the template')
    if re.search(r"\b(us|eu|ap|sa|ca|me|af)-(east|west|south|north|central|southeast|northeast)-\d\b", flat):
        errors.append('a concrete AWS region name is hard-coded (use ${AWS::Region} or a parameter)')

    # --- data safety
    for rname, r in res.items():
        t, p = r['Type'], r.get('Properties', {})
        if t == 'AWS::RDS::DBInstance':
            if r.get('DeletionPolicy') not in ('Snapshot', 'Retain'):
                errors.append(f'{rname}: database needs DeletionPolicy Snapshot/Retain')
            if p.get('PubliclyAccessible') is not False:
                errors.append(f'{rname}: database must not be publicly accessible')
            if p.get('StorageEncrypted') is not True:
                errors.append(f'{rname}: database storage must be encrypted')
            if not p.get('BackupRetentionPeriod'):
                errors.append(f'{rname}: automated backups must be enabled')
        if t == 'AWS::SecretsManager::Secret' and 'KmsKeyId' not in p:
            errors.append(f'{rname}: secret is not encrypted with the customer key')
        if t == 'AWS::SecretsManager::Secret' and 'GenerateSecretString' not in p and 'SecretString' in p:
            errors.append(f'{rname}: a secret value is written in the template')
        if t == 'AWS::SQS::Queue' and not (p.get('SqsManagedSseEnabled') or p.get('KmsMasterKeyId')):
            errors.append(f'{rname}: queue is not encrypted')
        if t == 'AWS::EC2::Instance':
            md = p.get('MetadataOptions', {})
            if md.get('HttpTokens') != 'required':
                errors.append(f'{rname}: IMDSv2 must be required')
            if any(b.get('Ebs', {}).get('Encrypted') is not True for b in p.get('BlockDeviceMappings', [])):
                errors.append(f'{rname}: root volume must be encrypted')
        if t == 'AWS::EC2::SecurityGroup':
            for ing in p.get('SecurityGroupIngress', []):
                if ing.get('CidrIp') in ('0.0.0.0/0',) and ing.get('FromPort') not in (80, 443):
                    errors.append(f'{rname}: world-open ingress on port {ing.get("FromPort")}')
        if t == 'AWS::EC2::SecurityGroupIngress' and p.get('CidrIp') == '0.0.0.0/0':
            errors.append(f'{rname}: world-open ingress')
    if not any(r['Type'] == 'AWS::SQS::Queue' and 'RedrivePolicy' in r.get('Properties', {}) for r in res.values()):
        errors.append('no queue has a dead-letter redrive policy')
    if not any(r['Type'] == 'AWS::CloudWatch::Alarm' for r in res.values()):
        errors.append('no CloudWatch alarms defined')
    return errors, warnings, tpl


if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else 'infra/template.yaml'
    errs, warns, t = validate(open(path, encoding='utf8').read())
    for w in warns:
        print('WARN ', w)
    for e in errs:
        print('ERROR', e)
    print(f'{len(t["Resources"])} resources, {len(t["Parameters"])} parameters, {len(errs)} errors')
    sys.exit(1 if errs else 0)
