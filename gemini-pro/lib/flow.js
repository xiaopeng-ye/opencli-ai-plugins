// Google Flow (flow.google.com) helpers.
//
// Flow generation goes through its creation agent chat (StreamChat RPC guarded by
// reCAPTCHA Enterprise), so we drive the real page instead of calling RPCs.
// The send button only accepts trusted input, so Flow commands run in a
// foreground window and use CDP clicks for submission.
import { ArgumentError, CommandExecutionError, TimeoutError } from '@jackwener/opencli/errors';
import { createHash } from 'node:crypto';
import { displayPath, downloadToFile, evaluate, stamp, trustedClick } from './common.js';
import { uploadThroughCapturedInput } from './upload.js';

export const FLOW_DOMAIN = 'flow.google.com';
export const FLOW_HOME = 'https://flow.google.com/';
export const DEFAULT_FLOW_DIR = '~/tmp/flow';

export const IMAGE_RATIOS = ['16:9', '4:3', '1:1', '3:4', '9:16'];
export const VIDEO_RATIOS = ['16:9', '9:16'];

// Model aliases → substrings matched against the picker menu (normalized, case-insensitive).
export const IMAGE_MODELS = {
    'nano-banana-2.1': 'nano banana 2.1',
    'nano-banana-pro': 'nano banana pro',
    'nano-banana-2-lite': 'nano banana 2 lite',
};
export const VIDEO_MODELS = {
    'omni-flash': 'omni 1.1 flash',
    'veo-3.1-lite': 'veo 3.1 - lite',
    'veo-3.1-fast': 'veo 3.1 - fast',
    'veo-3.1-quality': 'veo 3.1 - quality',
};

const HELPERS = `
  const isVisible = (el) => {
    if (!(el instanceof Element)) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9.:\\u4e00-\\u9fff]+/g, ' ').trim();
`;

export function parseProjectId(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const m = raw.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    if (!m) throw new ArgumentError(`Not a Flow project id or URL: ${raw}`);
    return m[0].toLowerCase();
}

export function projectUrl(id) {
    return `${FLOW_HOME}project/${id}`;
}

export async function currentProjectId(page) {
    const url = await evaluate(page, 'location.href').catch(() => '');
    const m = String(url || '').match(/\/project\/([0-9a-f-]{36})/i);
    return m ? m[1].toLowerCase() : '';
}

/** Close onboarding / changelog dialogs that block the UI. */
export async function dismissDialogs(page) {
    await evaluate(page, `
      (() => {
        ${HELPERS}
        const labels = ['开始使用', 'get started', '知道了', 'got it', 'ok, got it', '关闭横幅', 'close banner'];
        let n = 0;
        for (const b of document.querySelectorAll('[role="dialog"] button, .cdk-overlay-container button, button[aria-label]')) {
          if (!isVisible(b)) continue;
          const t = norm(b.textContent);
          const a = norm(b.getAttribute('aria-label'));
          if (labels.some((l) => t === norm(l) || a === norm(l))) { b.click(); n += 1; }
        }
        return n;
      })()
    `);
}

/**
 * Accept the "image usage rights" dialog Flow shows after uploads
 * (user opted in to always accept when using --ref).
 */
export async function acceptUploadTerms(page) {
    return !!(await evaluate(page, `
      (() => {
        ${HELPERS}
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], mat-dialog-container, .cdk-overlay-pane')).filter(isVisible);
        for (const d of dialogs) {
          const text = d.innerText || '';
          if (!/使用权|必要权利|usage rights|necessary rights|prohibited use policy|使用限制政策/i.test(text)) continue;
          const btn = Array.from(d.querySelectorAll('button')).filter(isVisible)
            .find((b) => /^(我同意|同意|i agree|agree|accept)$/i.test((b.textContent || '').trim()));
          if (btn) { btn.click(); return true; }
        }
        return false;
      })()
    `));
}

