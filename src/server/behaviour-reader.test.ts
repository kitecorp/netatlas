import { describe, expect, it } from 'vitest';
import outsideTcp from '@/model/fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-tcp-5b4e-9282.json';
import { dataOf, withSpec } from '@/model/fixtures/observed';
import type { ConnectionsSnapshot } from '@/model/connections-status';
import type { RecordRef } from '@/model/kubescape';
import { detailsReader, workloadBehaviour, type ProfileDetails } from './findings-details';
import type { KubeAnswer, KubeGet } from './sources/kube-get';

const API = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1';

/** traffic/client's outside-tcp record, the profile these rows ask for. */
const REF: RecordRef = { namespace: 'traffic', name: 'replicaset-client-7bd77d9764-outside-tcp-5b4e-9282' };
const PROFILE_PATH = '/apis/spdx.softwarecomposition.kubescape.io/v1beta1/namespaces/traffic/containerprofiles/replicaset-client-7bd77d9764-outside-tcp-5b4e-9282';

const ok = (body: unknown): KubeAnswer => ({ type: 'ok', status: 200, body });

/**
 * A GET that answers every path with `answer` and keeps each path asked, in order. The fake of
 * findings-details.test.ts is local to it, so this is the smallest one these rows need: they count every GET,
 * so a reader that listed a profile before getting it would show the list here too.
 */
function fakeGet(answer: (path: string) => KubeAnswer): { get: KubeGet; paths: string[] } {
  const paths: string[] = [];
  return {
    get: {
      get: async (path) => {
        paths.push(path);
        return answer(path);
      },
    },
    paths,
  };
}

/** The paths a reader GETs when asked for these profiles, by name in traffic, one after the other, each answering `answer`. */
async function pathsAfter(asks: readonly (readonly [name: string, revision: string])[], answer: KubeAnswer = ok(outsideTcp)): Promise<string[]> {
  const fake = fakeGet(() => answer);
  const reader = detailsReader(fake.get);
  for (const [name, revision] of asks) await reader.profile({ namespace: 'traffic', name }, revision);
  return fake.paths;
}

/**
 * outside-tcp's record holding `n` items in all: one program, files for the rest but `extra`, and `extra` as Linux
 * capabilities, since the items of every list count together.
 */
function profileOfItems(n: number, extra: readonly string[] = []): unknown {
  return withSpec(outsideTcp, {
    execs: [{ path: '/bin/sh', args: ['sh'] }],
    opens: Array.from({ length: n - 1 - extra.length }, (_, i) => ({ path: `/data/file-${i}`, flags: ['O_RDONLY'] })),
    capabilities: extra,
  });
}

/** The names of the paths asked, after the namespace's `containerprofiles/`. */
const namesOf = (paths: readonly string[]): string[] => paths.map((path) => path.slice(path.lastIndexOf('/') + 1));

/** Each of `n` profiles named `profile-<i>` asked once at revision 1, then the ones in `again`. */
const manyThenAgain = (n: number, again: readonly number[]): [string, string][] =>
  [...Array.from({ length: n }, (_, i) => i), ...again].map((i) => [`profile-${i}`, '1']);

