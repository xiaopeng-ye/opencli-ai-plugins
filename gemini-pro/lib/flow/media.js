// Google Flow: media grid and downloads.
import { createHash } from 'node:crypto';
import { CommandExecutionError } from '@jackwener/opencli/errors';
import { displayPath, downloadToFile, evaluate, stamp } from '../common.js';

/** Stable short id for tiles without data-media-id (video tiles): hash of the asb token. */
function tokenId(url) {
    const token = String(url || '').replace(/=[^/=]*$/, '');
    return token ? 'v' + createHash('sha1').update(token).digest('hex').slice(0, 15) : '';
}

/**
 * Describe the rendered grid tiles: id, kind, title, asb URL, pending, failed.
 * Image tiles carry <img data-media-id>; video tiles only have a thumbnail <img>
 * whose asb token also serves the video. The grid is virtual: off-screen tiles are missing.
 */
export async function getTiles(page) {
    const tiles = await evaluate(page, `
      (() => Array.from(document.querySelectorAll('flow-grid-tile-container')).map((tile) => {
        const videoTile = tile.querySelector('flow-video-tile');
        const img = tile.querySelector('img[data-media-id]') || tile.querySelector('img');
        const video = tile.querySelector('video');
        return {
          id: (img && img.getAttribute('data-media-id')) || '',
          kind: videoTile ? 'video' : 'image',
          title: tile.getAttribute('aria-label') || '',
          src: (video && (video.currentSrc || video.src)) || (img && (img.currentSrc || img.src)) || '',
          pending: !!tile.querySelector('flow-pending-tile:not(.fading-out)'),
          failed: !!tile.querySelector('flow-error-tile'),
        };
      }))()
    `);
    return Array.isArray(tiles) ? tiles : [];
}

export function finishedMedia(tiles) {
    return tiles
        .filter((m) => !m.pending && !m.failed && m.src && (m.id || /\/asb\//.test(m.src)))
        .map((m) => ({ ...m, id: m.id || tokenId(m.src) }));
}

/** Wait until the project grid shows tiles, or says that the project is empty. */
async function waitForGrid(page) {
    let empty = 0;
    for (let i = 0; i < 40; i += 1) {
        const state = await evaluate(page, `
          document.querySelector('flow-grid-tile-container') ? 'tiles'
            : document.querySelector('.empty-project-message, .tiles-container.is-empty') ? 'empty' : ''
        `);
        if (state === 'tiles') return;
        empty = state === 'empty' ? empty + 1 : 0;
        if (empty >= 4) return;
        await renderIfHidden(page);
        await page.sleep(0.5);
    }
    throw new CommandExecutionError('The Flow media grid did not load (no flow-grid-tile-container and no "empty project" message)');
}

/**
 * A hidden tab runs no animation frames, so the virtual grid does not render the tiles
 * of a new scroll position (they are silently missing). A screenshot forces a frame.
 */
export async function renderIfHidden(page) {
    if (await evaluate(page, 'document.hidden')) await page.screenshot().catch(() => {});
}

/** Scroll the virtual grid (null = stay) and report whether tiles cover the visible part. */
async function scrollGrid(page, top) {
    return evaluate(page, `
      ((top) => {
        let box = document.querySelector('flow-grid-tile-container');
        while (box && !(box.scrollHeight > box.clientHeight + 5 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
        if (!box) return null;
        if (top !== null) box.scrollTop = top;
        const view = box.getBoundingClientRect();
        const lowest = Math.max(...Array.from(document.querySelectorAll('flow-grid-tile-container')).map((t) => t.getBoundingClientRect().bottom));
        // The page goes on below the grid (room for the composer), so stop at the end of the grid.
        const grid = document.querySelector('.tiles-container');
        const bottom = Math.min(view.bottom, grid ? grid.getBoundingClientRect().bottom : view.bottom);
        return {
          next: box.scrollTop + box.clientHeight * 0.8,
          end: box.scrollTop + box.clientHeight >= box.scrollHeight - 2,
          covered: lowest >= bottom - 40,
        };
      })(${JSON.stringify(top)})
    `);
}

/** All finished media of the project: scrolls through the virtual grid and back to the top. */
export async function listMedia(page) {
    await waitForGrid(page);
    const found = new Map();
    let top = 0;
    for (let screen = 0; screen < 500; screen += 1) {
        let pos = await scrollGrid(page, top);
        let tiles = [];
        for (let i = 0; i < 20; i += 1) {
            await renderIfHidden(page);
            await page.sleep(0.2);
            pos = await scrollGrid(page, null);
            tiles = await getTiles(page);
            if ((!pos || pos.covered) && tiles.every((t) => t.src || t.failed)) break;
        }
        if (pos && !pos.covered) {
            throw new CommandExecutionError('The Flow media grid stopped rendering while scrolling, so the media list would be incomplete', 'Retry with --window foreground.');
        }
        for (const m of finishedMedia(tiles)) if (!found.has(m.id)) found.set(m.id, m);
        if (!pos || pos.end) break;
        top = pos.next;
    }
    await scrollGrid(page, 0);
    await renderIfHidden(page);
    return [...found.values()];
}

/** Original-resolution download URL for a Flow media item. */
export function originalUrl(item) {
    const base = String(item.src || '').replace(/=[^/=]*$/, '');
    if (!base) return '';
    // Videos: `=mm,22,15` is what Flow's own <video> player requests (mp4).
    return item.kind === 'video' ? `${base}=mm,22,15` : `${base}=d`;
}

export async function saveFlowMedia(page, items, outDir) {
    const prefix = `flow_${stamp()}`;
    const rows = [];
    for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        const url = originalUrl(item);
        if (!url) continue;
        const name = `${prefix}_${item.id.slice(0, 8)}`;
        const saved = await downloadToFile(page, url, outDir, name, item.kind === 'video' ? '.mp4' : '.jpg');
        rows.push({ status: 'saved', kind: item.kind, id: item.id, file: displayPath(saved.filePath), size: saved.size });
    }
    return rows;
}
