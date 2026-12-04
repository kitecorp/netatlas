import { describe, expect, it } from 'vitest';
import {
  behaviourCards,
  behaviourLastLine,
  behaviourLists,
  behaviourSearch,
  containerSentence,
  listsNotRead,
  profileNotShown,
  readBehaviour,
  type Behaviour,
  type BehaviourItem,
  type BehaviourList,
} from './behaviour';
import { withoutAnnotation, withoutLabel, withStatus } from './fixtures/findings';
import outsideTcp from './fixtures/kubescape/containerprofiles.traffic.replicaset-client-7bd77d9764-outside-tcp-5b4e-9282.json';
import late from './fixtures/kubescape/containerprofiles.traffic.replicaset-late-66dbd65747-app-2a31-0f7a.json';
import { complete, dataOf, MESH_RECORDS, meshResources, RECORDS, replacing, withInitContainers, withPods, withSpec } from './fixtures/observed';
import { clusterGraph } from './graph';
import { containerRecords } from './observed';
import { PROFILE_TOO_LARGE, type ProfileRecord } from './profiles';

/** The behaviour of a record that reads, or a failure naming why it did not, so a row about a read list fails with the reason. */
function behaviourOf(item: unknown): Behaviour {
  const r = readBehaviour(item);
  if (r.kind !== 'read') throw new Error(`the record did not read: ${r.reason}`);
  return r.behaviour;
}

/** One list of a card by its title; a missing list fails naming the title, so a row about it never compares nothing. */
function listOf(lists: readonly BehaviourList[], title: string): BehaviourList {
  const list = lists.find((l) => l.title === title);
  if (!list) throw new Error(`no list titled ${title} among ${lists.map((l) => l.title).join(', ')}`);
  return list;
}

/**
 * A behaviour with nothing in it but these files, which the lists' paging rows are about: `/data/file-0` on, every one
 * opened to read but file-0, file-200 and file-400, opened to write.
 */
const withFiles = (n: number): Behaviour => ({
  programs: [],
  files: Array.from({ length: n }, (_, i): BehaviourItem => ({ text: `/data/file-${i}`, detail: i % 200 === 0 ? 'O_WRONLY' : 'O_RDONLY' })),
  syscalls: [],
  capabilities: [],
  endpoints: [],
});

/** The files list of `withFiles(n)` searched for `query`. */
const filesOf = (n: number, query: string): BehaviourList => listOf(behaviourLists(withFiles(n), query), 'Files it opened');

/** outside-tcp's record with two system calls and one endpoint, as Kubescape would write them. */
const WITH_SYSCALLS_AND_AN_ENDPOINT = withSpec(outsideTcp, {
  syscalls: ['read', 'write'],
  endpoints: [{ endpoint: ':8080/api', methods: ['GET'], internal: false, direction: 'inbound' }],
});

/** A record's profiles as one poll reads them. */
const profilesOf = (...records: readonly unknown[]): readonly ProfileRecord[] => dataOf(records).profiles;

