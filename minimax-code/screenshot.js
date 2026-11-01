// opencli minimax-code screenshot — save a PNG of the MiniMax Code window.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { cli, Strategy } from '@jackwener/opencli/registry';

cli({
    site: 'minimax-code',
    name: 'screenshot',
    access: 'read',
    description: 'Save a screenshot of the MiniMax Code window',
    strategy: Strategy.UI,
    browser: true,
    navigateBefore: false,
    args: [{ name: 'path', positional: true, default: './minimax-code.png', help: 'Output PNG path' }],
    func: async (page, kwargs) => {
        const b64 = await page.screenshot({});
        const file = path.resolve(String(kwargs.path));
        fs.writeFileSync(file, Buffer.from(String(b64).replace(/^data:image\/\w+;base64,/, ''), 'base64'));
        return { file };
    },
});
