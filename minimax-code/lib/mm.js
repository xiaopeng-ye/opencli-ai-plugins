// Shared helpers for driving the MiniMax Code desktop app (Electron) over CDP.
// The app must run with --remote-debugging-port and OPENCLI_CDP_ENDPOINT must point at it.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ArgumentError, CommandExecutionError } from '@jackwener/opencli/errors';

// Alias -> internal menu id (data-menu-id suffix, also shown in the "Model: …" label).
export const VIDEO_MODELS = {
    'h3': 'MiniMax-H3',
    'h3.0': 'MiniMax-H3',
    'h3-max': 'MiniMax-H3-Max',
    'hailuo-2.3': 'MiniMax-H2.3',
    'h2.3': 'MiniMax-H2.3',
};
export const RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
export const RESOLUTIONS = ['768P', '1080P', '2K'];
export const DEFAULT_OUT = '~/tmp/minimax-videos';

export function unwrap(v) {
    return v && typeof v === 'object' && 'session' in v && 'data' in v ? v.data : v;
}

export async function evaluate(page, js) {
    return unwrap(await page.evaluate(js));
}

export function requireCdp() {
    if (!process.env.OPENCLI_CDP_ENDPOINT) {
        throw new CommandExecutionError(
            'OPENCLI_CDP_ENDPOINT is not set',
            'Launch MiniMax Code with --remote-debugging-port=9222, then export OPENCLI_CDP_ENDPOINT=http://127.0.0.1:9222 OPENCLI_CDP_TARGET=archon',
        );
    }
}

export function expandHome(p) {
    const s = String(p ?? '').trim();
    if (s === '~') return os.homedir();
    return s.startsWith('~/') ? path.join(os.homedir(), s.slice(2)) : s;
}

export function resolveModel(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    return VIDEO_MODELS[raw.toLowerCase()] || raw;
}

export function parseDuration(value) {
    const n = Number.parseInt(String(value ?? '5').replace(/s$/i, ''), 10);
    if (!Number.isInteger(n) || n < 5 || n > 15) throw new ArgumentError('--duration must be 5-15 (seconds)');
    return `${n}s`;
}

export function resolveRefs(value) {
    const files = String(value ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((f) => path.resolve(expandHome(f)));
    for (const f of files) {
        if (!fs.existsSync(f)) throw new ArgumentError(`Reference file not found: ${f}`);
    }
    return files;
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.mov': 'video/quicktime' };

/** Start a fresh task on the home screen. */
export async function newTask(page) {
    const ok = await evaluate(page, `
      (() => {
        const btn = Array.from(document.querySelectorAll('button, a, [role="button"]'))
          .find((e) => /^new task/i.test((e.innerText || '').trim()));
        if (!btn) return false;
        btn.click();
        return true;
      })()
    `);
    if (!ok) throw new CommandExecutionError('Could not find "New task" in MiniMax Code');
    await page.sleep(1.2);
}

/** Turn on video mode (video-creator skill) via the "Video Generation" tab toggle. */
export async function enableVideoMode(page) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const on = await evaluate(page, `!!document.querySelector('button[aria-label="Remove video-creator"]')`);
        if (on) return;
        const clicked = await evaluate(page, `
          (() => {
            const t = document.getElementById('home-recommendation-tab-video-generation');
            if (!t) return false;
            t.click();
            return true;
          })()
        `);
        if (!clicked) throw new CommandExecutionError('Video Generation entry not found on the MiniMax Code home screen');
        await page.sleep(1);
    }
    throw new CommandExecutionError('Could not enable MiniMax Code video mode');
}

async function closePopovers(page) {
    await evaluate(page, `
      (() => {
        const opts = { bubbles: true, cancelable: true, view: window };
        document.body.dispatchEvent(new PointerEvent('pointerdown', opts));
        document.body.dispatchEvent(new MouseEvent('mousedown', opts));
        document.body.dispatchEvent(new MouseEvent('mouseup', opts));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        return true;
      })()
    `);
    await page.sleep(0.4);
}

