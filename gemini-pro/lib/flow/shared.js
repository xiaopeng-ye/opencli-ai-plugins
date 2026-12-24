// Google Flow: constants, model names and small page helpers.
import { evaluate } from '../common.js';

export const FLOW_DOMAIN = 'flow.google.com';
export const FLOW_HOME = 'https://flow.google.com/';
export const DEFAULT_FLOW_DIR = '~/tmp/flow';

export const IMAGE_RATIOS = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', '3:2', '5:4', '4:5', '2:3', '8:1', '4:1', '1:4', '1:8'];
export const VIDEO_RATIOS = ['16:9', '9:16'];

// Model aliases → words matched against the picker labels (see `bestMatch`).
export const IMAGE_MODELS = {
    'nano-banana-3': 'nano banana 3',
    'nano-banana-2.1': 'nano banana 2.1',
    'nano-banana-2-lite': 'nano banana 2 lite',
};
export const VIDEO_MODELS = {
    'omni-flash': 'omni flash',
    'veo-3.1-lite': 'veo 3.1 lite',
};

export const HELPERS = `
  const isVisible = (el) => {
    if (!(el instanceof Element)) return false;
    if (el.closest('[aria-hidden="true"]')) return false;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9.:\\u4e00-\\u9fff]+/g, ' ').trim();
  // Text without Material icon ligatures ("crop_16_9", "radio_button_checked", ...).
  const label = (el) => {
    const copy = el.cloneNode(true);
    copy.querySelectorAll('mat-icon').forEach((icon) => icon.remove());
    return (copy.textContent || '').replace(/\\s+/g, ' ').trim();
  };
  // Element whose label has every word of \`wanted\`; the shortest label wins ("2" vs "2 Lite").
  const bestMatch = (els, wanted) => {
    const words = norm(wanted).split(' ').filter(Boolean);
    return els.filter((el) => { const have = norm(label(el)).split(' '); return words.every((w) => have.includes(w)); })
      .sort((a, b) => label(a).length - label(b).length)[0] || null;
  };
`;

/** Wait until a visible element matches `selector`. */
export async function waitVisible(page, selector, seconds = 10) {
    for (let i = 0; i < seconds * 2; i += 1) {
        const hit = await evaluate(page, `
          (() => { ${HELPERS} return Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(isVisible); })()
        `);
        if (hit) return true;
        await page.sleep(0.5);
    }
    return false;
}
