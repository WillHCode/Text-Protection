import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const CONFIG_FILE = 'text-protection.config.json';

const DEFAULTS = {
    source: 'src/protected',
    publicDir: 'public',
    apiBase: '/api/reader',
    assetBase: '/_protected',
    variants: 12,
    slots: 160,
};

export function loadConfig(root = process.cwd()) {
    const file = resolve(root, CONFIG_FILE);
    if (!existsSync(file)) throw new Error(`${CONFIG_FILE} introuvable dans ${root}`);
    const config = { ...DEFAULTS, ...JSON.parse(readFileSync(file, 'utf8')) };

    for (const key of ['apiBase', 'assetBase']) {
        if (!/^(\/[\w-]+)+$/.test(config[key])) throw new Error(`${key} invalide : "${config[key]}" (exemple : "${DEFAULTS[key]}")`);
    }
    if (!Number.isInteger(config.variants) || config.variants < 1 || config.variants > 100) throw new Error('variants doit etre un entier de 1 a 100');
    if (!Number.isInteger(config.slots) || config.slots < 1 || config.slots > 2000) throw new Error('slots doit etre un entier de 1 a 2000');
    if (!config.fonts?.p) throw new Error('fonts.p est obligatoire : la police des paragraphes');

    const fonts = Object.fromEntries(Object.entries(config.fonts).map(([kind, path]) => [kind, resolve(root, path)]));
    for (const path of Object.values(fonts)) {
        if (!existsSync(path)) throw new Error(`Police introuvable : ${path}`);
    }
    const source = resolve(root, config.source);
    return {
        ...config,
        fonts,
        source,
        manifest: resolve(source, 'manifest.json'),
        output: resolve(root, config.publicDir, `.${config.assetBase}`),
    };
}
