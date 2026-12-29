const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export const ACTION = 'text-protection';

export const isTestSecret = (secret) => /^[123]x0{10}/.test(secret);
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
export const isLocal = (request) => LOCAL_HOSTS.includes(new URL(request.url).hostname);

export async function verifyToken(token, request, secret) {
    const answer = await fetch(SITEVERIFY, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            secret,
            response: token,
            remoteip: request.headers.get('CF-Connecting-IP') ?? undefined,
        }),
        signal: AbortSignal.timeout(5000),
    });
    const { success, hostname, action } = await answer.json();
    if (success !== true) return false;
    if (isTestSecret(secret)) return true;
    return hostname === new URL(request.url).hostname && action === ACTION;
}
