// opencli minimax-code state — inspect the MiniMax Code (Electron) window over CDP.
// Requires: app launched with --remote-debugging-port=9222 and
//   OPENCLI_CDP_ENDPOINT=http://127.0.0.1:9222 OPENCLI_CDP_TARGET=archon
import { cli, Strategy } from '@jackwener/opencli/registry';
import { CommandExecutionError } from '@jackwener/opencli/errors';

function unwrap(v) {
    return v && typeof v === 'object' && 'session' in v && 'data' in v ? v.data : v;
}

cli({
    site: 'minimax-code',
    name: 'state',
    access: 'read',
    description: 'Show the MiniMax Code window: URL, title, visible text and interactive controls',
    strategy: Strategy.UI,
    browser: true,
    navigateBefore: false,
    args: [],
    func: async (page) => {
        if (!process.env.OPENCLI_CDP_ENDPOINT) {
            throw new CommandExecutionError('OPENCLI_CDP_ENDPOINT is not set', 'Launch MiniMax Code with --remote-debugging-port=9222 and export OPENCLI_CDP_ENDPOINT=http://127.0.0.1:9222');
        }
        const info = unwrap(await page.evaluate(`
          (() => {
            const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
            const label = (el) => (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
            return {
              url: location.href,
              title: document.title,
              text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 800),
              inputs: Array.from(document.querySelectorAll('textarea, input, [contenteditable="true"]')).filter(vis)
                .map((el) => el.tagName.toLowerCase() + ': ' + label(el)),
              buttons: Array.from(document.querySelectorAll('button, [role="button"]')).filter(vis)
                .map(label).filter(Boolean).slice(0, 40),
            };
          })()
        `));
        return info;
    },
});