/** Pick the video model from the "Model: …" menu (by internal id, e.g. MiniMax-H2.3). */
export async function setModel(page, modelId) {
    if (!modelId) return;
    const label = async () => String(await evaluate(page, `(document.querySelector('button[aria-label^="Model: "]') || {}).ariaLabel || ''`)).replace(/^Model: /, '');
    if ((await label()) === modelId) return;
    await evaluate(page, `(() => { const b = document.querySelector('button[aria-label^="Model: "]'); b && b.click(); return !!b; })()`);
    await page.sleep(0.6);
    // rc-menu ignores clicks on the <li>; the handler sits on the inner label span.
    const picked = await evaluate(page, `
      ((id) => {
        const items = Array.from(document.querySelectorAll('[role="menuitemradio"][data-menu-id]'));
        const li = items.find((e) => e.getAttribute('data-menu-id').endsWith('-' + id));
        if (!li) return items.map((e) => e.innerText.trim()).join(' | ');
        const span = Array.from(li.querySelectorAll('span')).find((x) => x.children.length === 0 && x.innerText.trim()) || li;
        span.click();
        return true;
      })(${JSON.stringify(modelId)})
    `);
    if (picked !== true) throw new CommandExecutionError(`Video model "${modelId}" not found`, `Available: ${picked}`);
    await page.sleep(0.6);
    if ((await label()) !== modelId) throw new CommandExecutionError(`Could not switch video model to ${modelId}`, `Current: ${await label()}`);
    await closePopovers(page);
}

/**
 * Set ratio / resolution / duration in the "Video parameters" dialog.
 * One click per evaluate: the dialog's handlers close over stale state, so
 * several clicks in one tick overwrite each other.
 */
export async function setVideoParams(page, { ratio, resolution, duration }) {
    const open = async () => {
        const visible = await evaluate(page, `Array.from(document.querySelectorAll('button[role="radio"]')).some((e) => e.getBoundingClientRect().width > 0)`);
        if (!visible) {
            await evaluate(page, `(() => { const b = document.querySelector('button[aria-label^="Video parameters"]'); b && b.click(); return !!b; })()`);
            await page.sleep(0.6);
        }
    };
    for (const value of [ratio, resolution, duration].filter(Boolean)) {
        await open();
        const state = await evaluate(page, `
          ((value) => {
            const btn = Array.from(document.querySelectorAll('button[role="radio"]')).filter((e) => e.getBoundingClientRect().width > 0)
              .find((b) => (b.getAttribute('aria-label') || b.innerText || '').trim().toLowerCase() === value.toLowerCase());
            if (!btn) return 'missing';
            if (btn.getAttribute('aria-checked') === 'true') return 'already';
            btn.click();
            return 'clicked';
          })(${JSON.stringify(value)})
        `);
        if (state === 'missing') {
            const options = await evaluate(page, `Array.from(document.querySelectorAll('button[role="radio"]')).filter((e) => e.getBoundingClientRect().width > 0).map((b) => (b.getAttribute('aria-label') || b.innerText).trim()).join(' ')`);
            throw new CommandExecutionError(`Video parameter not available for this model: ${value}`, `Options: ${options}`);
        }
        await page.sleep(0.5);
    }
    const label = String(await evaluate(page, `(document.querySelector('button[aria-label^="Video parameters"]') || {}).ariaLabel || ''`));
    const missing = [ratio, resolution, duration].filter((v) => v && !label.toLowerCase().includes(v.toLowerCase()));
    if (missing.length) throw new CommandExecutionError(`Video parameters not applied: ${missing.join(', ')}`, label);
    await closePopovers(page);
}

/** Remove reference images left over from a previous draft. */
export async function clearReferences(page) {
    for (let i = 0; i < 10; i += 1) {
        const removed = await evaluate(page, `
          (() => {
            const b = document.querySelector('[data-testid^="attachment-remove-"]');
            if (!b) return false;
            b.click();
            return true;
          })()
        `);
        if (!removed) return;
        await page.sleep(0.3);
    }
}