/** List projects from the Flow home page. */
export async function listProjects(page) {
    await page.goto(FLOW_HOME, { waitUntil: 'load', settleMs: 3000 });
    await dismissDialogs(page);
    const rows = await evaluate(page, `
      (() => {
        const out = [];
        const seen = new Set();
        for (const a of document.querySelectorAll('a[href*="/project/"]')) {
          const m = a.href.match(/\\/project\\/([0-9a-f-]{36})/i);
          if (!m || seen.has(m[1])) continue;
          seen.add(m[1]);
          const card = a.closest('[class*="card"], li, article') || a.parentElement;
          const title = (card && card.innerText || a.innerText || '').split('\\n').map((s) => s.trim())
            .filter((s) => s && !/^(edit|delete|more_vert)$/.test(s))[0] || '';
          out.push({ id: m[1], title, url: a.href });
        }
        return out;
      })()
    `);
    return Array.isArray(rows) ? rows : [];
}

/** Create a new project from the home page and return its id. */
export async function createProject(page) {
    await page.goto(FLOW_HOME, { waitUntil: 'load', settleMs: 3000 });
    await dismissDialogs(page);
    const clicked = await evaluate(page, `
      (() => {
        ${HELPERS}
        const btn = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(isVisible)
          .find((b) => /新建项目|new project/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()
    `);
    if (!clicked) throw new CommandExecutionError('Could not find the "New project" button on Flow home');
    for (let i = 0; i < 30; i += 1) {
        await page.sleep(1);
        const id = await currentProjectId(page);
        if (id) return id;
    }
    throw new CommandExecutionError('Flow did not open the new project');
}

/** Navigate to a project (or create one) and wait for the composer. */
export async function openProject(page, projectArg) {
    let id = projectArg === 'new' || !projectArg ? '' : parseProjectId(projectArg);
    if (!id) {
        id = await createProject(page);
    } else {
        // Always (re)load so leftovers from a previous run (open panels, drafts) are cleared.
        await page.goto(projectUrl(id), { waitUntil: 'load', settleMs: 3000 });
    }
    for (let i = 0; i < 30; i += 1) {
        await dismissDialogs(page);
        await acceptUploadTerms(page);
        const ready = await evaluate(page, `!!document.querySelector('.ProseMirror')`);
        if (ready) return id;
        await page.sleep(1);
    }
    throw new CommandExecutionError('Flow composer did not load', `Open ${projectUrl(id)} in Chrome and check you are signed in.`);
}

/**
 * Composer button lookup by Material icon ligature text (language-independent):
 * walk up from the ProseMirror editor until a container holds the icon button.
 */
function composerButtonExpr(icon) {
    return `(() => {
      let node = document.querySelector('.ProseMirror');
      for (let depth = 0; node && depth < 8; depth += 1) {
        node = node.parentElement;
        if (!node) break;
        const hit = Array.from(node.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === ${JSON.stringify(icon)});
        if (hit) return hit;
      }
      return null;
    })()`;
}

/**
 * Apply per-project agent settings: auto-confirm, aspect ratio, output count and model.
 * Settings panel layout: confirm radios, image [ratio, count, model], video [ratio, count, model], Save.
 */