describe('the profile reader', () => {
  it('a profile is asked for once per revision', async () => {
    const fake = fakeGet((path) => (path === PROFILE_PATH ? ok(outsideTcp) : { type: 'failed', reason: `the fake has no answer for ${path}` }));
    const reader = detailsReader(fake.get);

    const kinds = [(await reader.profile(REF, '42')).kind, (await reader.profile(REF, '42')).kind];

    expect({ paths: fake.paths, kinds }).toStrictEqual({ paths: [PROFILE_PATH], kinds: ['read', 'read'] });
  });

  // A profile written again has a new resourceVersion, which the poll already holds.
  it('a rewritten profile is asked for again', async () =>
    expect(
      await pathsAfter([
        [REF.name, '42'],
        [REF.name, '43'],
      ]),
    ).toStrictEqual([PROFILE_PATH, PROFILE_PATH]));

  // The same revision is the same size, so a profile above the cap is not downloaded again on every view; a failed
  // answer says nothing of the next one, so it is asked again.
  it.each<[string, KubeAnswer, number]>([
    ['a profile above the cap is kept', { type: 'too-large' }, 1],
    ['a profile the API server failed to give is asked for again', { type: 'status', status: 500 }, 2],
  ])('%s', async (_name, answer, expected) =>
    expect(
      (
        await pathsAfter(
          [
            [REF.name, '42'],
            [REF.name, '42'],
          ],
          answer,
        )
      ).length,
    ).toBe(expected));

  it('each answer\'s kind', async () => {
    const answers: readonly KubeAnswer[] = [
      { type: 'status', status: 404 },
      { type: 'status', status: 403 },
      { type: 'too-large' },
      { type: 'status', status: 500 },
      // A body with no lists is not a record of a container that did nothing.
      ok({ ...outsideTcp, spec: 'not an object' }),
    ];
    const details: ProfileDetails[] = [];
    for (const answer of answers) details.push(await detailsReader(fakeGet(() => answer).get).profile(REF, '42'));

    expect(details).toStrictEqual([
      { kind: 'gone' },
      { kind: 'forbidden' },
      { kind: 'too-large' },
      { kind: 'unavailable', reason: 'the API server answered 500' },
      { kind: 'unreadable', reason: 'it has no spec' },
    ]);
  });

  // Two namespaces may each hold a record of one name, such as a Deployment of the same name in each.
  it('the same name in two namespaces is asked for twice', async () => {
    const fake = fakeGet(() => ok(outsideTcp));
    const reader = detailsReader(fake.get);

    await reader.profile({ namespace: 'traffic', name: REF.name }, '42');
    await reader.profile({ namespace: 'shop', name: REF.name }, '42');

    expect(fake.paths).toStrictEqual([PROFILE_PATH, `${API}/namespaces/shop/containerprofiles/${REF.name}`]);
  });

  // A profile near the read limit takes several times its size once parsed, so profiles download within the bound the
  // manifests do. Each GET is held until two are open; without the bound the third opens with them.
  it('three profiles asked at once open at most two downloads at a time', async () => {
    let open = 0;
    let most = 0;
    let twoOpen = () => {};
    const twoAreOpen = new Promise<void>((resolve) => {
      twoOpen = resolve;
    });
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const reader = detailsReader({
      get: async () => {
        open += 1;
        most = Math.max(most, open);
        if (open === 2) twoOpen();
        await released;
        open -= 1;
        return ok(outsideTcp);
      },
    });

    const asked = ['first', 'second', 'third'].map((name) => reader.profile({ namespace: 'traffic', name }, '1'));
    await twoAreOpen;
    release();
    const kinds = (await Promise.all(asked)).map((d) => d.kind);

    expect({ most, kinds }).toStrictEqual({ most: 2, kinds: ['read', 'read', 'read'] });
  });

  // The kept profiles of a cluster hold at most 40,000 items in all, the size Kubescape's storage marks a record too
  // large at, because a kept profile is held whole and sixteen at the read limit would take a large part of the pod.
  it('three profiles of 20,000 items read in turn push out the first and keep the third', async () => {
    const body = profileOfItems(20_000);
    const fake = fakeGet(() => ok(body));
    const reader = detailsReader(fake.get);

    for (const name of ['first', 'second', 'third', 'first', 'third']) await reader.profile({ namespace: 'traffic', name }, '1');

    expect(namesOf(fake.paths)).toStrictEqual(['first', 'second', 'third', 'first']);
  });

  // A profile that alone holds more than the bound is served, and asked for again each time.
  it.each<[string, unknown, number]>([
    ['a profile of 40,000 items is kept', profileOfItems(40_000, ['NET_ADMIN']), 1],
    ['a profile of 40,001 items is asked for every time', profileOfItems(40_001, ['NET_ADMIN']), 2],
  ])('%s', async (_name, body, expected) => {
    const fake = fakeGet(() => ok(body));
    const reader = detailsReader(fake.get);

    const kinds = [(await reader.profile(REF, '42')).kind, (await reader.profile(REF, '42')).kind];

    expect({ gets: fake.paths.length, kinds }).toStrictEqual({ gets: expected, kinds: ['read', 'read'] });
  });

  // The reader keeps sixteen profiles: the seventeenth pushes out the first, which is then asked for again.
  it.each<[string, [string, string][], number]>([
    ['sixteen profiles read keep the first', manyThenAgain(16, [0]), 16],
    ['the seventeenth profile read pushes out the first', manyThenAgain(17, [0]), 18],
  ])('%s', async (_name, asks, expected) => expect((await pathsAfter(asks)).length).toBe(expected));
});

