import { createProtection } from '../server/index.js';

/**
 * Worker complet pour un site statique. Ce qui ne concerne pas le package va a
 * `next` s'il est fourni, sinon aux fichiers statiques.
 *
 * @param {{ manifest: object, sessionMinutes?: number, next?: ExportedHandlerFetchHandler }} options
 */
export function textProtection({ next, ...options }) {
    const handle = createProtection(options);
    return {
        async fetch(request, env, ctx) {
            return (await handle(request, env)) ?? (next ? next(request, env, ctx) : env.ASSETS.fetch(request));
        },
    };
}
