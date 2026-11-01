// Shared helpers for the gemini-pro plugin.
// This file lives in lib/ so the flat plugin scanner never registers it as a command.
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ArgumentError, CommandExecutionError } from '@jackwener/opencli/errors';

/** Unwrap the Browser Bridge `{ session, data }` envelope some evaluate calls return. */
export function unwrap(value) {
    if (value && typeof value === 'object' && !Array.isArray(value)
        && Object.prototype.hasOwnProperty.call(value, 'session')
        && Object.prototype.hasOwnProperty.call(value, 'data')) {
        return value.data;
    }
    return value;
}

/** Evaluate a script in the page and unwrap the bridge envelope. */
export async function evaluate(page, js) {
    return unwrap(await page.evaluate(js));
}

export function expandHome(value) {
    const raw = String(value ?? '').trim();
    if (raw === '~') return os.homedir();
    if (raw.startsWith('~/')) return path.join(os.homedir(), raw.slice(2));
    return raw;
}

export function resolveOutputDir(value, fallback) {
    const raw = expandHome(value) || expandHome(fallback);
    return path.resolve(raw);
}

export function displayPath(filePath) {
    const home = os.homedir();
    return filePath.startsWith(home) ? `~${filePath.slice(home.length)}` : filePath;
}

export function requirePositiveInt(value, flag) {
    const n = typeof value === 'number' ? value : Number.parseInt(String(value), 10);
    if (!Number.isInteger(n) || n < 1) {
        throw new ArgumentError(`--${flag} must be a positive integer`);
    }
    return n;
}

export function toBool(value) {
    if (typeof value === 'boolean') return value;
    const v = String(value ?? '').trim().toLowerCase();
    return v === '' ? false : ['1', 'true', 'yes', 'on'].includes(v);
}

/** Resolve and validate local input files (reference images etc.). */
export function resolveInputFiles(value) {
    const list = Array.isArray(value) ? value : String(value ?? '').split(',');
    const files = list.map((v) => String(v).trim()).filter(Boolean).map((v) => path.resolve(expandHome(v)));
    for (const file of files) {
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
            throw new ArgumentError(`Input file not found: ${file}`);
        }
    }
    return files;
}

const EXT_BY_MIME = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'video/quicktime': '.mov',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
};

export function extFromMime(mime, fallback = '.bin') {
    const clean = String(mime || '').split(';')[0].trim().toLowerCase();
    return EXT_BY_MIME[clean] || fallback;
}

export function mimeFromPath(file) {
    const ext = path.extname(file).toLowerCase();
    const found = Object.entries(EXT_BY_MIME).find(([, e]) => e === ext || (ext === '.jpeg' && e === '.jpg'));
    return found ? found[0] : 'application/octet-stream';
}

/** Build a Cookie header for a URL from the logged-in browser profile. */
async function cookieHeaderFor(page, url) {
    if (typeof page.getCookies !== 'function') return '';
    try {
        const cookies = unwrap(await page.getCookies({ url }));
        if (!Array.isArray(cookies)) return '';
        return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    } catch {
        return '';
    }
}

/**
 * Download a URL in Node using the browser's cookies, following redirects
 * manually so each hop gets the cookies of its own host.
 * Returns { bytes, mimeType, finalUrl }.
 */
export async function fetchWithBrowserCookies(page, url, { maxRedirects = 6 } = {}) {
    let current = url;
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
        const cookie = await cookieHeaderFor(page, current);
        const res = await fetch(current, {
            redirect: 'manual',
            headers: {
                ...(cookie ? { cookie } : {}),
                'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
                accept: '*/*',
            },
        });
        if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
            current = new URL(res.headers.get('location'), current).toString();
            continue;
        }
        if (!res.ok) {
            throw new CommandExecutionError(`Download failed with HTTP ${res.status}`, `URL: ${current.slice(0, 160)}`);
        }
        const mimeType = res.headers.get('content-type') || '';
        if (/text\/html/i.test(mimeType)) {
            throw new CommandExecutionError('Download returned an HTML page instead of media', 'The session may be signed out; open the site in Chrome and retry.');
        }
        const bytes = Buffer.from(await res.arrayBuffer());
        return { bytes, mimeType, finalUrl: current };
    }
    throw new CommandExecutionError('Download failed: too many redirects');
}

