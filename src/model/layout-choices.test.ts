import { describe, expect, it } from 'vitest';
import { cookieLine, DEFAULT_CHOICES, flowColourMode, isTheme, legendOpen, type LayoutChoices, parseChoices, type MapView, themeOf, viewOf, withTheme, withView, writeChoices } from './layout-choices';

// What a page shows when the cookie says nothing it can use. The menu has no value: the frame decides from the window.
const DEFAULTS = { legend: 'expanded', legendFull: 'collapsed', views: {}, groups: {}, rest: [] };

it('has the defaults as its starting choices', () => {
  expect(DEFAULT_CHOICES).toStrictEqual(DEFAULTS);
});

describe('parseChoices', () => {
  it.each<[string, string | undefined]>([
    ['no cookie', undefined],
    ['an empty cookie', ''],
  ])('gives the defaults for %s', (_name, raw) => {
    expect(parseChoices(raw)).toStrictEqual(DEFAULTS);
  });

  it('reads every choice a person can make', () => {
    expect(parseChoices('menu=collapsed&legend=collapsed&legendFull=expanded&view.atlas-b=grid&group.kubescape-saw=open&mapWidth=1119')).toStrictEqual({
      menu: 'collapsed',
      legend: 'collapsed',
      legendFull: 'expanded',
      views: { 'atlas-b': 'grid' },
      groups: { 'kubescape-saw': 'open' },
      mapWidth: 1119,
      rest: [],
    });
  });

  // A cookie from a later version or a broken one: each bad value drops its own key and the page shows the default.
  it('drops a value it cannot read: an unknown fold, an empty one, an unknown view, a width that is not a whole number and an unknown group state', () => {
    expect(parseChoices('menu=sideways&legend=&view.atlas-b=cards&mapWidth=12.5&group.findings=maybe')).toStrictEqual(DEFAULTS);
  });

  it.each<[string, string]>([
    ['white', 'theme=white'],
    ['dark', 'theme=dark'],
  ])('reads the theme %s', (theme, raw) => {
    expect(parseChoices(raw)).toStrictEqual({ ...DEFAULTS, theme });
  });

  it('reads the theme among the other choices a person made', () => {
    expect(parseChoices('menu=collapsed&theme=white&legend=collapsed')).toStrictEqual({
      menu: 'collapsed',
      theme: 'white',
      legend: 'collapsed',
      legendFull: 'collapsed',
      views: {},
      groups: {},
      rest: [],
    });
  });

  // Dark and White are the only two words: React Flow's own word for the bright look, another letter case and an empty
  // value each read as no choice, and the key is dropped, not kept among the keys of a later version.
  it.each(['theme=light', 'theme=WHITE', 'theme='])('reads %s as no choice and keeps nothing of it', (raw) => {
    expect(parseChoices(raw)).toStrictEqual(DEFAULTS);
  });

  it("reads a fold of the Ways in group of a workload's panel", () => {
    expect(parseChoices('group.ways-in=folded').groups).toStrictEqual({ 'ways-in': 'folded' });
  });

  it.each<[string, string]>([
    ['a cookie of 1025 characters', 'a'.repeat(1025)],
    ['a cookie of valid choices and an unknown key that is over the limit', `legend=collapsed&x=${'y'.repeat(1010)}`],
  ])('gives the defaults for %s', (_name, raw) => {
    expect(parseChoices(raw)).toStrictEqual(DEFAULTS);
  });
});

describe('parseChoices at the size limit', () => {
  const withFiller = (filler: number) => `legend=collapsed&x=${'y'.repeat(filler)}`;

  it('reads a cookie of exactly 1024 characters and keeps its unknown key', () => {
    const raw = withFiller(1005);
    expect(raw.length).toBe(1024);
    expect(parseChoices(raw)).toStrictEqual({ legend: 'collapsed', legendFull: 'collapsed', views: {}, groups: {}, rest: [['x', 'y'.repeat(1005)]] });
  });

  it('gives the defaults for a cookie of exactly 1025 characters', () => {
    const raw = withFiller(1006);
    expect(raw.length).toBe(1025);
    expect(parseChoices(raw)).toStrictEqual(DEFAULTS);
  });
});

