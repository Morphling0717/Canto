import {
    loadLucideIcons,
    resolveLucideIconNode,
    resolveLucideIconNames,
} from '../../../services/lucideIconResolver';

// src/components/visualizer/sonnet/sonnetIcons.ts
// Validates theme icon names and produces cacheable SVG data URLs for Pixi
// without importing `react-dom/server` (saves ~230 KB raw from `vendor-react`).
const SONNET_FALLBACK_ICON = 'Flower';

const escapeXmlAttr = (value: string): string =>
    value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

/**
 * Loads the theme's icons and returns the usable ones, or the Lucide flower when none is loaded,
 * so buildSonnetIconDataUrl can draw every returned name right away.
 */
export const loadSonnetIconNames = async (names: string[] | undefined): Promise<string[]> => {
    await loadLucideIcons(names);
    const resolved = resolveLucideIconNames(names);
    if (resolved.length > 0) return resolved;
    await loadLucideIcons([SONNET_FALLBACK_ICON]);
    return [SONNET_FALLBACK_ICON];
};

// Spreads icon particles through the scene while guaranteeing every available theme icon is used.
export const buildSonnetIconParticleIndices = (
    iconCount: number,
    particleCount: number,
    seed: number,
): Array<number | null> => {
    const safeIconCount = Math.max(0, Math.floor(iconCount));
    const safeParticleCount = Math.max(0, Math.floor(particleCount));
    if (safeIconCount === 0) {
        return Array.from({ length: safeParticleCount }, () => null);
    }

    const iconParticleCount = Math.min(
        safeParticleCount,
        Math.max(Math.ceil(safeParticleCount / 4), safeIconCount),
    );
    let emittedIconCount = 0;
    return Array.from({ length: safeParticleCount }, (_, index) => {
        const previousBand = Math.floor(index * iconParticleCount / safeParticleCount);
        const currentBand = Math.floor((index + 1) * iconParticleCount / safeParticleCount);
        if (currentBand === previousBand) {
            return null;
        }

        const iconIndex = ((seed + emittedIconCount) % safeIconCount + safeIconCount) % safeIconCount;
        emittedIconCount += 1;
        return iconIndex;
    });
};

// Distributes icon starts across most of a shot while reserving time for the final reveal.
export const resolveSonnetIconEntryPhase = (index: number, iconCount: number) => {
    const safeCount = Math.max(0, Math.floor(iconCount));
    if (safeCount <= 1) return 0.12;
    const safeIndex = Math.min(safeCount - 1, Math.max(0, Math.floor(index)));
    return 0.04 + (safeIndex / (safeCount - 1)) * 0.82;
};

export const resolveSonnetIconEntryDuration = (sceneDuration: number, preferredDuration: number) => {
    const safeSceneDuration = Math.max(0.01, sceneDuration);
    return Math.min(
        Math.max(0.01, preferredDuration),
        Math.max(0.08, safeSceneDuration * 0.18),
        safeSceneDuration,
    );
};

export const resolveSonnetIconEntryDelay = (
    entryPhase: number,
    sceneDuration: number,
    entryDuration: number,
) => Math.min(1, Math.max(0, entryPhase)) * Math.max(0, sceneDuration - entryDuration);

export const buildSonnetIconTextureKey = (
    name: string,
    color: string,
    strokeWidth: number,
    size: number,
    resolution: number,
) => `${name}|${color}|${strokeWidth}|${size}|${resolution}`;

export const buildSonnetIconDataUrl = (
    name: string,
    color: string,
    strokeWidth: number,
    size: number,
) => {
    const iconNode = resolveLucideIconNode(name);
    if (!iconNode || iconNode.length === 0) return null;

    // Matches Lucide's `absoluteStrokeWidth={true}` formula: `Number(strokeWidth) * 24 / Number(size)`
    const safeSize = Number.isFinite(size) && size > 0 ? size : 24;
    const safeStroke = Number.isFinite(strokeWidth) && strokeWidth > 0 ? strokeWidth : 2;
    const computedStroke = (safeStroke * 24) / safeSize;

    const children = iconNode
        .map(([tag, attrs]) => {
            const serializedAttrs = Object.entries(attrs ?? {})
                .filter(([k, v]) => k !== 'key' && v !== undefined && v !== null)
                .map(([k, v]) => `${k}="${escapeXmlAttr(String(v))}"`)
                .join(' ');
            return `<${tag}${serializedAttrs ? ` ${serializedAttrs}` : ''}/>`;
        })
        .join('');

    const markup =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${safeSize}" height="${safeSize}" ` +
        `viewBox="0 0 24 24" fill="none" stroke="${escapeXmlAttr(color)}" ` +
        `stroke-width="${computedStroke}" stroke-linecap="round" stroke-linejoin="round">` +
        `${children}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
};
