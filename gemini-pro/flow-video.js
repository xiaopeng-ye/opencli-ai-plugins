// opencli flow video — generate videos in Google Flow through its creation agent.
import { cli, Strategy } from '@jackwener/opencli/registry';
import { requirePositiveInt, resolveInputFiles, resolveOutputDir, toBool } from './lib/common.js';
import { FLOW_DOMAIN, generationArgs, runFlowGeneration } from './lib/flow.js';

cli({
    site: 'flow',
    name: 'video',
    access: 'write',
    description: 'Generate videos (Veo 3.1 / Omni) in Google Flow and save them locally',
    example: 'opencli flow video "drone shot over a misty fjord at sunrise" --model veo-3.1-fast',
    domain: FLOW_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    // Flow only accepts trusted clicks on its send button.
    defaultWindowMode: 'foreground',
    args: generationArgs('video'),
    columns: ['status', 'kind', 'file', 'project'],
    func: (page, kwargs) => runFlowGeneration(page, kwargs, 'video', { requirePositiveInt, resolveInputFiles, resolveOutputDir, toBool }),
});
