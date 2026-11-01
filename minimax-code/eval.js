// opencli minimax-code eval — run JS in the MiniMax Code window (dev/recon helper).
import { cli, Strategy } from '@jackwener/opencli/registry';

cli({
    site: 'minimax-code',
    name: 'eval',
    access: 'write',
    description: 'Evaluate JavaScript in the MiniMax Code window (development helper)',
    strategy: Strategy.UI,
    browser: true,
    navigateBefore: false,
    args: [{ name: 'js', positional: true, required: true, help: 'JavaScript expression' }],
    func: async (page, kwargs) => {
        const v = await page.evaluate(String(kwargs.js));
        return v && typeof v === 'object' && 'session' in v && 'data' in v ? v.data : v;
    },
});
