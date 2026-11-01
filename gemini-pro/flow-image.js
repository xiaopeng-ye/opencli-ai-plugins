// opencli flow image — generate images in Google Flow through its creation agent.
import { cli, Strategy } from '@jackwener/opencli/registry';
import { requirePositiveInt, resolveInputFiles, resolveOutputDir, toBool } from './lib/common.js';
import { FLOW_DOMAIN, generationArgs, runFlowGeneration } from './lib/flow.js';

cli({
    site: 'flow',
    name: 'image',
    access: 'write',
    description: 'Generate images (Nano Banana) in Google Flow and save the originals locally',
    example: 'opencli flow image "a watercolor fox reading a book" --ratio 3:4 --count 2 --model nano-banana-pro',
    domain: FLOW_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    // Flow only accepts trusted clicks on its send button.
    defaultWindowMode: 'foreground',
    args: generationArgs('image'),
    columns: ['status', 'kind', 'file', 'project'],
    func: (page, kwargs) => runFlowGeneration(page, kwargs, 'image', { requirePositiveInt, resolveInputFiles, resolveOutputDir, toBool }),
});