export async function applyAgentSettings(page, { kind, ratio, count, model, autoConfirm }) {
    const opened = await evaluate(page, `
      (() => {
        ${HELPERS}
        const save = Array.from(document.querySelectorAll('button')).find((b) => b.className.includes('settings-save-button') && isVisible(b));
        if (save) return true;
        const btn = ${composerButtonExpr('tune')};
        if (!btn) return false;
        btn.click();
        return true;
      })()
    `);
    if (!opened) throw new CommandExecutionError('Could not open Flow agent settings');
    await page.sleep(1);

    const result = await evaluate(page, `
      ((opts) => {
        ${HELPERS}
        const save = Array.from(document.querySelectorAll('button')).find((b) => b.className.includes('settings-save-button'));
        if (!save) return { ok: false, reason: 'settings panel not found' };
        let panel = save.parentElement;
        while (panel && !panel.querySelector('mat-radio-group, [role="radiogroup"]')) panel = panel.parentElement;
        if (!panel) return { ok: false, reason: 'settings panel root not found' };
        const notes = [];

        if (opts.autoConfirm !== null) {
          const radio = panel.querySelector('input[type="radio"][value="' + (opts.autoConfirm ? '2' : '1') + '"]');
          if (radio && !radio.checked) radio.click();
          if (!radio) notes.push('confirm-radio-missing');
        }

        const groups = Array.from(panel.querySelectorAll('mat-button-toggle-group'));
        // Expected order: image ratio, image count, video ratio, video count.
        const offset = opts.kind === 'video' ? 2 : 0;
        const ratioGroup = groups[offset];
        const countGroup = groups[offset + 1];
        const pick = (group, match) => {
          if (!group) return false;
          const btn = Array.from(group.querySelectorAll('button[role="radio"], button')).find((b) => match(norm(b.textContent)));
          if (!btn) return false;
          if (btn.getAttribute('aria-checked') !== 'true') btn.click();
          return true;
        };
        if (opts.ratio && !pick(ratioGroup, (t) => t.endsWith(opts.ratio))) return { ok: false, reason: 'ratio ' + opts.ratio + ' not available' };
        if (opts.count && !pick(countGroup, (t) => t === 'x' + opts.count)) return { ok: false, reason: 'count ' + opts.count + ' not available' };

        const picker = Array.from(panel.querySelectorAll('button[aria-haspopup="menu"]')).find((b) =>
          b.className.includes(opts.kind === 'video' ? 'video-model' : 'image-model'));
        if (opts.model) {
          if (!picker) return { ok: false, reason: 'model picker not found' };
          if (!norm(picker.textContent).includes(norm(opts.model))) {
            picker.click();
            return { ok: true, needModelMenu: true, notes };
          }
        }
        return { ok: true, notes };
      })(${JSON.stringify({ kind, ratio, count, model: model || '', autoConfirm })})
    `);
    if (!result?.ok) throw new CommandExecutionError(`Flow settings failed: ${result?.reason || 'unknown'}`);

    if (result.needModelMenu) {
        await page.sleep(0.8);
        const picked = await evaluate(page, `
          ((target) => {
            ${HELPERS}
            const items = Array.from(document.querySelectorAll('.cdk-overlay-container [role^="menuitem"], .cdk-overlay-container [role="option"]')).filter(isVisible);
            const hit = items.find((i) => norm(i.textContent).includes(norm(target)));
            if (!hit) return items.map((i) => (i.textContent || '').trim()).join(' | ');
            hit.click();
            return true;
          })(${JSON.stringify(model)})
        `);
        if (picked !== true) {
            throw new CommandExecutionError(`Flow model "${model}" not found`, `Available: ${picked}`);
        }
        await page.sleep(0.5);
    }

    await evaluate(page, `
      (() => {
        const save = Array.from(document.querySelectorAll('button')).find((b) => b.className.includes('settings-save-button'));
        if (save) save.click();
        return !!save;
      })()
    `);
    await page.sleep(1);
}

/** Asset picker options: [{ index, key, active }] keyed by thumbnail src + label. */
async function getPickerAssets(page) {
    const list = await evaluate(page, `
      (() => Array.from(document.querySelectorAll('.cdk-overlay-container button[role="option"], .cdk-overlay-container .asset-item'))
        .map((b, index) => {
          const img = b.querySelector('img');
          return {
            index,
            key: (img && (img.currentSrc || img.src) || '') + '|' + (b.textContent || '').trim(),
            ready: !!(img && img.complete && img.naturalWidth),
            active: b.className.includes('active') || b.getAttribute('aria-selected') === 'true',
          };
        }))()
    `);
    return Array.isArray(list) ? list : [];
}