describe('a profile read into what the container did', () => {
  it('a recorded profile with programs and files', () => {
    const r = readBehaviour(outsideTcp);
    const read = r.kind === 'read' ? { kind: r.kind, ...r.behaviour, files: [r.behaviour.files.length, r.behaviour.files[0], r.behaviour.files.at(-1)] } : r;

    // The last file's flags are written in another order than the others' and stay so: Kubescape's order is kept.
    expect(read).toStrictEqual({
      kind: 'read',
      programs: [
        { text: '/bin/nc', detail: 'nc -w 2 172.18.0.3 8078' },
        { text: '/bin/sh', detail: 'sh -c while true; do echo ping | nc -w 2 172.18.0.3 8078 >/dev/null || true; sleep 1; done' },
        { text: '/bin/sleep', detail: 'sleep 1' },
      ],
      files: [16, { text: '/dev/null', detail: 'O_WRONLY, O_CREAT, O_TRUNC' }, { text: '/usr/lib/x86_64-linux-gnu/libm.so.6', detail: 'O_CLOEXEC, O_RDONLY' }],
      syscalls: [],
      capabilities: [],
      endpoints: [],
    });
  });

  // Kubescape writes a list it holds nothing in as null.
  it('null opens read as no files', () => expect(behaviourOf(late).files).toStrictEqual([]));

  // Storage's type leaves an empty path out (omitempty), so an older node agent may write a program without one: it is
  // listed by its arguments, and the record's other lists are still shown.
  it('a program without a path is listed by its arguments, and the rest of the record is read', () => {
    const b = behaviourOf(withSpec(outsideTcp, { execs: [{ path: '/bin/sh', args: ['sh'] }, { args: ['helper', '--once'] }] }));

    expect({ programs: b.programs, files: b.files.length }).toStrictEqual({
      programs: [
        { text: '/bin/sh', detail: 'sh' },
        { text: 'no path recorded', detail: 'helper --once' },
      ],
      files: 16,
    });
  });

  // A body that holds no lists at all is not a record of a container that did nothing.
  it.each<[string, unknown, ReturnType<typeof readBehaviour>]>([
    ['not an object', null, { kind: 'unreadable', reason: 'it is not an object' }],
    ['a body without a spec', (({ spec: _spec, ...rest }) => rest)(outsideTcp), { kind: 'unreadable', reason: 'it has no spec' }],
    ['a body whose spec is not an object', { ...outsideTcp, spec: 'not an object' }, { kind: 'unreadable', reason: 'it has no spec' }],
    ['a list that is not a list', withSpec(outsideTcp, { opens: 'not a list' }), { kind: 'unreadable', reason: 'its spec.opens is not a list' }],
    ['a system call that is not text', withSpec(outsideTcp, { syscalls: ['read', 7] }), { kind: 'unreadable', reason: 'its syscalls list holds a name that is not text' }],
    ['an endpoint that is not an object', withSpec(outsideTcp, { endpoints: [':8080/api'] }), { kind: 'unreadable', reason: 'its endpoints list holds an entry that is not an object' }],
    // A program without a path is still listed by its arguments; an entry that is no object has none to list.
    ['a program that is not an object', withSpec(outsideTcp, { execs: [{ args: ['helper'] }, '/bin/nc'] }), { kind: 'unreadable', reason: 'its execs list holds an entry that is not an object' }],
  ])('%s', (_name, item, expected) => expect(readBehaviour(item)).toStrictEqual(expected));

  it('system calls and an endpoint as recorded', () => {
    const b = behaviourOf(WITH_SYSCALLS_AND_AN_ENDPOINT);

    expect({ syscalls: b.syscalls, endpoints: b.endpoints }).toStrictEqual({
      syscalls: [
        { text: 'read', detail: '' },
        { text: 'write', detail: '' },
      ],
      endpoints: [{ text: ':8080/api', detail: 'GET · inbound' }],
    });
  });
});

