// Deterministic JSON serialisation (RFC 8785 style, restricted). The bytes produced here are what gets HMAC'd,
// so it must be stable and must reject anything ambiguous.
//   - keys sorted by UTF-16 code units, no whitespace
//   - strings NFC-normalised
//   - undefined / functions / symbols / BigInt / Date / class instances are rejected (callers convert explicitly)
//   - JS numbers are rejected unless `allowNumbers` (approval intents use decimal STRINGS; audit records may carry integers)
export class CanonicalError extends Error {}

export function canonicalize(value, { allowNumbers = false } = {}) {
  const walk = (v, path) => {
    if (v === null) return 'null';
    switch (typeof v) {
      case 'boolean': return v ? 'true' : 'false';
      case 'string': return JSON.stringify(v.normalize('NFC'));
      case 'number':
        if (!allowNumbers) throw new CanonicalError(`number not allowed at ${path} (use a decimal string)`);
        if (!Number.isFinite(v)) throw new CanonicalError(`non-finite number at ${path}`);
        return Object.is(v, -0) ? '0' : String(v);
      case 'object': {
        if (Array.isArray(v)) return `[${v.map((x, i) => walk(x, `${path}[${i}]`)).join(',')}]`;
        const proto = Object.getPrototypeOf(v);
        if (proto !== Object.prototype && proto !== null) throw new CanonicalError(`unsupported object at ${path}`);
        const keys = Object.keys(v).sort();
        return `{${keys.map((k) => `${JSON.stringify(k.normalize('NFC'))}:${walk(v[k], `${path}.${k}`)}`).join(',')}}`;
      }
      default: throw new CanonicalError(`unsupported type ${typeof v} at ${path}`);
    }
  }
  return walk(value, '$');
}
