// Gemini web (gemini.google.com) helpers for video generation (Veo).
// Builds on the official opencli Gemini adapter helpers for composer and chat handling.
import { CommandExecutionError, TimeoutError } from '@jackwener/opencli/errors';
import { displayPath, downloadToFile, evaluate, hostGemini, stamp, trustedClick } from './common.js';
import { uploadThroughCapturedInput } from './upload.js';

export const GEMINI_DOMAIN = 'gemini.google.com';
export const GEMINI_APP_URL = 'https://gemini.google.com/app';
export const DEFAULT_VIDEO_DIR = '~/tmp/gemini-videos';

/** Download generated videos into outDir. */
export async function saveGeminiVideos(page, videos, outDir) {
    const prefix = `gemini_video_${stamp()}`;
    const rows = [];
    for (let i = 0; i < videos.length; i += 1) {
        const name = videos.length > 1 ? `${prefix}_${i + 1}` : prefix;
        const saved = await downloadToFile(page, videos[i].src, outDir, name, '.mp4');
        rows.push({ status: 'saved', file: displayPath(saved.filePath), size: saved.size, mime: saved.mimeType });
    }
    return rows;
}

// Labels seen in the tools menu ("Upload and tools" → "Create video").
const VIDEO_TOOL_LABELS = ['制作视频', '製作影片', 'create video', 'create videos', 'video'];

const IS_VISIBLE = `
  const isVisible = (el) => {
    if (!(el instanceof Element)) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
`;

/** True when the composer is in video mode (video chip present). */
export async function isVideoModeActive(page) {
    return !!(await evaluate(page, `
      (() => {
        ${IS_VISIBLE}
        const chip = Array.from(document.querySelectorAll('button')).filter(isVisible).find((b) => {
          const aria = (b.getAttribute('aria-label') || '').toLowerCase();
          return /取消选择.*视频|取消選擇.*影片|deselect.*video/.test(aria);
        });
        if (chip) return true;
        const editor = document.querySelector('rich-textarea [data-placeholder], .ql-editor[data-placeholder]');
        const ph = (editor && editor.getAttribute('data-placeholder') || '').toLowerCase();
        return /描述视频|描述影片|describe (your )?video/.test(ph);
      })()
    `));
}

/** Open the tools menu and enable the "Create video" tool. */
export async function enableVideoTool(page) {
    if (await isVideoModeActive(page)) return true;
    const g = await hostGemini();
    await g.openGeminiToolsMenu(page);
    await page.sleep(0.6);
    const clicked = await evaluate(page, `
      ((labels) => {
        ${IS_VISIBLE}
        const nodes = Array.from(document.querySelectorAll(
          '.cdk-overlay-container button, .cdk-overlay-container [role^="menuitem"], [role="menu"] button'
        )).filter(isVisible);
        // Prefer exact text matches, then substring matches in label order.
        for (const exact of [true, false]) {
          for (const label of labels) {
            const hit = nodes.find((n) => {
              const text = (n.textContent || '').trim().toLowerCase();
              const aria = (n.getAttribute('aria-label') || '').trim().toLowerCase();
              return exact ? (text === label || aria === label) : (text.includes(label) || aria.includes(label));
            });
            if (hit) { hit.click(); return label; }
          }
        }
        return '';
      })(${JSON.stringify(VIDEO_TOOL_LABELS)})
    `);
    if (!clicked) return false;
    for (let i = 0; i < 10; i += 1) {
        await page.sleep(0.5);
        if (await isVideoModeActive(page)) return true;
    }
    return false;
}

/** Choose the aspect ratio in video mode. Supported by the web UI: 16:9, 9:16. */
export async function setVideoAspectRatio(page, ratio) {
    const opened = await evaluate(page, `
      (() => {
        ${IS_VISIBLE}
        const btn = Array.from(document.querySelectorAll('button')).filter(isVisible).find((b) =>
          /宽高比|長寬比|aspect ratio/i.test(b.getAttribute('aria-label') || ''));
        if (!btn) return '';
        const current = btn.getAttribute('aria-label') || '';
        if (current.includes(${JSON.stringify(ratio)})) return 'already';
        btn.click();
        return 'opened';
      })()
    `);
    if (opened === 'already') return true;
    if (opened !== 'opened') return false;
    await page.sleep(0.6);
    const picked = await evaluate(page, `
      ((ratio) => {
        ${IS_VISIBLE}
        const item = Array.from(document.querySelectorAll('[role="menuitemradio"], [role="menuitem"], [role="option"]'))
          .filter(isVisible)
          .find((n) => (n.textContent || '').includes(ratio));
        if (!item) return false;
        item.click();
        return true;
      })(${JSON.stringify(ratio)})
    `);
    await page.sleep(0.4);
    return !!picked;
}

