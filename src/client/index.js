const ACTION = 'text-protection';
const TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

class ExpiredSession extends Error {}

const mounted = new WeakSet();
let turnstileLoading;
let sessionLoading;

export function mountAll() {
    document.querySelectorAll('[data-text-protection]').forEach(mount);
}

function mount(root) {
    if (mounted.has(root)) return;
    mounted.add(root);

    const { doc, api, loading, failed } = root.dataset;
    const find = (name) => root.querySelector(`[data-tp-${name}]`);
    const [gate, status, retry, text] = ['gate', 'status', 'retry', 'text'].map(find);
    const waiting = new Set();

    for (const event of ['copy', 'cut', 'contextmenu', 'dragstart']) {
        text.addEventListener(event, (e) => e.preventDefault());
    }

    async function show(target) {
        waiting.add(target);
        retry.hidden = true;
        status.textContent = loading;
        try {
            await ensureSession(api, gate);
            await loadBlock(api, doc, target).catch(async (error) => {
                if (!(error instanceof ExpiredSession)) throw error;
                await ensureSession(api, gate);
                await loadBlock(api, doc, target);
            });
            waiting.delete(target);
            if (!waiting.size) status.textContent = '';
        } catch (error) {
            console.error(error);
            status.textContent = failed;
            retry.hidden = false;
        }
    }

    retry.addEventListener('click', () => [...waiting].forEach(show));

    const observer = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                observer.unobserve(entry.target);
                show(entry.target);
            }
        },
        { rootMargin: '300px 0px' },
    );
    text.querySelectorAll('[data-block]').forEach((block) => observer.observe(block));
}

function loadTurnstile() {
    turnstileLoading ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = TURNSTILE;
        script.onload = () => resolve(window.turnstile);
        script.onerror = () => {
            turnstileLoading = undefined;
            reject(new Error('Turnstile injoignable'));
        };
        document.head.append(script);
    });
    return turnstileLoading;
}

function ensureSession(api, gate) {
    sessionLoading ??= openSession(api, gate).finally(() => {
        sessionLoading = undefined;
    });
    return sessionLoading;
}

async function openSession(api, gate) {
    const state = await fetch(`${api}/session`);
    if (!state.ok) throw new Error(`Session : ${state.status}`);
    const { ready, siteKey } = await state.json();
    if (ready) return;

    const turnstile = await loadTurnstile();
    let widget;
    try {
        const token = await new Promise((resolve, reject) => {
            widget = turnstile.render(gate, {
                sitekey: siteKey,
                action: ACTION,
                appearance: 'interaction-only',
                language: document.documentElement.lang || 'auto',
                theme: { dark: 'dark', light: 'light', normal: 'light' }[getComputedStyle(gate).colorScheme] ?? 'auto',
                callback: resolve,
                'error-callback': (code) => reject(new Error(`Turnstile : ${code}`)),
                'timeout-callback': () => reject(new Error('Turnstile : delai depasse')),
            });
        });
        const answer = await fetch(`${api}/session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token }),
        });
        if (!answer.ok) throw new Error(`Verification : ${answer.status}`);
    } finally {
        if (widget) turnstile.remove(widget);
    }
}

async function loadBlock(api, doc, target) {
    const response = await fetch(`${api}/${encodeURIComponent(doc)}/${target.dataset.block}`);
    if (response.status === 401) throw new ExpiredSession();
    if (!response.ok) throw new Error(`Bloc : ${response.status}`);

    const data = await response.arrayBuffer();
    const length = new DataView(data).getUint32(0);
    const family = `f${crypto.randomUUID()}`;
    const { fontStyle, fontWeight } = getComputedStyle(target);
    const font = new FontFace(family, data.slice(4 + length), { style: fontStyle, weight: fontWeight });
    document.fonts.add(await font.load());
    target.style.fontFamily = `"${family}"`;
    target.textContent = new TextDecoder().decode(data.slice(4, 4 + length));
}