describe('writeChoices', () => {
  it('keeps a key of a later version when it writes, after the keys it knows', () => {
    expect(writeChoices(parseChoices('menu=collapsed&lines=4of6'))).toBe('menu=collapsed&legend=expanded&legendFull=collapsed&lines=4of6');
  });

  it('writes what it reads, in its own order: menu, legend, legendFull, width, groups, then views oldest first', () => {
    const cookie = 'menu=collapsed&legend=collapsed&legendFull=expanded&mapWidth=1119&group.kubescape-saw=open&view.atlas-a=map&view.atlas-b=grid';
    expect(writeChoices(parseChoices(cookie))).toBe(cookie);
  });

  it('writes the theme right after the menu, before the legend', () => {
    const cookie = 'menu=collapsed&theme=white&legend=collapsed&legendFull=expanded&mapWidth=1119&group.kubescape-saw=open&view.atlas-a=map&view.atlas-b=grid';
    expect(writeChoices(parseChoices(cookie))).toBe(cookie);
  });

  // Choosing a theme must not undo a fold, a view or a group a person already chose.
  it('keeps the menu, the legend, the groups and the views when a theme is chosen', () => {
    const before = parseChoices('menu=collapsed&legend=collapsed&group.ways-in=folded&view.atlas-b=grid');
    expect(writeChoices(withTheme(before, 'white'))).toBe('menu=collapsed&theme=white&legend=collapsed&legendFull=collapsed&group.ways-in=folded&view.atlas-b=grid');
  });

  // The panel shows Ways in first, so its fold is written first among the groups.
  it("writes the Ways in group's fold before every other group's", () => {
    expect(writeChoices({ ...DEFAULT_CHOICES, groups: { 'may-call-it': 'open', 'ways-in': 'folded' } })).toBe('legend=expanded&legendFull=collapsed&group.ways-in=folded&group.may-call-it=open');
  });

  it('stays within the cookie limit by dropping the oldest views first', () => {
    const views: Record<string, MapView> = {};
    for (let i = 0; i < 60; i++) views[`cluster-${String(i).padStart(2, '0')}`] = 'map';
    const written = writeChoices({ ...DEFAULT_CHOICES, views });
    expect([written.length <= 1024, written.includes('view.cluster-00='), written.includes('view.cluster-59=map')]).toStrictEqual([true, false, true]);
  });

  // The theme is written before every view, so when the cookie is full the oldest views go and the theme stays.
  it('keeps the theme when it drops the oldest views to stay within the cookie limit', () => {
    const views: Record<string, MapView> = {};
    for (let i = 0; i < 60; i++) views[`cluster-${String(i).padStart(2, '0')}`] = 'map';
    const written = writeChoices({ ...DEFAULT_CHOICES, views, theme: 'white' });
    expect([written.length <= 1024, written.startsWith('theme=white&'), written.includes('view.cluster-00='), written.includes('view.cluster-59=map')]).toStrictEqual([true, true, false, true]);
  });
});

describe('withTheme', () => {
  it('sets the theme on choices that hold none', () => {
    expect(withTheme(DEFAULT_CHOICES, 'white')).toStrictEqual({ ...DEFAULTS, theme: 'white' });
  });

  it('replaces the theme a person chose before', () => {
    expect(withTheme(parseChoices('theme=white'), 'dark')).toStrictEqual({ ...DEFAULTS, theme: 'dark' });
  });
});

describe('themeOf', () => {
  it('is Dark where no theme was chosen, and the choice where one was', () => {
    expect([themeOf(DEFAULT_CHOICES), themeOf(parseChoices('theme=white'))]).toStrictEqual(['dark', 'white']);
  });
});

describe('flowColourMode', () => {
  it("names each theme with React Flow's own words", () => {
    expect([flowColourMode('dark'), flowColourMode('white')]).toStrictEqual(['dark', 'light']);
  });
});

describe('isTheme', () => {
  it('accepts dark and white and nothing else', () => {
    expect([isTheme('dark'), isTheme('white'), isTheme('light'), isTheme(null), isTheme(undefined)]).toStrictEqual([true, true, false, false, false]);
  });
});

describe('withView', () => {
  it('moves the cluster that was just changed to the end, so it is the last to be dropped', () => {
    const changed = withView(parseChoices('view.atlas-a=map&view.atlas-b=grid'), 'atlas-a', 'grid');
    expect(Object.entries(changed.views)).toStrictEqual([
      ['atlas-b', 'grid'],
      ['atlas-a', 'grid'],
    ]);
  });
});

// A cluster may be named like a property every object has: only a view the person picked for that cluster counts.
describe('viewOf', () => {
  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('gives no view for a cluster named %s when none was picked', (cluster) => {
    expect(viewOf(DEFAULT_CHOICES, cluster)).toBe(undefined);
  });

  it('gives the view picked for a cluster named constructor', () => {
    expect(viewOf(withView(DEFAULT_CHOICES, 'constructor', 'grid'), 'constructor')).toBe('grid');
  });

  it('gives that view back after the cookie is written and read, and still no view for a cluster named toString', () => {
    const read = parseChoices(writeChoices(withView(DEFAULT_CHOICES, 'constructor', 'grid')));
    expect([viewOf(read, 'constructor'), viewOf(read, 'toString')]).toStrictEqual(['grid', undefined]);
  });
});

describe('cookieLine', () => {
  it.each<[boolean, string]>([
    [false, 'netatlas-layout=menu=collapsed; Path=/; Max-Age=31536000; SameSite=Lax'],
    [true, 'netatlas-layout=menu=collapsed; Path=/; Max-Age=31536000; SameSite=Lax; Secure'],
  ])('with secure %s', (secure, expected) => {
    expect(cookieLine('menu=collapsed', secure)).toBe(expected);
  });
});

describe('legendOpen', () => {
  it('starts open on the page and folded in full screen', () => {
    const choices: LayoutChoices = DEFAULT_CHOICES;
    expect([legendOpen(choices, false), legendOpen(choices, true)]).toStrictEqual([true, false]);
  });
});
