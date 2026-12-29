import { createSessionCookie, pickVariant, readSession } from './session.js';
import { isLocal, isTestSecret, verifyToken } from './turnstile.js';

export const CSP = {
    'script-src': 'https://challenges.cloudflare.com',
    'frame-src': 'https://challenges.cloudflare.com',
};

/**
 * Coeur du serveur, sans dependance a Pages ou Workers.
 *
 * Variables lues dans `env` :
 *   TURNSTILE_SITE_KEY, TURNSTILE_SECRET, READER_SECRET   obligatoires
 *   ASSETS            acces aux fichiers statiques (fourni par Cloudflare)
 *   READER_LIMITER    facultatif, binding "ratelimits" de Workers : blocs par session
 *
 * @param {{ manifest: object, sessionMinutes?: number }} options
 * @returns {(request: Request, env: object) => Promise<Response | null>}
 *          null quand l'adresse ne concerne pas le package
 */
export function createProtection({ manifest, sessionMinutes = 30 }) {
    const { apiBase, assetBase, docs } = manifest;

    return async function handle(request, env) {
        let path;
        try {
            path = decodeURIComponent(new URL(request.url).pathname).replace(/[\\/]+/g, '/');
        } catch {
            return json({ error: 'address' }, 400);
        }

        if (`${path}/`.toLowerCase().includes(`${assetBase}/`.toLowerCase())) return json({ error: 'not-found' }, 404);
        if (!path.startsWith(`${apiBase}/`)) return null;

        const problem = configurationProblem(request, env);
        if (problem) {
            console.error(`text-protection : ${problem}`);
            return json({ error: 'configuration' }, 503);
        }

        const route = path.slice(apiBase.length + 1);
        if (route === 'session') return session(request, env);
        if (request.method !== 'GET') return json({ error: 'method' }, 405, { Allow: 'GET' });
        return block(request, env, route.split('/'));
    };

    async function session(request, env) {
        if (request.method === 'GET') {
            const ready = Boolean(await readSession(request, env.READER_SECRET));
            return json({ ready, siteKey: env.TURNSTILE_SITE_KEY });
        }
        if (request.method !== 'POST') return json({ error: 'method' }, 405, { Allow: 'GET, POST' });

        const token = await request.json().then((body) => body?.token, () => null);
        if (typeof token !== 'string' || !token || token.length > 2048) return json({ error: 'token' }, 400);

        let accepted;
        try {
            accepted = await verifyToken(token, request, env.TURNSTILE_SECRET);
        } catch (error) {
            console.error(error);
            return json({ error: 'unavailable' }, 503);
        }
        if (!accepted) return json({ error: 'verification' }, 403);

        const cookie = await createSessionCookie(request, env.READER_SECRET, { path: apiBase, minutes: sessionMinutes });
        return json({ ready: true }, 200, { 'Set-Cookie': cookie });
    }

    async function block(request, env, [name, number, ...rest]) {
        const id = await readSession(request, env.READER_SECRET);
        if (!id) return json({ error: 'session' }, 401);

        const doc = Object.hasOwn(docs, name) ? docs[name] : null;
        const index = /^\d{1,4}$/.test(number ?? '') ? Number(number) : -1;
        if (rest.length || !doc?.blocks[index]) return json({ error: 'not-found' }, 404);

        if (env.READER_LIMITER) {
            const { success } = await env.READER_LIMITER.limit({ key: id });
            if (!success) return json({ error: 'too-many' }, 429, { 'Retry-After': '60' });
        }

        const variant = await pickVariant(env.READER_SECRET, id, name, index, doc.variants);
        const address = new URL(`${assetBase}/${encodeURIComponent(name)}/${index}-${variant}.bin`, request.url);
        const file = await env.ASSETS.fetch(new Request(address));
        if (!file.ok) {
            console.error(`text-protection : ${address.pathname} absent du build`);
            return json({ error: 'missing' }, 500);
        }
        return new Response(file.body, {
            headers: {
                'Content-Type': 'application/octet-stream',
                'Cache-Control': 'private, no-store',
                'X-Content-Type-Options': 'nosniff',
            },
        });
    }
}

function configurationProblem(request, env) {
    const missing = ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET', 'READER_SECRET'].filter((name) => !env[name]);
    if (missing.length) return `variables absentes : ${missing.join(', ')}`;
    if (isLocal(request)) return null;
    if (isTestSecret(env.TURNSTILE_SECRET)) return 'cles Turnstile de test refusees hors de localhost';
    if (env.READER_SECRET.length < 32) return 'READER_SECRET doit faire au moins 32 caracteres';
    return null;
}

function json(data, status = 200, headers = {}) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
    });
}