/** Fallback: fetch inside the page (same-origin or CORS-enabled URLs) and return bytes. */
export async function fetchInPage(page, url) {
    const result = await evaluate(page, `
      (async (u) => {
        const res = await fetch(u, { credentials: 'include' });
        if (!res.ok) return { error: 'HTTP ' + res.status };
        const blob = await res.blob();
        const dataUrl = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onloadend = () => resolve(String(r.result || ''));
          r.onerror = () => reject(new Error('read failed'));
          r.readAsDataURL(blob);
        });
        return { dataUrl, mimeType: blob.type };
      })(${JSON.stringify(url)})
    `);
    if (!result || result.error || typeof result.dataUrl !== 'string') {
        throw new CommandExecutionError(`In-page download failed: ${result?.error || 'unknown error'}`);
    }
    const base64 = result.dataUrl.replace(/^data:[^;,]*(;base64)?,/, '');
    return { bytes: Buffer.from(base64, 'base64'), mimeType: result.mimeType || '', finalUrl: url };
}

/** Download media to `dir`, trying Node+cookies first and the page context second. */
export async function downloadToFile(page, url, dir, baseName, fallbackExt) {
    let payload;
    let firstError;
    try {
        payload = await fetchWithBrowserCookies(page, url);
    } catch (error) {
        firstError = error;
    }
    if (!payload) {
        try {
            payload = await fetchInPage(page, url);
        } catch {
            throw firstError;
        }
    }
    if (!payload.bytes.length) {
        throw new CommandExecutionError('Downloaded file is empty', `URL: ${url.slice(0, 160)}`);
    }
    fs.mkdirSync(dir, { recursive: true });
    const filePath = path.join(dir, `${baseName}${extFromMime(payload.mimeType, fallbackExt)}`);
    fs.writeFileSync(filePath, payload.bytes);
    return { filePath, mimeType: payload.mimeType, size: payload.bytes.length };
}

/** Read local files as base64 payloads for injecting into page-side File objects. */
export function readFilesForPage(files) {
    return files.map((file) => ({
        name: path.basename(file),
        mimeType: mimeFromPath(file),
        base64: fs.readFileSync(file).toString('base64'),
    }));
}

/**
 * Lazily import the bundled official Gemini adapter helpers from the host
 * opencli package (linked into node_modules by the plugin runtime).
 */
let hostGeminiPromise;
export function hostGemini() {
    if (!hostGeminiPromise) {
        const url = new URL('../node_modules/@jackwener/opencli/clis/gemini/utils.js', import.meta.url);
        hostGeminiPromise = import(url.href).catch((error) => {
            hostGeminiPromise = undefined;
            throw new CommandExecutionError(
                'Could not load the official opencli Gemini helpers',
                `Reinstall the plugin so node_modules/@jackwener/opencli is linked. (${error?.message || error})`,
            );
        });
    }
    return hostGeminiPromise;
}

export function stamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/**
 * Trusted (isTrusted=true) click on a CSS selector. Some Google UIs ignore
 * synthetic JS clicks (send buttons, upload triggers). Order:
 * bring tab to front → opencli native click → raw CDP mouse events.
 * Returns true on success.
 */
export async function trustedClick(page, selector) {
    if (typeof page.cdp === 'function') {
        await page.cdp('Page.bringToFront').catch(() => {});
        await page.sleep(0.3);
    }
    try {
        await page.click(selector);
        return true;
    } catch (error) {
        const msg = String(error?.message || error);
        if (!/visible browser page|Native input/i.test(msg)) throw error;
    }
    if (typeof page.cdp !== 'function') return false;
    const rect = await evaluate(page, `
      ((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })(${JSON.stringify(selector)})
    `);
    if (!rect) return false;
    try {
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
            await page.cdp('Input.dispatchMouseEvent', {
                type, x: rect.x, y: rect.y, button: 'left',
                buttons: type === 'mousePressed' ? 1 : 0,
                clickCount: type === 'mouseMoved' ? 0 : 1,
            });
        }
        return true;
    } catch {
        return false;
    }
}