/** Read back the composer's current video settings. */
export async function readVideoSettings(page) {
    return evaluate(page, `
      (() => ({
        mode: !!document.querySelector('button[aria-label="Remove video-creator"]'),
        model: ((document.querySelector('button[aria-label^="Model: "]') || {}).ariaLabel || '').replace(/^Model: /, ''),
        params: ((document.querySelector('button[aria-label^="Video parameters"]') || {}).ariaLabel || '').replace(/^Video parameters: /, ''),
        references: document.querySelectorAll('[data-testid^="attachment-remove-"]').length,
        prompt: ((document.querySelector('[contenteditable="true"]') || {}).innerText || '').trim(),
      }))()
    `);
}

/** Attach reference images/videos via the hidden video-reference file input. */
export async function attachReferences(page, files) {
    if (!files.length) return 0;
    const payload = files.map((f) => ({
        name: path.basename(f),
        type: MIME[path.extname(f).toLowerCase()] || 'application/octet-stream',
        b64: fs.readFileSync(f).toString('base64'),
    }));
    const res = await evaluate(page, `
      ((items) => {
        const input = document.querySelector('input[data-testid="video-reference-file-input"]');
        if (!input) return { ok: false, reason: 'video reference input not found' };
        const dt = new DataTransfer();
        for (const it of items) {
          const bin = atob(it.b64);
          const u = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) u[i] = bin.charCodeAt(i);
          dt.items.add(new File([u], it.name, { type: it.type }));
        }
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, n: dt.files.length };
      })(${JSON.stringify(payload)})
    `);
    if (!res?.ok) throw new CommandExecutionError(`Reference upload failed: ${res?.reason || 'unknown'}`);
    for (let i = 0; i < 20; i += 1) {
        await page.sleep(0.5);
        const n = await evaluate(page, `document.querySelectorAll('[data-testid^="attachment-remove-"]').length`);
        if (n >= res.n) return n;
    }
    throw new CommandExecutionError('Reference image did not appear in the MiniMax Code composer');
}

/** Type the prompt into the composer. */
export async function fillPrompt(page, prompt) {
    const r = await page.fillText('[contenteditable="true"]', prompt);
    if (r && r.verified === false) {
        const squash = (s) => String(s || '').replace(/\s+/g, '');
        if (!squash(r.actual).includes(squash(prompt).slice(0, 30))) {
            throw new CommandExecutionError('Could not type the prompt into MiniMax Code');
        }
    }
}

/** Click "Send message" and wait until the composer is cleared (task started). */
export async function sendMessage(page) {
    const clicked = await evaluate(page, `
      (() => {
        const b = document.querySelector('[data-testid="send-button"], [aria-label="Send message"]');
        if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return false;
        b.click();
        return true;
      })()
    `);
    if (!clicked) throw new CommandExecutionError('Send button not found or disabled');
    for (let i = 0; i < 20; i += 1) {
        await page.sleep(0.5);
        const text = await evaluate(page, `((document.querySelector('[contenteditable="true"]') || {}).innerText || '').trim()`);
        if (!text || text === 'video-creator') return;
    }
    throw new CommandExecutionError('Message was not sent (composer still has text)');
}

/** MiniMax Code working directory (where the agent writes outputs). */
export function workingDirectory() {
    if (process.env.MINIMAX_WORKDIR) return path.resolve(expandHome(process.env.MINIMAX_WORKDIR));
    try {
        const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), 'Library/Application Support/MiniMax Agent/minimax-agent-config.json'), 'utf8'));
        if (cfg?.config?.workingDirectory) return cfg.config.workingDirectory;
    } catch { /* fall through */ }
    return path.join(os.homedir(), '.minimax-agent', 'projects');
}

/** Video task records maintained by the video-creator skill. */
export function readTaskRecords() {
    const file = path.join(workingDirectory(), '.tmp', 'h3', 'task-records.json');
    try {
        const recs = JSON.parse(fs.readFileSync(file, 'utf8'));
        return Array.isArray(recs) ? recs : [];
    } catch {
        return [];
    }
}

