"""Mutation tests: the validator must PASS the real template and CATCH each deliberate defect."""
import pathlib
import unittest
from validate_template import validate

TEXT = (pathlib.Path(__file__).parent / 'template.yaml').read_text(encoding='utf8')


def errors_for(old, new, count=1):
    assert old in TEXT, f'mutation anchor missing: {old!r}'
    return validate(TEXT.replace(old, new, count))[0]


class TemplateValidation(unittest.TestCase):
    def test_real_template_is_clean(self):
        errs, _, tpl = validate(TEXT)
        self.assertEqual(errs, [])
        self.assertGreater(len(tpl['Resources']), 25)

    def test_catches_dangling_references(self):
        self.assertTrue(any('unknown reference' in e for e in errors_for('SubnetId: !Select [0, !Ref SubnetIds]', 'SubnetId: !Select [0, !Ref NoSuchParam]')))
        self.assertTrue(any('GetAtt on unknown' in e for e in errors_for('Resource: !GetAtt JobsQueue.Arn\n              - Sid: WriteOwnLogs', 'Resource: !GetAtt Ghost.Arn\n              - Sid: WriteOwnLogs')))
        self.assertTrue(any('undefined condition' in e for e in errors_for('!If [UseCloudFront, !Sub', '!If [NoSuchCondition, !Sub')))
        self.assertTrue(any('DependsOn unknown' in e for e in errors_for('DependsOn: Database', 'DependsOn: Nothing')))

    def test_catches_misplaced_condition_functions(self):
        self.assertTrue(any('only valid inside Conditions' in e for e in errors_for('DeletionProtection: !If [DbProtected, true, false]', "DeletionProtection: !Equals [!Ref DbDeletionProtection, 'true']")))

    def test_catches_over_broad_iam(self):
        self.assertTrue(any('Action "*"' in e for e in errors_for("Action: 'sqs:SendMessage'\n                Resource: !GetAtt JobsQueue.Arn\n              - Sid: WriteOwnLogs", "Action: '*'\n                Resource: !GetAtt JobsQueue.Arn\n              - Sid: WriteOwnLogs")))
        self.assertTrue(any('wildcard action' in e for e in errors_for("Action: 'sqs:SendMessage'\n                Resource: !GetAtt JobsQueue.Arn\n              - Sid: WriteOwnLogs", "Action: 'sqs:*'\n                Resource: !GetAtt JobsQueue.Arn\n              - Sid: WriteOwnLogs")))
        self.assertTrue(any('Resource "*"' in e for e in errors_for("Action: 'sqs:SendMessage'\n                Resource: !GetAtt JobsQueue.Arn\n              - Sid: WriteOwnLogs", "Action: 'sqs:SendMessage'\n                Resource: '*'\n              - Sid: WriteOwnLogs")))

    def test_catches_hard_coded_environment_values(self):
        self.assertTrue(any('hard-coded' in e for e in errors_for('RepoRef: { Type: String, Default: main }', 'RepoRef: { Type: String, Default: ap-south-1 }')))
        self.assertTrue(any('12-digit' in e for e in errors_for('Default: sarathi, AllowedPattern', 'Default: sarathi, Comment: 123456789012, AllowedPattern')))
        self.assertTrue(any('access key' in e for e in errors_for('RepoRef: { Type: String, Default: main }', 'RepoRef: { Type: String, Default: AKIAABCDEFGHIJKLMNOP }')))

    def test_catches_unsafe_data_stores(self):
        self.assertTrue(any('publicly accessible' in e for e in errors_for('PubliclyAccessible: false', 'PubliclyAccessible: true')))
        self.assertTrue(any('encrypted' in e for e in errors_for('StorageEncrypted: true', 'StorageEncrypted: false')))
        self.assertTrue(any('DeletionPolicy' in e for e in errors_for('    DeletionPolicy: Snapshot\n    UpdateReplacePolicy: Snapshot\n', '')))
        self.assertTrue(any('not encrypted with the customer key' in e for e in errors_for('Properties: { KmsKeyId: !Ref DataKey, GenerateSecretString: { PasswordLength: 64, ExcludePunctuation: true } }\n  JwtRefreshSecret', 'Properties: { GenerateSecretString: { PasswordLength: 64, ExcludePunctuation: true } }\n  JwtRefreshSecret')))
        self.assertTrue(any('queue is not encrypted' in e for e in errors_for('Properties: { MessageRetentionPeriod: 1209600, SqsManagedSseEnabled: true }', 'Properties: { MessageRetentionPeriod: 1209600 }')))
        self.assertTrue(any('dead-letter' in e for e in errors_for('RedrivePolicy: {', 'IgnoredPolicy: {')))

    def test_catches_unsafe_instance_and_network(self):
        self.assertTrue(any('IMDSv2' in e for e in errors_for('HttpTokens: required', 'HttpTokens: optional')))
        self.assertTrue(any('root volume' in e for e in errors_for('Encrypted: true, KmsKeyId: !Ref DataKey', 'Encrypted: false')))
        self.assertTrue(any('world-open' in e for e in errors_for('Properties: { GroupId: !Ref AppSecurityGroup, IpProtocol: tcp, FromPort: 80, ToPort: 80, SourcePrefixListId: !Ref CloudFrontPrefixListId', 'Properties: { GroupId: !Ref AppSecurityGroup, IpProtocol: tcp, FromPort: 22, ToPort: 22, CidrIp: 0.0.0.0/0')))


if __name__ == '__main__':
    unittest.main()