describe("a card's lists", () => {
  it('a profile with programs and files gives the four lists', () =>
    expect(behaviourLists(behaviourOf(outsideTcp), '').map((l) => [l.title, l.line])).toStrictEqual([
      ['Programs it ran', '3 programs'],
      ['Files it opened', '16 files'],
      ['System calls', null],
      ['Linux capabilities it used', null],
    ]));

  it('an endpoint adds its list', () =>
    expect(behaviourLists(behaviourOf(WITH_SYSCALLS_AND_AN_ENDPOINT), '').map((l) => l.title)).toStrictEqual([
      'Programs it ran',
      'Files it opened',
      'System calls',
      'Linux capabilities it used',
      'HTTP endpoints',
    ]));

  // A card shows 50 entries of a list and holds the rest behind a disclosure, and sends at most 500 of them to the
  // browser: a record near the read limit holds tens of thousands. The count stays the count of all.
  it.each<[string, number, string, [shown: number, held: number, more: string | null, beyond: string | null, line: string | null]]>([
    ['600 opened files show 50 and send 500', 600, '', [50, 450, 'Show the other 450', 'and 100 more: search to find them.', '600 files']],
    ['50 files hold none back', 50, '', [50, 0, null, null, '50 files']],
    ['500 files send 500 and say nothing more', 500, '', [50, 450, 'Show the other 450', null, '500 files']],
    ['501 files send 500 and say there is one more', 501, '', [50, 450, 'Show the other 450', 'and 1 more: search to find them.', '501 files']],
    // file-0, file-200 and file-400, the three opened to write.
    ['a search over 501 files that matches 3 sends the 3', 501, 'wronly', [3, 0, null, null, '3 of 501 files']],
  ])('%s', (_name, n, query, expected) => {
    const files = filesOf(n, query);

    expect([files.shown.length, files.held.length, files.more, files.beyond, files.line]).toStrictEqual(expected);
  });

  // file-1, file-10 to file-19 and file-100 to file-199 match: 111, of which the first 50 are shown and the other 61,
  // file-139 to file-199, are behind the disclosure.
  it('the entries behind the disclosure are the search matches', () => {
    const files = filesOf(600, 'file-1');

    expect([files.line, files.shown.length, files.held.length, files.held[0]?.text, files.held.at(-1)?.text]).toStrictEqual(['111 of 600 files', 50, 61, '/data/file-139', '/data/file-199']);
  });

  // A record that holds no system call may be of a container that made none, or of an install that does not record
  // them: netatlas says it cannot tell, and never reads the empty list as none.
  it('no system calls cannot be read as none', () =>
    expect(listOf(behaviourLists(behaviourOf(outsideTcp), ''), 'System calls').empty).toBe(
      "Kubescape's record holds no system calls. netatlas cannot tell whether the container made none or this install does not record them.",
    ));

  // A record that started after the container did may miss the programs it started with.
  it('no programs is said the same way', () =>
    expect(listOf(behaviourLists(behaviourOf(withSpec(outsideTcp, { execs: null })), ''), 'Programs it ran').empty).toBe(
      "Kubescape's record holds no programs. netatlas cannot tell whether the container ran none or this install does not record them.",
    ));

  // `nc` is in /bin/nc's path and in /bin/sh's arguments, and the search reads both without regard to case.
  it('the search keeps matches', () => {
    const programs = listOf(behaviourLists(behaviourOf(outsideTcp), 'NC'), 'Programs it ran');

    expect([programs.line, programs.shown.map((i) => i.text)]).toStrictEqual(['2 of 3 programs', ['/bin/nc', '/bin/sh']]);
  });

  // The record holds three programs: a search that finds none of them says so, and never that the record holds none.
  it('a search that matches nothing keeps the count and says nothing of an empty record', () => {
    const programs = listOf(behaviourLists(behaviourOf(outsideTcp), 'no-such-text'), 'Programs it ran');

    expect([programs.line, programs.shown, programs.empty]).toStrictEqual(['0 of 3 programs', [], null]);
  });

  // Kubescape writes capabilities in capitals; a person types them as they come.
  it('a search in small letters finds a capability written in capitals', () => {
    const b: Behaviour = { programs: [], files: [], syscalls: [], capabilities: [{ text: 'NET_ADMIN', detail: '' }, { text: 'SYS_TIME', detail: '' }], endpoints: [] };
    const capabilities = listOf(behaviourLists(b, 'net'), 'Linux capabilities it used');

    expect([capabilities.line, capabilities.shown.map((i) => i.text)]).toStrictEqual(['1 of 2 capabilities', ['NET_ADMIN']]);
  });

  it("the search's parameters", () =>
    expect([behaviourSearch({ in: 'outside-tcp', q: ' nc ' }), behaviourSearch({ in: ' outside-tcp ', q: 'nc' }), behaviourSearch({})]).toStrictEqual([
      { container: 'outside-tcp', query: 'nc' },
      { container: 'outside-tcp', query: 'nc' },
      { container: null, query: '' },
    ]));
});

