import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { findLeaks } from '../src/cli/check.js';

function scan(content, file = 'index.html') {
    const root = mkdtempSync(join(tmpdir(), 'tp-'));
    mkdirSync(join(root, 'src'));
    mkdirSync(join(root, 'dist', 'page'), { recursive: true });
    writeFileSync(join(root, 'src', 'conte.md'), '> « L’été, le vieux phare veille encore sur la baie. »\n\nLa Pluie');
    writeFileSync(join(root, 'dist', 'page', file), content);
    return findLeaks(join(root, 'src'), join(root, 'dist'));
}

test('repere le texte, meme coupe par des balises ou des entites', () => {
    assert.equal(scan('<p>Le vieux <em>phare</em> veille\n encore sur la baie</p>').length, 1);
    assert.equal(scan('<p>L&rsquo;&eacute;t&#233;, le vieux phare veille encore</p>').length, 1);
    assert.equal(scan('const t = "le vieux phare\\n veille encore sur"', 'a.js').length, 1);
    assert.equal(scan('{"d":"l\\u2019\\u00e9t\\u00e9, le vieux phare veille"}', 'a.json').length, 1);
});

test('ignore les ressemblances et les titres courts', () => {
    assert.equal(scan('<h1>La Pluie</h1><p>Un vieux phare veille sur la baie</p>').length, 0);
});
