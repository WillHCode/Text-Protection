import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { textProtection as pages } from '../src/adapters/pages.js';
import { textProtection as worker } from '../src/adapters/worker.js';
import { createProtection } from '../src/server/index.js';

const manifest = {
    apiBase: '/api/reader',
    assetBase: '/_protected',
    docs: { conte: { variants: 12, blocks: [{ kind: 'p', length: 10 }, { kind: 'p', length: 10 }] } },
};
const SITE = 'https://exemple.be';
let env, served, siteverify;
const realFetch = globalThis.fetch;

beforeEach(() => {
    served = [];
    siteverify = { success: true, hostname: 'exemple.be', action: 'text-protection' };
    env = {
        TURNSTILE_SITE_KEY: '0xSITE',
        TURNSTILE_SECRET: '0xSECRET',
        READER_SECRET: 'x'.repeat(64),
        ASSETS: { fetch: async (request) => (served.push(new URL(request.url).pathname), new Response('bloc')) },
    };
    globalThis.fetch = async () => {
        if (siteverify instanceof Error) throw siteverify;
        return Response.json(siteverify);
    };
});
afterEach(() => { globalThis.fetch = realFetch; });

const handle = createProtection({ manifest });
const call = (path, { base = SITE, ua = 'Navigateur', cookie = '', ...init } = {}) =>
    handle(new Request(base + path, { ...init, headers: { 'User-Agent': ua, Cookie: cookie } }), env);
const post = (options) => call('/api/reader/session', { method: 'POST', body: JSON.stringify({ token: 'jeton' }), ...options });
const open = async (options) => (await post(options)).headers.get('Set-Cookie').split(';')[0];

test('laisse passer les autres adresses', async () => {
    assert.equal(await call('/'), null);
    assert.equal(await call('/api/readers/x'), null);
});

test('refuse tout acces direct aux fichiers brouilles', async () => {
    for (const path of ['/_protected/conte/0-0.bin', '/%5fprotected/conte/0-0.bin', '//_protected//conte/0-0.bin', '/_PROTECTED/x', '/a/..%2f_protected/x', '/_protected', '/..%5c_protected%5cx']) {
        assert.equal((await call(path)).status, 404, path);
    }
    assert.equal((await call('/%E0%A4%A')).status, 400);
});

test('un bloc demande une session valide', async () => {
    assert.equal((await call('/api/reader/conte/0')).status, 401);
    const cookie = await open();
    const block = await call('/api/reader/conte/0', { cookie });
    assert.equal(block.status, 200);
    assert.match(block.headers.get('Cache-Control'), /no-store/);
    assert.match(served[0], /^\/_protected\/conte\/0-\d+\.bin$/);
});

test('refuse un cookie modifie, prolonge ou utilise par un autre navigateur', async () => {
    const cookie = await open();
    const [id, expires, signature] = cookie.split('=')[1].split('.');
    const forged = [`${id}.${Number(expires) + 9999}.${signature}`, `autre.${expires}.${signature}`, `${id}.${expires}.${'0'.repeat(64)}`, `${id}.${expires}`, '..'];
    for (const value of forged) assert.equal((await call('/api/reader/conte/0', { cookie: `text-protection=${value}` })).status, 401, value);
    assert.equal((await call('/api/reader/conte/0', { cookie, ua: 'curl' })).status, 401);
});

test('refuse un cookie expire', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const cookie = await open();
    t.mock.timers.tick(29 * 60_000);
    assert.equal((await call('/api/reader/conte/0', { cookie })).status, 200);
    t.mock.timers.tick(2 * 60_000);
    assert.equal((await call('/api/reader/conte/0', { cookie })).status, 401);
});

test('refuse les textes et blocs inconnus', async () => {
    const cookie = await open();
    for (const path of ['autre/0', 'conte/2', 'conte/-1', 'conte/0/1', 'conte', '__proto__/0', 'conte/0x0']) {
        assert.equal((await call(`/api/reader/${path}`, { cookie })).status, 404, path);
    }
});

test('la variante est stable dans une session et varie entre sessions', async () => {
    const cookie = await open();
    await call('/api/reader/conte/0', { cookie });
    await call('/api/reader/conte/0', { cookie });
    assert.equal(served[0], served[1]);
    for (let i = 0; i < 60; i++) await call('/api/reader/conte/0', { cookie: await open() });
    assert.ok(new Set(served).size > 6);
});

test('refuse les jetons invalides, ou obtenus pour un autre site ou une autre action', async () => {
    assert.equal((await post()).status, 200);
    for (const answer of [{ success: false }, { ...siteverify, hostname: 'pirate.example' }, { ...siteverify, action: 'login' }]) {
        siteverify = answer;
        assert.equal((await post()).status, 403);
    }
    siteverify = new Error('panne');
    assert.equal((await post()).status, 503);
    assert.equal((await post({ body: '{}' })).status, 400);
    assert.equal((await post({ body: 'x' })).status, 400);
});

test('refuse une configuration incomplete ou de test en ligne', async () => {
    env.TURNSTILE_SECRET = '1x0000000000000000000000000000000AA';
    assert.equal((await post()).status, 503);
    assert.equal((await post({ base: 'http://localhost:8788' })).status, 200);
    env.TURNSTILE_SECRET = '0xSECRET';
    env.READER_SECRET = 'court';
    assert.equal((await post()).status, 503);
    delete env.READER_SECRET;
    assert.equal((await call('/api/reader/session')).status, 503);
});

test('applique la limite par session quand elle existe', async () => {
    const cookie = await open();
    let left = 2;
    env.READER_LIMITER = { limit: async () => ({ success: left-- > 0 }) };
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await call('/api/reader/conte/0', { cookie })).status);
    assert.deepEqual(statuses, [200, 200, 429]);
});

test('les adaptateurs passent la main au site', async () => {
    const request = new Request(`${SITE}/page`);
    const next = async () => new Response('site');
    assert.equal(await (await pages({ manifest })({ request, env, next })).text(), 'site');
    assert.equal(await (await worker({ manifest }).fetch(request, env)).text(), 'bloc');
    assert.equal(await (await worker({ manifest, next }).fetch(request, env)).text(), 'site');
    assert.equal((await worker({ manifest, next }).fetch(new Request(`${SITE}/_protected/x`), env)).status, 404);
});