/** Number of media attachments (thumbnails) inside the composer above the editor. */
async function countComposerAttachments(page) {
    const n = await evaluate(page, `
      (() => {
        let node = document.querySelector('.ProseMirror');
        for (let depth = 0; node && depth < 8; depth += 1) {
          node = node.parentElement;
          if (!node) break;
          if (node.querySelector('button[type="submit"]')) {
            return Array.from(node.querySelectorAll('img')).filter((img) => !img.closest('.cdk-overlay-container')).length;
          }
        }
        return 0;
      })()
    `);
    return typeof n === 'number' ? n : 0;
}

async function openAssetPicker(page) {
    const isOpen = async () => !!(await evaluate(page, `!!document.querySelector('.cdk-overlay-container .asset-item, .cdk-overlay-container [class*="search-input"]')`));
    if (await isOpen()) return;
    const opened = await evaluate(page, `
      (() => { const btn = ${composerButtonExpr('add')}; if (!btn) return false; btn.click(); return true; })()
    `);
    if (!opened) throw new CommandExecutionError('Could not find the Flow "add media" button next to the composer');
    for (let i = 0; i < 10; i += 1) {
        await page.sleep(0.5);
        if (await isOpen()) return;
    }
    throw new CommandExecutionError('The Flow asset picker did not open');
}

/**
 * Upload local reference images and attach them to the prompt
 * (Whisk-style subject / scene / style references, or first frame for video).
 * Flow: asset picker → "Upload media" → usage-rights dialog → select new asset → "Add to prompt".
 */
export async function attachFlowReferences(page, files) {
    let attached = 0;
    for (const file of files) {
        const baseline = await countComposerAttachments(page);
        await openAssetPicker(page);
        const before = new Set((await getPickerAssets(page)).map((a) => a.key));
        await uploadThroughCapturedInput(page, [file], async () => {
            const clicked = await evaluate(page, `
              (() => {
                ${HELPERS}
                const btn = Array.from(document.querySelectorAll('.cdk-overlay-container button')).filter(isVisible)
                  .find((b) => /^upload/.test((b.textContent || '').trim()) || /上传媒体|upload media/i.test(b.textContent || ''));
                if (!btn) return false;
                btn.click();
                return true;
              })()
            `);
            if (!clicked) throw new CommandExecutionError('Could not find the "Upload media" button in the Flow asset picker');
        });

        // Accept the usage-rights dialog, then make sure the upload ends up attached to the prompt.
        // Depending on project state Flow either auto-attaches the upload or leaves it selected
        // in the picker, waiting for "Add to prompt".
        let done = false;
        for (let i = 0; i < 90 && !done; i += 1) {
            await page.sleep(1);
            await acceptUploadTerms(page);
            if ((await countComposerAttachments(page)) > baseline) { done = true; break; }
            const pickerOpen = await evaluate(page, `!!document.querySelector('.cdk-overlay-container .asset-item')`);
            if (!pickerOpen) {
                if (i >= 5) await openAssetPicker(page).catch(() => {});
                continue;
            }
            const fresh = (await getPickerAssets(page)).find((a) => !before.has(a.key) && a.ready);
            if (!fresh) continue;
            await evaluate(page, `
              ((index) => {
                const options = Array.from(document.querySelectorAll('.cdk-overlay-container button[role="option"], .cdk-overlay-container .asset-item'));
                if (options[index] && !options[index].className.includes('active')) options[index].click();
                return true;
              })(${fresh.index})
            `);
            await page.sleep(0.6);
            await evaluate(page, `
              (() => {
                ${HELPERS}
                const btn = Array.from(document.querySelectorAll('.cdk-overlay-container button')).filter(isVisible)
                  .find((b) => /添加到提示|add to prompt/i.test(b.textContent || ''));
                if (btn) btn.click();
                return !!btn;
              })()
            `);
        }
        if (!done) throw new CommandExecutionError(`Uploaded reference was not attached to the Flow prompt: ${file}`);
        attached += 1;
    }
    // Make sure the picker is closed before typing.
    await evaluate(page, `(() => { document.querySelector('.cdk-overlay-backdrop')?.click(); return true; })()`);
    return attached;
}