/** Agent run state from the UI: running, pending permission prompt, last text. */
export async function readAgentState(page) {
    return evaluate(page, `
      (() => {
        const deny = Array.from(document.querySelectorAll('button, [role="button"]')).find((b) => (b.innerText || '').trim().startsWith('Deny'));
        const text = (document.body.innerText || '').replace(/\\s+/g, ' ');
        const perm = deny ? (text.match(/ermission request.{0,240}/) || [''])[0] : '';
        return {
          running: !!document.querySelector('[data-testid="stop-button"]'),
          permission: perm,
          tail: text.slice(-400),
        };
      })()
    `);
}

/** Final video files (not .part) in the working directory modified after sinceMs. */
export function findNewVideos(sinceMs) {
    const root = workingDirectory();
    const out = [];
    const walk = (dir, depth) => {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (depth < 3 && e.name !== 'node_modules' && e.name !== '.tmp' && e.name !== 'prepared-media') walk(full, depth + 1);
            } else if (/\.(mp4|mov|webm)$/i.test(e.name)) {
                const st = fs.statSync(full);
                if (st.mtimeMs >= sinceMs) out.push({ file: full, size: st.size, mtimeMs: st.mtimeMs });
            }
        }
    };
    walk(root, 0);
    return out.sort((x, y) => x.mtimeMs - y.mtimeMs);
}

const TERMINAL_FAIL = /^(failed|error|cancel|rejected)/i;

/**
 * Wait for the video submitted at `sinceMs`. Success = a new final video file in the
 * working directory (size stable across two polls). Failure = a task record in a failed
 * state. The skill does not always write task records, so files are the primary signal.
 */
export async function waitForVideo(page, sinceMs, { timeoutSeconds, outDir }) {
    const deadline = Date.now() + timeoutSeconds * 1000;
    let lastSizes = '';
    while (Date.now() < deadline) {
        await page.sleep(10);
        const files = findNewVideos(sinceMs);
        const sizes = files.map((f) => `${f.file}:${f.size}`).join('|');
        if (files.length && sizes === lastSizes) {
            const dest = path.resolve(expandHome(outDir));
            fs.mkdirSync(dest, { recursive: true });
            const rec = readTaskRecords().filter((r) => Number(r.submitted_at_ms) >= sinceMs - 5000).pop();
            return files.map((f) => {
                const target = path.join(dest, path.basename(f.file));
                fs.copyFileSync(f.file, target);
                return { status: 'saved', file: target, source: f.file, size: f.size, model: rec?.submitted_model || '', task_id: rec?.provider_task_id || '' };
            });
        }
        lastSizes = sizes;
        if (files.length) continue;

        const rec = readTaskRecords().filter((r) => Number(r.submitted_at_ms) >= sinceMs - 5000).pop();
        const status = String(rec?.terminal_status || '');
        if (rec && TERMINAL_FAIL.test(status)) {
            const msg = rec.error_note || rec.failure?.message || (rec.error_code ? `HTTP ${rec.error_code}` : status);
            throw new CommandExecutionError(`MiniMax video generation failed: ${status}${rec.error_code ? ` (${rec.error_code})` : ''}`, String(msg).slice(0, 400));
        }
        // The UI may show another conversation (the user can navigate freely), so
        // liveness comes from the agent's background-task activity on disk.
        const st = await readAgentState(page).catch(() => null);
        if (st?.permission) {
            throw new CommandExecutionError('MiniMax Code is waiting for a permission approval', `${st.permission} — approve or deny it in the app (or switch Smart Authorize to a more permissive mode).`);
        }
        if (Date.now() - lastAgentActivity() > 300000 && Date.now() - sinceMs > 300000) {
            throw new CommandExecutionError('The agent has been idle for 5 minutes without producing a video', st?.tail || 'Open the task in MiniMax Code to see why.');
        }
    }
    throw new CommandExecutionError(`Timed out after ${timeoutSeconds}s`, 'The task keeps running in MiniMax Code; its output lands in the working directory under videos/.');
}

/** Most recent modification time (ms) of the agent's background task outputs. */
export function lastAgentActivity() {
    const dir = path.join(os.homedir(), '.minimax', 'background-tasks');
    let latest = 0;
    try {
        for (const name of fs.readdirSync(dir)) {
            const m = fs.statSync(path.join(dir, name)).mtimeMs;
            if (m > latest) latest = m;
        }
    } catch { /* ignore */ }
    return latest;
}
