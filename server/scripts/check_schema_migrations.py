"""Cross-checks prisma/schema.prisma against prisma/migrations/*/migration.sql (tables, columns, types, nullability, unique
indexes, indexes, enums). It is NOT `prisma migrate diff` (Prisma is not needed to run it): it catches hand-written-SQL drift.
Usage: python3 scripts/check_schema_migrations.py [path-to-prisma-dir]"""
import re, glob, sys, pathlib
ROOT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent / 'prisma'
schema = (ROOT / 'schema.prisma').read_text(encoding='utf8')
sql = '\n'.join(open(f, encoding='utf8').read() for f in sorted(glob.glob(str(ROOT / 'migrations/*/migration.sql'))))
models = {}
for m in re.finditer(r'^model (\w+) \{(.*?)^\}', schema, re.S | re.M):
    cols = {}; uniques = []; idx = []
    for line in m.group(2).splitlines():
        line = line.split('//')[0].strip()
        if not line or line.startswith('@@'):
            u = re.match(r'@@unique\(\[([^\]]+)\]', line)
            if u: uniques.append([x.strip() for x in u.group(1).split(',')])
            i = re.match(r'@@index\(\[([^\]]+)\]', line)
            if i: idx.append([x.strip() for x in i.group(1).split(',')])
            continue
        f = re.match(r'(\w+)\s+(\w+)(\[\])?(\?)?(.*)', line)
        if not f: continue
        name, typ, arr, opt, rest = f.groups()
        if arr or '@relation' in rest: continue
        if typ[0].isupper() and typ not in ('String','Int','Boolean','DateTime','Json','BigInt','Decimal') and typ not in re.findall(r'^enum (\w+)', schema, re.M): continue
        cols[name] = {'type': typ, 'nullable': bool(opt), 'default': '@default' in rest, 'updatedAt': '@updatedAt' in rest}
    models[m.group(1)] = {'cols': cols, 'unique': uniques, 'index': idx}
enums = set(re.findall(r'^enum (\w+)', schema, re.M))
errors = []
SQLT = {'String':'TEXT','Int':'INTEGER','Boolean':'BOOLEAN','DateTime':'TIMESTAMP(3)','Json':'JSONB','BigInt':'BIGINT','Decimal':'DECIMAL'}
def table_cols(name):
    out = {}
    t = re.search(r'CREATE TABLE "%s" \((.*?)\n\);' % name, sql, re.S)
    if t:
        for line in t.group(1).splitlines():
            l = re.match(r'\s+"(\w+)" (.+?)(,?)$', line.strip().join(['  ','']) if False else '  ' + line.strip())
            if l and not line.strip().startswith('CONSTRAINT'):
                out[l.group(1)] = l.group(2)
    for a in re.finditer(r'ALTER TABLE "%s" (.*?);' % name, sql, re.S):
        for c in re.finditer(r'ADD COLUMN\s+"(\w+)" ([^,]+)', a.group(1)):
            out[c.group(1)] = c.group(2).strip()
    return out
checked = 0
for name, m in models.items():
    cols = table_cols(name)
    if not cols: errors.append(f'{name}: no CREATE TABLE / ADD COLUMN found in migrations'); continue
    for c, d in m['cols'].items():
        if c not in cols: errors.append(f'{name}.{c}: in schema.prisma but not in any migration'); continue
        s = cols[c]; checked += 1
        want = SQLT.get(d['type'], f'"{d["type"]}"')
        if d['type'] == 'Decimal': ok = s.startswith('DECIMAL')
        else: ok = s.startswith(want)
        if not ok: errors.append(f'{name}.{c}: type {s!r} != {want}')
        notnull = 'NOT NULL' in s
        if d['nullable'] and notnull: errors.append(f'{name}.{c}: schema optional but SQL NOT NULL')
        if not d['nullable'] and not notnull: errors.append(f'{name}.{c}: schema required but SQL nullable')
        if not d['nullable'] and not d['default'] and not d['updatedAt'] and 'DEFAULT' in s and d['type'] != 'DateTime': pass
    for c in cols:
        if c not in m['cols'] and not re.search(rf'^\s*{c}\s', '\n'.join(re.findall(r'^model %s \{.*?^\}' % name, schema, re.S | re.M)), re.M):
            errors.append(f'{name}.{c}: in migration but not in schema.prisma')
    for u in m['unique']:
        key = '_'.join(u)
        if not re.search(r'CREATE UNIQUE INDEX "%s_%s_key"' % (name, key), sql): errors.append(f'{name}: unique({", ".join(u)}) has no matching unique index')
    for i in m['index']:
        key = '_'.join(i)
        if not re.search(r'CREATE INDEX "%s_%s_idx"' % (name, key), sql): errors.append(f'{name}: index({", ".join(i)}) has no matching index')
# enums
for e in enums:
    vals = re.search(r'^enum %s \{(.*?)^\}' % e, schema, re.S | re.M).group(1).split()
    m = re.search(r'CREATE TYPE "%s" AS ENUM \((.*?)\);' % e, sql)
    if not m: errors.append(f'enum {e}: no CREATE TYPE'); continue
    sv = re.findall(r"'(\w+)'", m.group(1))
    if sorted(sv) != sorted(vals): errors.append(f'enum {e}: values differ {sv} vs {vals}')
# relation targets exist
for m in re.finditer(r'@relation\(fields: \[(\w+)\], references: \[(\w+)\]', schema):
    pass
for t in re.findall(r'^\s+\w+\s+(\w+)\??\s+@relation', schema, re.M):
    if t not in models: errors.append(f'relation target {t} is not a model')
print(f'{len(models)} models, {len(enums)} enums, {checked} columns compared')
for e in errors: print('MISMATCH', e)
print('RESULT:', 'consistent' if not errors else f'{len(errors)} problems')
sys.exit(1 if errors else 0)
