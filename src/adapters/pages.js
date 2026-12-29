import { createProtection } from '../server/index.js';

export function textProtection(options) {
    const handle = createProtection(options);
    return async ({ request, env, next }) => (await handle(request, env)) ?? next();
}