/** Attach a reference image (image-to-video) via the composer upload control. */
export async function attachReferenceImages(page, files) {
    if (!files.length) return 0;
    const count = await uploadThroughCapturedInput(page, files, async () => {
        // The upload trigger ignores synthetic clicks: mark it and click with trusted input.
        const ok = await evaluate(page, `
          (() => {
            ${IS_VISIBLE}
            document.querySelectorAll('[data-gp-upload]').forEach((n) => n.removeAttribute('data-gp-upload'));
            const btn = Array.from(document.querySelectorAll('button')).filter(isVisible).find((b) =>
              /^(文件上传|檔案上傳|file upload|upload file|upload image|上传图片)$/i.test((b.getAttribute('aria-label') || '').trim()));
            if (!btn) return false;
            btn.setAttribute('data-gp-upload', '1');
            return true;
          })()
        `);
        if (ok && (await trustedClick(page, '[data-gp-upload="1"]'))) return;
        if (ok) return;
        // Fallback: tools menu → "Upload files".
        const g = await hostGemini();
        await g.openGeminiToolsMenu(page);
        await page.sleep(0.5);
        await evaluate(page, `
          (() => {
            ${IS_VISIBLE}
            const item = Array.from(document.querySelectorAll('.cdk-overlay-container button, .cdk-overlay-container [role^="menuitem"]'))
              .filter(isVisible)
              .find((n) => /上传文件|上傳檔案|upload file/i.test((n.textContent || '') + ' ' + (n.getAttribute('aria-label') || '')));
            if (item) item.click();
            return !!item;
          })()
        `);
    });
    // Wait until the preview thumbnail shows up in the composer and upload spinners are gone.
    for (let i = 0; i < 60; i += 1) {
        await page.sleep(0.5);
        const state = await evaluate(page, `
          (() => {
            const editor = document.querySelector('rich-textarea');
            let box = editor;
            for (let d = 0; box && d < 6 && !box.querySelector('img'); d += 1) box = box.parentElement;
            const imgs = box ? Array.from(box.querySelectorAll('img')).filter((i) => i.naturalWidth > 16) : [];
            const busy = !!(box && box.querySelector('mat-progress-spinner, mat-spinner, [role="progressbar"]'));
            return { previews: imgs.length, busy };
          })()
        `);
        if (state && state.previews >= count && !state.busy) return count;
    }
    throw new CommandExecutionError('Reference image preview did not appear in the Gemini composer');
}

/** Collect generated video URLs currently rendered in the conversation. */
export async function getGeminiVideoSources(page) {
    const list = await evaluate(page, `
      (() => {
        const out = [];
        const seen = new Set();
        for (const v of document.querySelectorAll('main video, chat-window video, model-response video')) {
          const src = v.currentSrc || v.src || (v.querySelector('source') && v.querySelector('source').src) || '';
          if (!src || seen.has(src)) continue;
          seen.add(src);
          out.push({ src, poster: v.poster || '', duration: Number.isFinite(v.duration) ? v.duration : null });
        }
        return out;
      })()
    `);
    return Array.isArray(list) ? list : [];
}

/** Text of the latest assistant response (for errors such as quota messages). */
export async function getLatestResponseText(page) {
    try {
        const g = await hostGemini();
        return String(await g.getLatestGeminiAssistantResponse(page) || '');
    } catch {
        return '';
    }
}

/** Poll until new videos appear and Gemini is no longer generating. */
export async function waitForGeminiVideos(page, beforeSrcs, timeoutSeconds) {
    const g = await hostGemini();
    const before = new Set(beforeSrcs);
    const deadline = Date.now() + timeoutSeconds * 1000;
    let last = '';
    let stable = 0;
    while (Date.now() < deadline) {
        await page.sleep(5);
        let generating = false;
        try { generating = await g.isGeminiGenerating(page); } catch { generating = false; }
        const videos = (await getGeminiVideoSources(page)).filter((v) => !before.has(v.src));
        if (videos.length && !generating) {
            const key = videos.map((v) => v.src).join('\n');
            stable = key === last ? stable + 1 : 1;
            last = key;
            if (stable >= 2) return videos;
            continue;
        }
        if (!generating && !videos.length) {
            // Gemini answered with text only (refusal, quota, clarification) — detect and stop early.
            const text = await getLatestResponseText(page);
            if (text && /无法|不能|限额|上限|稍后再试|can't|cannot|unable|limit|try again later|quota/i.test(text)
                && !/正在生成|generating|视频即将|video is (being )?generat/i.test(text)) {
                throw new CommandExecutionError('Gemini did not generate a video', text.slice(0, 400));
            }
        }
    }
    throw new TimeoutError('gemini video', timeoutSeconds, 'The video is still rendering. Re-run later with `opencli gemini video-get <url>` to download it.');
}

export async function currentUrl(page) {
    const url = await evaluate(page, 'location.href').catch(() => '');
    return typeof url === 'string' && url ? url : GEMINI_APP_URL;
}

export function isConversationUrl(url) {
    try {
        const u = new URL(url);
        return u.hostname === GEMINI_DOMAIN && /^\/(?:u\/\d+\/)?app\/[^/]+/.test(u.pathname);
    } catch {
        return false;
    }
}

/** Wait until the page navigates from /app to a concrete conversation URL. */
export async function waitForConversationUrl(page, timeoutSeconds = 30) {
    for (let i = 0; i < timeoutSeconds; i += 1) {
        const url = await currentUrl(page);
        if (isConversationUrl(url)) return url;
        await page.sleep(1);
    }
    return '';
}