describe("a card's sentence", () => {
  // to-server's record of traffic/client was created at 11:32:22, learns for 5m, is completed and was started after
  // the container (partial).
  const toServer = RECORDS.clientToServer;
  /** What the poll writes when its GET of a record fails: the reason the row of that container gives. */
  const NOT_A_LIST = 'its spec.egress is not a list';

  it.each<[string, readonly ProfileRecord[], string | null, boolean, { sentence: string; until: string | null; also: string | null }]>([
    ['watched from its start', profilesOf(complete(toServer)), null, true, { sentence: 'Kubescape watched to-server from its start for 5m.', until: null, also: null }],
    // node-agent writes the learning period on every record; one without it is said without a period, never "for .".
    [
      'watched from its start, with no learning period',
      profilesOf(withoutLabel(complete(toServer), 'kubescape.io/learning-period')),
      null,
      true,
      { sentence: 'Kubescape watched to-server from its start.', until: null, also: null },
    ],
    [
      'watched from after its start',
      profilesOf(toServer),
      null,
      true,
      { sentence: 'Kubescape started watching after to-server was already running: what it did before then is not here.', until: null, also: null },
    ],
    // A completed record that does not say whether it was watched from the start is not said to have started late.
    [
      'completed, without saying whether from its start',
      profilesOf(withoutAnnotation(toServer, 'kubescape.io/completion')),
      null,
      true,
      { sentence: "Kubescape's record does not say whether it watched to-server from its start.", until: null, also: null },
    ],
    [
      'still learning',
      profilesOf(withStatus(toServer, 'ready')),
      null,
      true,
      { sentence: 'Still learning until about {until}: below is what Kubescape saw so far.', until: '2026-11-29T11:37:22.000Z', also: null },
    ],
    // Kubescape writes `initializing` before its first report of the container, and learns it on from there.
    [
      'just started learning',
      profilesOf(withStatus(toServer, 'initializing')),
      null,
      true,
      { sentence: 'Still learning until about {until}: below is what Kubescape saw so far.', until: '2026-11-29T11:37:22.000Z', also: null },
    ],
    // With no lists under it, the card does not point at them.
    ['still learning, with no lists shown', profilesOf(withStatus(toServer, 'ready')), null, false, { sentence: 'Still learning until about {until}.', until: '2026-11-29T11:37:22.000Z', also: null }],
    ['ended otherwise', profilesOf(withStatus(toServer, 'failed')), null, true, { sentence: 'Kubescape did not record to-server: failed.', until: null, also: null }],
    ['no record', [], null, true, { sentence: 'Kubescape has no record of to-server.', until: null, also: null }],
    ['a record too large to read', [], PROFILE_TOO_LARGE, true, { sentence: "Kubescape's record of to-server is too large to read.", until: null, also: null }],
    // A card speaks of the record it shows; the other record, which the poll could not read, is said apart.
    [
      'a record read beside one that could not be read',
      profilesOf(toServer),
      NOT_A_LIST,
      true,
      {
        sentence: 'Kubescape started watching after to-server was already running: what it did before then is not here.',
        until: null,
        also: "Kubescape holds another record of to-server that netatlas cannot read: its spec.egress is not a list.",
      },
    ],
    // A record too large to read is said as the panel says it, not as one netatlas cannot read for a reason.
    [
      'a record read beside one too large to read',
      profilesOf(toServer),
      PROFILE_TOO_LARGE,
      true,
      {
        sentence: 'Kubescape started watching after to-server was already running: what it did before then is not here.',
        until: null,
        also: 'Kubescape holds another record of to-server, which is too large to read.',
      },
    ],
    [
      'a record read beside one the API server did not give',
      profilesOf(toServer),
      'the API server answered 500',
      true,
      {
        sentence: 'Kubescape started watching after to-server was already running: what it did before then is not here.',
        until: null,
        also: "Kubescape holds another record of to-server that netatlas cannot read: the API server answered 500.",
      },
    ],
  ])("a card's sentence in each state: %s", (_name, profiles, unreadable, lists, expected) => expect(containerSentence('to-server', profiles, unreadable, lists)).toStrictEqual(expected));

  // While Kubescape is not answering, the cards come from the last read and their lists are not asked for.
  it('a card whose lists were not asked for says why', () => expect(listsNotRead('to-server')).toBe('netatlas reads what to-server ran and opened again once Kubescape answers.'));

  // The two sentences that say a record is too large or cannot be read are the ones the panel's section says them in.
  it.each<[Parameters<typeof profileNotShown>[0], string | null, string]>([
    ['too-large', null, "Kubescape's record of to-server is too large to read."],
    ['forbidden', null, "netatlas may not read Kubescape's record of to-server."],
    ['gone', null, "Kubescape's record of to-server was removed after netatlas listed it."],
    ['unavailable', 'the API server answered 500', "netatlas could not get Kubescape's record of to-server: the API server answered 500."],
    ['unreadable', 'its execs list holds an entry without a path', "netatlas cannot read Kubescape's record of to-server: its execs list holds an entry without a path."],
  ])('why a profile asked for is not shown: %s', (kind, reason, expected) => expect(profileNotShown(kind, 'to-server', reason)).toBe(expected));

  it.each<[string, string]>([
    ['5m', 'Kubescape records only while it learns a container: 5m from its start. What a container did after that is not here.'],
    ['', 'Kubescape records only while it learns a container. What a container did after that is not here.'],
  ])('the last line, for a learning period of "%s"', (period, expected) => expect(behaviourLastLine(period)).toBe(expected));
});

