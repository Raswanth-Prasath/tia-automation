import { describe, expect, it } from 'vitest';
import { formatTime, newStudy, openStudy, parseTime, saveStudy } from '../../src/study/study.ts';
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
    const { settingsConfirmed, countYear, futureYears, heldNode, roundUp, developments, routeNetwork, uncountedPhf, uncountedTrucks, restrictions, exported, ...old } = study();
    const opened = openStudy(JSON.stringify({ ...old, version: 1, cutoff: 25, defaultTruckPercent: 3 }));
    expect(opened).toEqual(study({ cutoff: '25', defaultTruckPercent: '3' }));
    expect(() => openStudy(JSON.stringify({ ...old, version: 1, cutoff: null }))).toThrow('cutoff');
  });
  it('is refused when it is something else, another version or damaged', () => {
    expect(() => openStudy('a,b')).toThrow('not a saved study');
    expect(() => openStudy('{}')).toThrow('not a saved study');
    expect(() => openStudy(JSON.stringify({ ...newStudy(), version: 4 }))).toThrow('another version');
    expect(() => openStudy(JSON.stringify({ ...newStudy(), periods: undefined }))).toThrow('periods');
  });
});
