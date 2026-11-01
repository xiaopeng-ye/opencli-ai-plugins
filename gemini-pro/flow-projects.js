// opencli flow projects — list Google Flow projects.
import { cli, Strategy } from '@jackwener/opencli/registry';
import { FLOW_DOMAIN, listProjects } from './lib/flow.js';

cli({
    site: 'flow',
    name: 'projects',
    access: 'read',
    description: 'List your Google Flow projects',
    example: 'opencli flow projects',
    domain: FLOW_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [],
    columns: ['id', 'title', 'url'],
    func: async (page) => listProjects(page),
});
