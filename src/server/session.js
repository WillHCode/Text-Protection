const COOKIE = 'text-protection';

export async function createSessionCookie(request, secret, { path, minutes }) {
    const id = crypto.randomUUID();
    const seconds = minutes * 60;
    const expires = Math.floor(Date.now() / 1000) + seconds;
    const signature = hex(await hmac(secret, message(id, expires, request)));
    const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    return `${COOKIE}=${id}.${expires}.${signature}; Path=${path}; Max-Age=${seconds}; HttpOnly; SameSite=Strict${secure}`;
}

export async function readSession(request, secret) {
    const cookies = (request.headers.get('Cookie') ?? '').split(';').map((part) => part.trim());
    const value = cookies.find((part) => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const [id, expires, signature] = (value ?? '').split('.');
    if (!id || !/^\d{1,12}$/.test(expires ?? '') || !/^[0-9a-f]{64}$/.test(signature ?? '')) return null;

    const key = await hmacKey(secret, 'verify');
    const valid = await crypto.subtle.verify('HMAC', key, unhex(signature), encode(message(id, expires, request)));
    return valid && Number(expires) > Date.now() / 1000 ? id : null;
}

/** Meme session + meme bloc = meme variante, sans rien mémoriser. */
export async function pickVariant(secret, session, doc, block, count) {
    const digest = await hmac(secret, `variant:${session}:${doc}:${block}`);
    return new DataView(digest).getUint32(0) % count;
}

const message = (id, expires, request) => `session:${id}.${expires}:${request.headers.get('User-Agent') ?? ''}`;
const encode = (text) => new TextEncoder().encode(text);
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (text) => Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));

function hmacKey(secret, usage) {
    return crypto.subtle.importKey('raw', encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
}

async function hmac(secret, text) {
    return crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), encode(text));
}
