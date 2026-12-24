// Google Flow: prompt composer, reference images and sending.
import { CommandExecutionError } from '@jackwener/opencli/errors';
import { evaluate, trustedClick } from '../common.js';
import { uploadThroughCapturedInput } from '../upload.js';
import { acceptUploadTerms } from './projects.js';
import { HELPERS, waitVisible } from './shared.js';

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
        let picked = false;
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
            if (!fresh || picked) continue;
            // "active" is only the keyboard highlight; a click attaches the asset and closes the picker.
            picked = true;
            await evaluate(page, `
              ((index) => {
                const options = Array.from(document.querySelectorAll('.cdk-overlay-container button[role="option"], .cdk-overlay-container .asset-item'));
                if (options[index]) options[index].click();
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

const SEND_BUTTON = 'button[type="submit"]:not([disabled])';

/** Fill the agent composer and wait until the send button is enabled. */
export async function fillPrompt(page, prompt) {
    const filled = await page.fillText('.ProseMirror', prompt);
    if (filled && filled.verified === false) {
        // Attached reference chips live inside the editor, so compare by containment.
        const squash = (s) => String(s || '').replace(/\s+/g, '');
        if (!squash(filled.actual).includes(squash(prompt).slice(0, 40))) {
            throw new CommandExecutionError('Could not type the prompt into the Flow composer', `Editor contains: ${String(filled.actual).slice(0, 200)}`);
        }
    }
    if (!(await waitVisible(page, SEND_BUTTON))) {
        throw new CommandExecutionError(`The Flow send button is missing or stayed disabled after typing the prompt (${SEND_BUTTON})`);
    }
}

/** Fill the agent composer and submit with a trusted click. */
export async function submitPrompt(page, prompt) {
    await fillPrompt(page, prompt);
    // The send button ignores synthetic clicks, and in a hidden tab page.click() falls back to one.
    let hidden = await evaluate(page, 'document.hidden');
    for (let i = 0; i < 20 && hidden; i += 1) {
        await page.sleep(1);
        hidden = await evaluate(page, 'document.hidden');
    }
    if (hidden || !(await trustedClick(page, SEND_BUTTON))) {
        throw new CommandExecutionError(
            'Flow requires a visible browser window to submit prompts',
            'Keep the Chrome automation window uncovered (not minimized) while submitting, then retry.',
        );
    }
}

/** Whether the typed prompt is gone from the composer, i.e. Flow accepted it. */
export async function isPromptSent(page, prompt) {
    const text = await evaluate(page, `Array.from(document.querySelectorAll('.ProseMirror')).map((e) => e.textContent || '').join(' ')`);
    const squash = (s) => String(s || '').replace(/\s+/g, '');
    return typeof text === 'string' && !squash(text).includes(squash(prompt).slice(0, 40));
}
