import { describe, it, expect } from 'vitest';
import { rankMatches, decideMatch, normalizeName, nameScore } from '../../src/ai/matching.js';

const cust = (names) => names.map((name, i) => ({ id: String(i), name }));
const decide = (q, names) => decideMatch(rankMatches(q, cust(names)));

describe('customer matching (test 20 support)', () => {
  it('exact match wins even when similar names exist', () => {
    const r = decide('Ramesh', ['Ramesh', 'Rakesh', 'Suresh']);
    expect(r.status).toBe('EXACT');
    expect(r.match.name).toBe('Ramesh');
  });
  it('Ramesh vs Rakesh is close but never an auto-match (score < 0.9)', () => {
    expect(nameScore('ramesh', 'rakesh')).toBeLessThan(0.9);
    const r = decide('Ramesh', ['Rakesh']);
    expect(r.status).toBe('FUZZY'); // service layer turns low-score FUZZY into a choose-customer prompt
    expect(r.match.score).toBeLessThan(0.9);
  });
  it('several similar names -> ambiguous list', () => {
    const r = decide('Ramesh', ['Ramesh Kumar', 'Ramesh Gupta', 'Suresh']);
    expect(r.status).toBe('AMBIGUOUS');
    expect(r.matches.map((m) => m.name).sort()).toEqual(['Ramesh Gupta', 'Ramesh Kumar']);
  });
  it('unknown name -> NONE', () => {
    expect(decide('Vikram', ['Ramesh', 'Suresh']).status).toBe('NONE');
  });
  it('spelling variants match (aa/a, ee/i, sh/s)', () => {
    expect(decide('Suneeta', ['Sunita', 'Meena']).match.name).toBe('Sunita');
    expect(decide('Imraan', ['Imran']).match.name).toBe('Imran');
    expect(decide('Sureesh', ['Suresh']).match.name).toBe('Suresh');
  });
  it('Devanagari names match Roman names', () => {
    expect(decide('रमेश', ['Ramesh', 'Rakesh']).match.name).toBe('Ramesh');
    expect(decide('सुनीता', ['Sunita', 'Meena']).match.name).toBe('Sunita');
  });
  it('honorifics are ignored', () => {
    expect(normalizeName('Ramesh ji')).toBe('ramesh');
    expect(decide('Ramesh bhai', ['Ramesh']).status).toBe('EXACT');
  });
  it('product aliases', () => {
    const items = [{ id: 'p1', name: 'Cheeni', aliases: ['sugar', 'चीनी'] }, { id: 'p2', name: 'Chawal', aliases: ['rice'] }];
    expect(decideMatch(rankMatches('sugar', items)).match.id).toBe('p1');
    expect(decideMatch(rankMatches('rice', items)).match.id).toBe('p2');
  });
});
