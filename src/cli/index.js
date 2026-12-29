#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findLeaks, report } from './check.js';
import { loadConfig } from './config.js';

const GENERATOR = fileURLToPath(new URL('../../generator/generate.py', import.meta.url));
const HELP = `Usage :
  text-protection build [--force]   brouille les textes modifies (--force : tous)
  text-protection check [dossier]   echoue si un texte protege est en clair (defaut : dist)`;

function build(args) {
    const config = JSON.stringify({ ...loadConfig(), force: args.includes('--force') });
    const candidates = process.env.PYTHON
        ? [[process.env.PYTHON]]
        : process.platform === 'win32' ? [['python'], ['py', '-3']] : [['python3'], ['python']];
    for (const [command, ...before] of candidates) {
        if (spawnSync(command, [...before, '--version']).status !== 0) continue;
        const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
        return spawnSync(command, [...before, GENERATOR, config], { stdio: 'inherit', env }).status ?? 1;
    }
    throw new Error('Python 3 introuvable. L\'installer, ou indiquer son chemin dans la variable PYTHON.');
}

function check([folder = 'dist']) {
    const dist = resolve(folder);
    if (!existsSync(dist)) throw new Error(`${dist} n'existe pas. Construire le site d'abord.`);
    const leaks = findLeaks(loadConfig().source, dist);
    if (leaks.length) throw new Error(`Texte protege en clair :\n${report(leaks)}`);
    console.log('Aucun texte protege en clair.');
    return 0;
}

const [command, ...args] = process.argv.slice(2);
try {
    if (command === 'build') process.exitCode = build(args);
    else if (command === 'check') process.exitCode = check(args);
    else {
        console.log(HELP);
        process.exitCode = command ? 1 : 0;
    }
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