describe("a workload's behaviour", () => {
  const AT = new Date('2026-11-29T14:53:00Z');
  const profiles = dataOf([outsideTcp]).profiles;

  // With the connections read, each profile is asked for: the row after it proves nothing without this one.
  it('each profile is asked for while the connections are read', async () => {
    const fake = fakeGet(() => ok(outsideTcp));
    const read: ConnectionsSnapshot = { state: 'read', at: AT, data: dataOf([outsideTcp]) };

    const behaviour = await workloadBehaviour(detailsReader(fake.get), read, profiles);

    expect({ kinds: [...behaviour].map(([uid, d]) => [uid, d.kind]), paths: fake.paths }).toStrictEqual({
      kinds: [['d5d797bd-8313-4535-92be-a89cfaa912f8', 'read']],
      paths: [PROFILE_PATH],
    });
  });

  // Kubescape counts a record's writes from 1 again when it deletes the record and writes it again under the same
  // name, so the same resourceVersion may be of another record: the uid tells them apart.
  it('a record deleted and written again under the same name and resourceVersion is asked for again', async () => {
    const second = { ...withSpec(outsideTcp, { execs: [{ path: '/usr/bin/curl', args: ['curl', 'http://169.254.169.254/'] }] }), metadata: { ...outsideTcp.metadata, uid: '11111111-2222-3333-4444-555555555555' } };
    let body: unknown = outsideTcp;
    const fake = fakeGet(() => ok(body));
    const reader = detailsReader(fake.get);
    const programsOf = (m: ReadonlyMap<string, ProfileDetails>) => [...m].map(([uid, d]) => [uid, d.kind === 'read' ? d.behaviour.programs.map((p) => p.text) : d.kind]);

    const one = await workloadBehaviour(reader, { state: 'read', at: AT, data: dataOf([outsideTcp]) }, dataOf([outsideTcp]).profiles);
    body = second;
    const two = await workloadBehaviour(reader, { state: 'read', at: AT, data: dataOf([second]) }, dataOf([second]).profiles);

    expect({ gets: fake.paths.length, first: programsOf(one), second: programsOf(two) }).toStrictEqual({
      gets: 2,
      first: [['d5d797bd-8313-4535-92be-a89cfaa912f8', ['/bin/nc', '/bin/sh', '/bin/sleep']]],
      second: [['11111111-2222-3333-4444-555555555555', ['/usr/bin/curl']]],
    });
  });

  // An unanswering Kubescape would hold each GET to its time limit.
  it('nothing is asked while the connections are not read', async () => {
    const fake = fakeGet(() => ok(outsideTcp));
    const unavailable: ConnectionsSnapshot = { state: 'unavailable', since: AT, reason: "Kubescape's storage did not answer", last: null };

    const behaviour = await workloadBehaviour(detailsReader(fake.get), unavailable, profiles);

    expect({ size: behaviour.size, gets: fake.paths.length }).toStrictEqual({ size: 0, gets: 0 });
  });
});
