// Page-side file upload that works without a native file chooser.
//
// Many Google apps create a detached <input type=file> on demand and call
// .click() on it. We temporarily patch HTMLInputElement.prototype.click to
// capture that input instead of opening the OS dialog, then assign files via
// DataTransfer and dispatch `change` so the app's own listener handles them.
import { CommandExecutionError } from '@jackwener/opencli/errors';
import { evaluate, readFilesForPage } from './common.js';

const CAPTURE_INSTALL = `
  (() => {
    if (window.__gpCapture) window.__gpCapture.restore();
    const original = HTMLInputElement.prototype.click;
    const state = { input: null, restore: null };
    HTMLInputElement.prototype.click = function patchedClick() {
      if (this.type === 'file') { state.input = this; return; }
      return original.apply(this, arguments);
    };
    // Some apps use showPicker() instead of click().
    const originalPicker = HTMLInputElement.prototype.showPicker;
    if (originalPicker) {
      HTMLInputElement.prototype.showPicker = function patchedPicker() {
        if (this.type === 'file') { state.input = this; return; }
        return originalPicker.apply(this, arguments);
      };
    }
    state.restore = () => {
      HTMLInputElement.prototype.click = original;
      if (originalPicker) HTMLInputElement.prototype.showPicker = originalPicker;
      delete window.__gpCapture;
    };
    window.__gpCapture = state;
    return true;
  })()
`;

/**
 * Upload local files through an app-created file input.
 * @param page opencli page
 * @param files absolute local paths
 * @param trigger async () => void — performs the UI clicks that make the app open its file input
 */
export async function uploadThroughCapturedInput(page, files, trigger) {
    if (!files.length) return 0;
    await evaluate(page, CAPTURE_INSTALL);
    try {
        await trigger();
        let captured = false;
        for (let i = 0; i < 20 && !captured; i += 1) {
            captured = !!(await evaluate(page, `(() => !!(window.__gpCapture && window.__gpCapture.input) || !!document.querySelector('input[type=file]'))()`));
            if (!captured) await page.sleep(0.25);
        }
        if (!captured) {
            throw new CommandExecutionError('The upload control did not open a file input', 'The site UI may have changed; retry without reference files or update the plugin selectors.');
        }
        const payload = JSON.stringify(readFilesForPage(files));
        const result = await evaluate(page, `
          ((items) => {
            const input = (window.__gpCapture && window.__gpCapture.input)
              || Array.from(document.querySelectorAll('input[type=file]')).pop();
            if (!input) return { ok: false, reason: 'no input' };
            const dt = new DataTransfer();
            for (const item of items) {
              const bin = atob(item.base64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
              dt.items.add(new File([bytes], item.name, { type: item.mimeType }));
            }
            input.files = dt.files;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            return { ok: true, count: dt.files.length };
          })(${payload})
        `);
        if (!result?.ok) {
            throw new CommandExecutionError(`File upload failed: ${result?.reason || 'unknown'}`);
        }
        return result.count;
    } finally {
        await evaluate(page, `(() => { window.__gpCapture && window.__gpCapture.restore(); return true; })()`).catch(() => {});
    }
}
