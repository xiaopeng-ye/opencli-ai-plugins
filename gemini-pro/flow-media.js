// opencli flow media — list generated media in a Flow project.
import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError } from '@jackwener/opencli/errors';
import { FLOW_DOMAIN, getMediaItems, openProject, originalUrl } from './lib/flow.js';

cli({
    site: 'flow',
    name: 'media',
    access: 'read',
    description: 'List images and videos in a Google Flow project',
    example: 'opencli flow media --project <project-id>',
    domain: FLOW_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [
        { name: 'project', required: true, help: 'Project id or URL' },
        { name: 'kind', choices: ['image', 'video'], help: 'Filter by media kind' },
    ],
    columns: ['id', 'kind', 'title'],
    func: async (page, kwargs) => {
        if (!kwargs.project || kwargs.project === 'new') throw new ArgumentError('--project must be an existing project id or URL');
        const projectId = await openProject(page, kwargs.project);
        await page.sleep(2);
        let items = await getMediaItems(page);
        if (kwargs.kind) items = items.filter((m) => m.kind === kwargs.kind);
        return items.map((m) => ({ id: m.id, kind: m.kind, title: m.title, project: projectId, download: originalUrl(m) }));
    },
});