/** Fill the agent composer and submit with a trusted click. */
export async function submitPrompt(page, prompt) {
    const filled = await page.fillText('.ProseMirror', prompt);
    if (filled && filled.verified === false) {
        // Attached reference chips live inside the editor, so compare by containment.
        const squash = (s) => String(s || '').replace(/\s+/g, '');
        if (!squash(filled.actual).includes(squash(prompt).slice(0, 40))) {
            throw new CommandExecutionError('Could not type the prompt into the Flow composer', `Editor contains: ${String(filled.actual).slice(0, 200)}`);
        }
    }
    await page.sleep(0.4);
    // The send button ignores synthetic clicks.
    if (!(await trustedClick(page, 'button[type="submit"]'))) {
        throw new CommandExecutionError(
            'Flow requires a visible browser window to submit prompts',
            'Keep the Chrome automation window uncovered (not minimized) while submitting, then retry.',
        );
    }
}

/** Whether the agent is still working (a stop control replaces the send button). */
export async function isAgentBusy(page) {
    return !!(await evaluate(page, `
      (() => {
        ${HELPERS}
        let node = document.querySelector('.ProseMirror');
        for (let depth = 0; node && depth < 8; depth += 1) {
          node = node.parentElement;
          if (!node) break;
          const stop = Array.from(node.querySelectorAll('button')).filter(isVisible).find((b) => {
            const text = (b.textContent || '').trim().toLowerCase();
            const aria = (b.getAttribute('aria-label') || '').trim().toLowerCase();
            return ['stop', 'stop_circle', 'square'].includes(text) || /^(停止|stop)/.test(aria)
              || !!b.querySelector('mat-progress-spinner, [role="progressbar"]');
          });
          if (stop) return true;
          if (node.querySelector('button[type="submit"]')) break;
        }
        return false;
      })()
    `));
}

/** Media ids currently in the project grid (images and finished videos). */
export async function getMediaIds(page) {
    return (await getMediaItems(page)).map((m) => m.id);
}

/** Stable short id for tiles without data-media-id (video tiles): hash of the asb token. */
function tokenId(url) {
    const token = String(url || '').replace(/=[^/=]*$/, '');
    return token ? 'v' + createHash('sha1').update(token).digest('hex').slice(0, 15) : '';
}

/**
 * Describe media tiles in the grid: id, kind, title, asb URL.
 * Image tiles carry <img data-media-id>; video tiles only have a thumbnail <img>
 * whose asb token also serves the video.
 */
