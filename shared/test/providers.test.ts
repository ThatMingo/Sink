import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cleanProviders,
  firstProviders,
  machineState,
  modelMachines,
  numbersAddressOf,
  statsServers,
  type Provider,
} from '../src/index.js';

// PROVIDERS.md; going public, step 2: the saved providers.

describe('the first providers of a new Sink', () => {
  it('are LiteLLM when the server names its address, without a sign-in in it, and none otherwise', () => {
    assert.deepEqual(
      firstProviders('  ', () => 'x'),
      [],
    );
    assert.deepEqual(
      firstProviders('http://u:p@gw:4000/', () => 'x'),
      [
        {
          id: 'x',
          name: 'LiteLLM',
          type: 'own',
          formats: ['openai', 'anthropic'],
          address: 'http://gw:4000',
          localModels: true,
        },
      ],
    );
  });
});

describe('the saved provider list', () => {
  it('keeps only what Sink can read, and tells "no list yet" apart from an empty one', () => {
    assert.equal(cleanProviders(undefined), null);
    assert.equal(cleanProviders({}), null);
    assert.deepEqual(cleanProviders([]), []);
    const kept = cleanProviders([
      { id: 'a', name: ' A ', type: 'own', address: 'http://a:1/', formats: ['openai', 'nope'] },
      { id: 'a', name: 'Same id', type: 'own', address: 'http://x:1' },
      { id: 'b', name: 'B', type: 'weird', address: 'http://b:1' },
      { id: 'c', name: '', type: 'cloud', address: 'https://c' },
      {
        // The marks of an older Sink are left out.
        id: 'd',
        name: 'D',
        type: 'cloud',
        address: 'https://d',
        oldLiteLLMPath: true,
        setByServer: true,
      },
      { id: 'e', name: 'E', type: 'own', address: 'http://e:1', oldLiteLLMPath: true },
      // Server Stats is On with any saved stats (a server type from before step 12 is left out), for own servers only.
      { id: 'f', name: 'F', type: 'own', address: 'http://f:1', stats: { serverType: 'x' } },
      { id: 'g', name: 'G', type: 'cloud', address: 'https://g', stats: {} },
      'junk',
    ]);
    assert.deepEqual(kept, [
      {
        id: 'a',
        name: 'A',
        type: 'own',
        formats: ['openai'],
        address: 'http://a:1',
        localModels: true,
      },
      {
        id: 'd',
        name: 'D',
        type: 'cloud',
        formats: [],
        address: 'https://d',
        localModels: false,
      },
      { id: 'e', name: 'E', type: 'own', formats: [], address: 'http://e:1', localModels: true },
      {
        id: 'f',
        name: 'F',
        type: 'own',
        formats: [],
        address: 'http://f:1',
        localModels: true,
        stats: {},
      },
      { id: 'g', name: 'G', type: 'cloud', formats: [], address: 'https://g', localModels: false },
    ]);
  });
});

describe('Server Stats servers (step 12, LOCAL-MODELS.md)', () => {
  it('reads the standard /metrics unless a numbers address is typed, after the address without /v1', () => {
    assert.equal(numbersAddressOf({ address: 'http://box:8000/v1/' }), 'http://box:8000/metrics');
    assert.equal(
      numbersAddressOf({
        address: 'http://box:8000',
        stats: { numbersAddress: ' http://box:9/s ' },
      }),
      'http://box:9/s',
    );
    assert.equal(
      numbersAddressOf({ address: 'http://box:8000', stats: { numbersAddress: '' } }),
      'http://box:8000/metrics',
    );
  });

  it('lists the own servers with Server Stats on, in order', () => {
    const list = statsServers([
      { id: 'a', type: 'own', stats: {} },
      { id: 'b', type: 'own' },
      { id: 'c', type: 'cloud', stats: {} },
      { id: 'd', type: 'own', stats: { numbersAddress: 'http://d/m' } },
    ] as Array<Pick<Provider, 'id' | 'type' | 'stats'>>);
    assert.deepEqual(
      list.map((p) => p.id),
      ['a', 'd'],
    );
  });
});

describe('Model machines (step 11, PROVIDERS.md "Model machines")', () => {
  const own = (id: string, name: string, address: string) =>
    ({ id, name, type: 'own', address }) as const;
  const providers = [
    own('a', 'LiteLLM', 'http://Studio.local:4000'),
    own('b', 'oMLX', 'http://studio.local:8000/v1'),
    own('c', 'PC Strata', 'http://10.0.0.3:8040'),
    own('d', 'Box', 'http://10.0.0.9:11434'),
    {
      id: 'e',
      name: 'OpenRouter',
      type: 'cloud',
      address: 'https://openrouter.ai/api/v1',
    } as const,
  ];
  it('lists each own computer once, with its servers in order, and never a cloud service', () => {
    assert.deepEqual(
      modelMachines(providers, []).map((m) => [m.host, m.servers, m.online]),
      [
        ['studio.local', ['LiteLLM', 'oMLX'], null],
        ['10.0.0.3', ['PC Strata'], null],
        ['10.0.0.9', ['Box'], null],
      ],
    );
  });
  it('is online when any server there answered, Not running included; offline only when none did', () => {
    const machines = modelMachines(providers, [
      { providerId: 'a', status: 'offline' },
      { providerId: 'b', status: 'online' },
      { providerId: 'c', status: 'not_running' },
      { providerId: 'd', status: 'cant_reach' },
      { providerId: 'e', status: 'offline' },
    ]);
    assert.deepEqual(
      machines.map((m) => m.online),
      [true, true, false],
    );
    // The computer answers, its model server doesn't (big test, E5): the row says both.
    assert.deepEqual(machines.map(machineState), [
      'online',
      'online, but its server is not running',
      'offline',
    ]);
    const [two] = modelMachines(providers, [
      { providerId: 'a', status: 'not_running' },
      { providerId: 'b', status: 'online' },
    ]);
    assert.equal(machineState(two), 'online, but not running: LiteLLM');
    assert.equal(
      modelMachines(providers, [
        { providerId: 'b', status: 'online' },
        { providerId: 'a', status: 'offline' },
      ])[0].online,
      true,
      'the order of the checks changes nothing',
    );
  });
  it('says nothing about a computer Sink has not checked yet', () => {
    const machines = modelMachines(providers, []);
    assert.deepEqual(
      machines.map((m) => m.online),
      [null, null, null],
    );
  });
});
