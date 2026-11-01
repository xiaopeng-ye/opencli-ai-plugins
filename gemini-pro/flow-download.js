// opencli flow download — download media from a Flow project by id (or all).
import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError, EmptyResultError } from '@jackwener/opencli/errors';
import { resolveOutputDir } from './lib/common.js';
import { DEFAULT_FLOW_DIR, FLOW_DOMAIN, getMediaItems, openProject, saveFlowMedia } from './lib/flow.js';

cli({
    site: 'flow',
    name: 'download',
    access: 'read',
    description: 'Download original images / videos from a Google Flow project',
    example: 'opencli flow download <media-id> --project <project-id>',
    domain: FLOW_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [
        { name: 'ids', positional: true, help: 'Media id(s) or id prefixes, comma-separated; omit to download everything' },
        { name: 'project', required: true, help: 'Project id or URL' },
        { name: 'kind', choices: ['image', 'video'], help: 'Filter by media kind' },
        { name: 'out', default: DEFAULT_FLOW_DIR, help: 'Output directory' },
    ],
    columns: ['status', 'kind', 'id', 'file'],
    func: async (page, kwargs) => {
        if (!kwargs.project || kwargs.project === 'new') throw new ArgumentError('--project must be an existing project id or URL');
        const projectId = await openProject(page, kwargs.project);
        await page.sleep(2);
        let items = await getMediaItems(page);
        if (kwargs.kind) items = items.filter((m) => m.kind === kwargs.kind);
        const wanted = String(kwargs.ids ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        if (wanted.length) items = items.filter((m) => wanted.some((w) => m.id.startsWith(w)));
        if (!items.length) throw new EmptyResultError('flow download', 'No matching media in this project.');
        const rows = await saveFlowMedia(page, items, resolveOutputDir(kwargs.out, DEFAULT_FLOW_DIR));
        return rows.map((r) => ({ ...r, project: projectId }));
    },
});