export async function getMediaItems(page) {
    const items = await evaluate(page, `
      (() => Array.from(document.querySelectorAll('flow-grid-tile-container')).map((tile) => {
        const videoTile = tile.querySelector('flow-video-tile');
        const img = tile.querySelector('img[data-media-id]') || tile.querySelector('img');
        const video = tile.querySelector('video');
        const progress = tile.querySelector('.progress-bar');
        const pct = progress ? parseFloat((progress.getAttribute('style') || '').replace(/.*--progress-percent:\\s*([\\d.]+)%.*/, '$1')) : NaN;
        const failed = /error|warning|失败|failed/i.test(tile.innerText || '') && !img;
        return {
          id: (img && img.getAttribute('data-media-id')) || '',
          kind: videoTile ? 'video' : 'image',
          title: tile.getAttribute('aria-label') || '',
          src: (video && (video.currentSrc || video.src)) || (img && (img.currentSrc || img.src)) || '',
          progress: Number.isFinite(pct) ? pct : null,
          failed,
        };
      }))()
    `);
    if (!Array.isArray(items)) return [];
    return items
        .filter((m) => m.src && (m.id || /\/asb\//.test(m.src)))
        .map((m) => ({ ...m, id: m.id || tokenId(m.src) }));
}

/** Count all tiles including pending ones (no media yet). */
export async function countTiles(page) {
    const n = await evaluate(page, `document.querySelectorAll('flow-grid-tile-container').length`);
    return typeof n === 'number' ? n : 0;
}

/** Latest agent text bubble (used to surface questions / refusals). */
export async function getLastAgentText(page) {
    const text = await evaluate(page, `
      (() => {
        const bubbles = Array.from(document.querySelectorAll('flow-agent-message, [class*="agent-message"], [class*="model-message"], [class*="response"]'))
          .map((n) => (n.innerText || '').trim()).filter(Boolean);
        return bubbles.length ? bubbles[bubbles.length - 1].slice(0, 800) : '';
      })()
    `);
    return typeof text === 'string' ? text : '';
}

/** Click a confirmation button if the agent asks before generating. */
export async function clickAgentConfirm(page) {
    return !!(await evaluate(page, `
      (() => {
        ${HELPERS}
        const btn = Array.from(document.querySelectorAll('button')).filter(isVisible)
          .find((b) => /^(生成|确认|继续|开始生成|generate|confirm|continue|yes)$/i.test((b.textContent || '').trim()) && b.type !== 'submit');
        if (!btn) return false;
        btn.click();
        return true;
      })()
    `));
}

/** Wait for `expected` new media of `kind` to appear and finish rendering. */
export async function waitForNewMedia(page, beforeIds, { kind, expected, beforeTiles, timeoutSeconds }) {
    const before = new Set(beforeIds);
    const deadline = Date.now() + timeoutSeconds * 1000;
    let idleRounds = 0;
    let stable = 0;
    let lastKey = '';
    while (Date.now() < deadline) {
        await page.sleep(5);
        const busy = await isAgentBusy(page);
        const fresh = (await getMediaItems(page)).filter((m) => !before.has(m.id) && m.kind === kind);
        const ready = fresh.filter((m) => !m.failed && (m.progress === null || m.progress >= 100 || m.progress === 0));
        // Tiles appear immediately as placeholders; the grid grows before media is ready.
        const pending = Math.max(0, (await countTiles(page)) - beforeTiles - ready.length);
        const key = ready.map((m) => m.id).join('|');
        if (ready.length >= expected && !pending) {
            stable = key === lastKey ? stable + 1 : 1;
            lastKey = key;
            if (stable >= 2) return ready;
            continue;
        }
        if (busy || pending > 0) { idleRounds = 0; continue; }
        if (ready.length) {
            // Agent idle, nothing pending: accept fewer outputs than requested.
            stable = key === lastKey ? stable + 1 : 1;
            lastKey = key;
            if (stable >= 3) return ready;
            continue;
        }
        idleRounds += 1;
        const text = await getLastAgentText(page);
        // Queued renders: the agent replies, the tile shows up later.
        if (/排队|正在处理|正在生成|稍后|queued|in progress|generating|will be ready/i.test(text)) { idleRounds = 0; continue; }
        if (idleRounds === 2 && (await clickAgentConfirm(page))) continue;
        if (idleRounds >= 6) {
            throw new CommandExecutionError('Flow agent finished without producing media', text || 'Open the project in Chrome to see the agent reply.');
        }
    }
    throw new TimeoutError(`flow ${kind}`, timeoutSeconds, 'Generation is still running. Use `opencli flow media --project <id>` and `opencli flow download` later.');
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

/** Resolve a model alias or free-form display name. */
export function resolveModel(kind, value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const table = kind === 'video' ? VIDEO_MODELS : IMAGE_MODELS;
    return table[raw.toLowerCase()] || raw;
}

/** Common arg definitions for `flow image` / `flow video`. */
export function generationArgs(kind) {
    const ratios = kind === 'video' ? VIDEO_RATIOS : IMAGE_RATIOS;
    const models = Object.keys(kind === 'video' ? VIDEO_MODELS : IMAGE_MODELS);
    return [
        { name: 'prompt', positional: true, required: true, help: `${kind === 'video' ? 'Video' : 'Image'} prompt (sent to the Flow creation agent)` },
        { name: 'project', default: 'new', help: 'Project id/URL to work in, or "new" to create a project' },
        { name: 'ratio', default: kind === 'video' ? '16:9' : '1:1', choices: ratios, help: 'Aspect ratio' },
        { name: 'count', type: 'int', default: 1, choices: ['1', '2', '3', '4'], help: 'Number of outputs (1-4)' },
        { name: 'model', help: `Model alias (${models.join(', ')}) or display name; default keeps the project setting` },
        { name: 'ref', help: 'Reference image(s), comma-separated local paths (subject / scene / style / first frame)' },
        { name: 'out', default: DEFAULT_FLOW_DIR, help: 'Output directory' },
        { name: 'no-download', type: 'boolean', default: false, help: 'Only generate; do not download files' },
        { name: 'async', type: 'boolean', default: false, help: 'Return right after submitting; fetch later with `flow media` / `flow download`' },
        { name: 'timeout', type: 'int', default: kind === 'video' ? 900 : 300, help: 'Max seconds to wait' },
    ];
}

/** Shared implementation for `flow image` / `flow video`. */
export async function runFlowGeneration(page, kwargs, kind, helpers) {
    const { requirePositiveInt, resolveInputFiles, resolveOutputDir, toBool } = helpers;
    const prompt = String(kwargs.prompt ?? '').trim();
    if (!prompt) throw new ArgumentError('prompt is required');
    const count = requirePositiveInt(kwargs.count ?? 1, 'count');
    if (count > 4) throw new ArgumentError('--count must be between 1 and 4');
    const timeout = requirePositiveInt(kwargs.timeout ?? 300, 'timeout');
    const ratio = String(kwargs.ratio || (kind === 'video' ? '16:9' : '1:1'));
    const model = resolveModel(kind, kwargs.model);
    const refs = kwargs.ref ? resolveInputFiles(kwargs.ref) : [];
    const outDir = resolveOutputDir(kwargs.out, DEFAULT_FLOW_DIR);

    const projectId = await openProject(page, kwargs.project);
    await applyAgentSettings(page, { kind, ratio, count, model, autoConfirm: true });
    if (refs.length) await attachFlowReferences(page, refs);

    // Explicit instruction keeps the agent from asking follow-up questions.
    const kindWord = kind === 'video' ? 'video' : 'image';
    const instruction = `${prompt}\n\n[Generate ${count} ${kindWord}${count > 1 ? 's' : ''} now, aspect ratio ${ratio}${refs.length ? ', using the attached reference image(s)' : ''}. Do not ask follow-up questions.]`;

    const beforeIds = await getMediaIds(page);
    const beforeTiles = await countTiles(page);
    await submitPrompt(page, instruction);

    // Confirm the agent picked up the prompt.
    let started = false;
    for (let i = 0; i < 20 && !started; i += 1) {
        await page.sleep(1);
        started = (await isAgentBusy(page)) || (await countTiles(page)) > beforeTiles;
    }
    if (!started) {
        throw new CommandExecutionError('Flow did not start working on the prompt', `Open ${projectUrl(projectId)} to check the composer.`);
    }
    if (toBool(kwargs.async)) {
        return [{ status: 'submitted', kind, project: projectId, url: projectUrl(projectId) }];
    }

    const items = await waitForNewMedia(page, beforeIds, { kind, expected: count, beforeTiles, timeoutSeconds: timeout });
    if (toBool(kwargs['no-download'] ?? kwargs.noDownload)) {
        return items.map((m) => ({ status: 'generated', kind: m.kind, id: m.id, project: projectId, url: projectUrl(projectId) }));
    }
    const rows = await saveFlowMedia(page, items, outDir);
    return rows.map((r) => ({ ...r, project: projectId }));
}
