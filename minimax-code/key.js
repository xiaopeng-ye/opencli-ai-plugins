// opencli minimax-code key — press a key with trusted CDP input (e.g. Escape, Enter).
import { cli, Strategy } from '@jackwener/opencli/registry';

cli({
    site: 'minimax-code',
    name: 'key',
    access: 'write',
    description: 'Press a key in the MiniMax Code window (trusted input)',
    strategy: Strategy.UI,
    browser: true,
    navigateBefore: false,
    args: [{ name: 'key', positional: true, required: true, help: 'Key name, e.g. Escape' }],
    func: async (page, kwargs) => {
        if (page.nativeKeyPress) await page.nativeKeyPress(String(kwargs.key));
        else await page.pressKey(String(kwargs.key));
        return { pressed: kwargs.key };
    },
});
