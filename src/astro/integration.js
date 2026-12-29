import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { findLeaks, report } from '../cli/check.js';
import { loadConfig } from '../cli/config.js';

const MODULE = 'virtual:text-protection';

const LABELS = {
    loading: 'Chargement du texte…',
    failed: 'Ce texte n’a pas pu être affiché.',
    retry: 'Réessayer',
    note: 'Texte protégé contre la copie automatisée, illisible par les lecteurs d’écran.',
    contact: 'Demander une version accessible',
    noscript: 'JavaScript est nécessaire pour afficher ce texte.',
};

/**
 * Integration Astro : fournit la configuration a <ProtectedText> et fait echouer
 * le build si un texte protege s'y trouve en clair.
 *
 * @param {{ contact?: string, labels?: Partial<typeof LABELS> }} [options]
 *        contact : lien pour demander une version accessible (mailto: ou page)
 */
export default function textProtection({ contact, labels } = {}) {
    let config;
    return {
        name: 'text-protection',
        hooks: {
            'astro:config:setup'({ config: astro, updateConfig }) {
                config = loadConfig(fileURLToPath(astro.root));
                updateConfig({
                    vite: {
                        ssr: { noExternal: ['text-protection'] },
                        optimizeDeps: { exclude: ['text-protection'] },
                        plugins: [virtualModule(config, { contact, labels: { ...LABELS, ...labels } })],
                    },
                });
            },
            'astro:build:done'({ dir, logger }) {
                const leaks = findLeaks(config.source, fileURLToPath(dir));
                if (leaks.length) throw new Error(`Texte protege en clair dans le build :\n${report(leaks)}`);
                logger.info('Aucun texte protege en clair dans le build.');
            },
        },
    };
}

function virtualModule(config, options) {
    return {
        name: 'text-protection',
        resolveId: (id) => (id === MODULE ? `\0${MODULE}` : undefined),
        load(id) {
            if (id !== `\0${MODULE}`) return;
            if (!existsSync(config.manifest)) throw new Error('Aucun texte genere. Lancer "npx text-protection build".');
            this.addWatchFile(config.manifest);
            return `export const manifest = ${readFileSync(config.manifest, 'utf8')};\nexport const options = ${JSON.stringify(options)};`;
        },
    };
}