describe("a workload's cards", () => {
  /** A card as the rows compare it: its heading, its container, the records it shows and the reason it gives for one it cannot. */
  const shown = (entries: Parameters<typeof behaviourCards>[0]) => behaviourCards(entries).map((c) => [c.heading, c.container, c.profiles.map((p) => p.record.name), c.unreadable]);

  it('one record gives one card', () =>
    expect(shown([{ container: 'to-server', profiles: profilesOf(RECORDS.clientToServer), unreadable: null }])).toStrictEqual([
      ['to-server', 'to-server', ['replicaset-client-7bd77d9764-to-server-9ac2-7728'], null],
    ]));

  // During a rollout both versions run, each with its own record; the second card names its pod template.
  it('two records of a rollout give a card each', () =>
    expect(shown([{ container: 'outside-http', profiles: [...profilesOf(RECORDS.clientOutsideHttp), ...profilesOf(RECORDS.clientRun1)], unreadable: null }])).toStrictEqual([
      ['outside-http', 'outside-http', ['replicaset-client-7bd77d9764-outside-http-52f3-d429'], null],
      ['outside-http, pod template c674bbff4', 'outside-http', ['replicaset-client-c674bbff4-outside-http-a1bb-e4dd'], null],
    ]));

  it('a record read beside one that could not be read gives one card with both', () =>
    expect(shown([{ container: 'to-server', profiles: profilesOf(RECORDS.clientToServer), unreadable: 'its spec.egress is not a list' }])).toStrictEqual([
      ['to-server', 'to-server', ['replicaset-client-7bd77d9764-to-server-9ac2-7728'], 'its spec.egress is not a list'],
    ]));
});

describe('the containers of a workload', () => {
  const MESH_CLIENT = 'mesh/Deployment/client';

  // mesh/client with Istio's init containers added before its native sidecar: istio-init and istio-validation only set
  // the pod up and are left out, while istio-proxy makes the workload's calls and keeps its record.
  it("a meshed workload's containers", () => {
    const r = withPods(meshResources(), MESH_CLIENT, (p) => withInitContainers(p, ['istio-init', 'istio-validation']));
    const containers = containerRecords(r, clusterGraph(r), dataOf(MESH_RECORDS), MESH_CLIENT);

    expect(containers.map((c) => [c.container, c.profiles.map((p) => p.record.name), c.unreadable])).toStrictEqual([
      ['to-server', ['replicaset-client-76b88bfdfd-to-server-4f43-7af5'], null],
      ['recommender', ['replicaset-client-76b88bfdfd-recommender-08b9-657e'], null],
      ['outside-http', ['replicaset-client-76b88bfdfd-outside-http-cc3e-3c57'], null],
      ['outside-tcp', ['replicaset-client-76b88bfdfd-outside-tcp-fe89-bed2'], null],
      ['istio-proxy', ['replicaset-client-76b88bfdfd-istio-proxy-7b58-0e7d'], null],
    ]);
  });

  // The poll could not read to-server's record: the card says why, never that Kubescape has no record of it.
  it('a container whose record could not be read keeps the reason', () => {
    const r = meshResources();
    const records = replacing(MESH_RECORDS, RECORDS.meshClientToServer, withSpec(RECORDS.meshClientToServer, { egress: 'not a list' }));
    const toServer = containerRecords(r, clusterGraph(r), dataOf(records), MESH_CLIENT).find((c) => c.container === 'to-server');

    expect(toServer && [toServer.profiles.length, toServer.unreadable]).toStrictEqual([0, 'its spec.egress is not a list']);
  });
});
