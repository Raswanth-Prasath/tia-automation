import { describe, expect, it } from 'vitest';
import { formatTime, newStudy, openStudy, parseTime, saveStudy } from '../../src/study/study.ts';
import { calculate } from '../../src/study/results.ts';
import { study } from './fixture.ts';

describe('times as typed', () => {
  it.each([['7:00 AM', 420], ['12:15 am', 15], ['12:00 PM', 720], ['4:30p', 990], ['16:30', 990], ['24:00', 1440]])('reads %s', (text, minutes) => {
    expect(parseTime(text)).toBe(minutes);
  });
  it.each(['', '7', '7:60 AM', '13:00 PM', '0:15 AM', '24:15', 'noon'])('refuses "%s"', (text) => {
    expect(parseTime(text)).toBeNull();
  });
  it('writes them with AM and PM', () => {
    expect([0, 420, 720, 1005].map(formatTime)).toEqual(['12:00 AM', '7:00 AM', '12:00 PM', '4:45 PM']);
  });
});

describe('a saved study', () => {
  it('opens as it was saved', () => {
    const s = study({ corrections: { 'c1|Vehicles|2|NBL': { value: '5', reason: 'Recount' } } });
    expect(openStudy(saveStudy(s))).toEqual(s);
  });
  it('from version 1 opens with the new settings empty', () => {
    const { settingsConfirmed, countYear, futureYears, heldNode, roundUp, developments, routeNetwork, uncountedPhf, uncountedTrucks, restrictions, exported, scopeNodes, typedIntersections, agency, scopeAgreed, merged, improvements, ...old } = study();
    const opened = openStudy(JSON.stringify({ ...old, version: 1, cutoff: 25, defaultTruckPercent: 3 }));
    expect(opened).toEqual(study({ cutoff: '25', defaultTruckPercent: '3' }));
    expect(() => openStudy(JSON.stringify({ ...old, version: 1, cutoff: null }))).toThrow('cutoff');
  });
  it('from version 3 keeps the confirmed rates, and moves two settings to each land use', () => {
    const { scopeNodes, typedIntersections, agency, scopeAgreed, merged, improvements, ...old } = study();
    const year = { id: 'y1', year: '2040', rate: '2', method: 'compounded', source: '', network: 'n1' };
    const landUse = { id: 'u1', name: 'Shops', code: '', size: '', unit: '', openingYear: '2035', alreadyCounted: '', source: '', trips: {}, ite: null };
    const development = { id: 'd1', name: 'Site', kind: 'site', capture: false, routing: 'percent', gateways: {}, outside: '', driveways: {}, routes: [], passBy: {} };
    const opened = openStudy(JSON.stringify({
      ...old, version: 3, futureYears: [{ ...year, confirmed: JSON.stringify([2030, 2040, 2, 'compounded']) }],
      developments: [{ ...development, net: true, passByInput: 'percent', landUses: [landUse] }],
    }));
    expect(calculate(opened).future.years[0]!.confirmed).toBe(true);
    expect(opened.developments).toEqual([{ ...development, name: 'Proposed development', landUses: [{ ...landUse, daily: '', net: true, passByInput: 'percent' }] }]);
  });
  it('is refused when it is something else, another version or damaged', () => {
    expect(() => openStudy('a,b')).toThrow('not a saved study');
    expect(() => openStudy('{}')).toThrow('not a saved study');
    expect(() => openStudy(JSON.stringify({ ...newStudy(), version: 5 }))).toThrow('another version');
    expect(() => openStudy(JSON.stringify({ ...newStudy(), periods: undefined }))).toThrow('periods');
  });
});
