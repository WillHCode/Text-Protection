import { readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const TEXT_FILES = new Set(['.html', '.htm', '.js', '.mjs', '.css', '.json', '.xml', '.txt', '.svg', '.map', '.md', '.webmanifest']);
const WINDOW = 6;   // mots consecutifs identiques = fuite

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', rsquo: '’', eacute: 'é', egrave: 'è', agrave: 'à' };

export function words(text) {
    return text
        .replace(/\\u([0-9a-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
        .replace(/\\[nrt]/g, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&#x([0-9a-f]{1,6});/gi, (_, code) => String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)))
        .replace(/&#(\d{1,7});/g, (_, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
        .replace(/&(\w+);/g, (all, name) => ENTITIES[name] ?? all)
        .normalize('NFC')
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function findLeaks(source, dist) {
    const phrases = new Map();
    for (const name of readdirSync(source).filter((file) => file.endsWith('.md'))) {
        for (const paragraph of readFileSync(join(source, name), 'utf8').split(/\r?\n\r?\n/)) {
            const list = words(paragraph);
            const size = Math.min(WINDOW, list.length);
            /* Trop court pour etre distinctif */
            if (size < 4) continue;
            for (let i = 0; i + size <= list.length; i++) phrases.set(list.slice(i, i + size).join(' '), name);
        }
    }

    const sizes = new Set([...phrases.keys()].map((phrase) => phrase.split(' ').length));
    const leaks = [];
    for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile() || !TEXT_FILES.has(extname(entry.name).toLowerCase())) continue;
        const file = join(entry.parentPath, entry.name);
        const list = words(readFileSync(file, 'utf8'));
        search: for (const size of sizes) {
            for (let i = 0; i + size <= list.length; i++) {
                const phrase = list.slice(i, i + size).join(' ');
                if (!phrases.has(phrase)) continue;
                leaks.push({ file: relative(dist, file), doc: phrases.get(phrase), phrase });
                break search;
            }
        }
    }
    return leaks;
}

export function report(leaks) {
    return leaks.map(({ file, doc, phrase }) => `  ${file} contient un passage de ${doc} : « ${phrase} »`).join('\n');
}
