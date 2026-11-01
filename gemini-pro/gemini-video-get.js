// opencli gemini video-get — download videos from an existing Gemini conversation
// (pairs with `opencli gemini video --async`).
import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError } from '@jackwener/opencli/errors';
import { requirePositiveInt, resolveOutputDir } from './lib/common.js';
import {
    DEFAULT_VIDEO_DIR,
    GEMINI_DOMAIN,
    getGeminiVideoSources,
    isConversationUrl,
    saveGeminiVideos,
    waitForGeminiVideos,
} from './lib/gemini.js';

cli({
    site: 'gemini',
    name: 'video-get',
    access: 'read',
    description: 'Wait for and download the videos of a Gemini conversation (use with `gemini video --async`)',
    example: 'opencli gemini video-get https://gemini.google.com/app/abc123',
    domain: GEMINI_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [
        { name: 'url', positional: true, required: true, help: 'Gemini conversation URL returned by `gemini video --async`' },
        { name: 'out', default: DEFAULT_VIDEO_DIR, help: 'Output directory' },
        { name: 'all', type: 'boolean', default: false, help: 'Download every video in the conversation instead of only the latest' },
        { name: 'timeout', type: 'int', default: 600, help: 'Max seconds to wait if the video is still rendering' },
    ],
    columns: ['status', 'file', 'url'],
    func: async (page, kwargs) => {
        const url = String(kwargs.url ?? '').trim();
        if (!isConversationUrl(url)) throw new ArgumentError('url must be a gemini.google.com/app/<id> conversation URL');
        const timeout = requirePositiveInt(kwargs.timeout ?? 600, 'timeout');
        const outDir = resolveOutputDir(kwargs.out, DEFAULT_VIDEO_DIR);

        await page.goto(url, { waitUntil: 'load', settleMs: 3000 });
        let videos = await getGeminiVideoSources(page);
        if (!videos.length) {
            videos = await waitForGeminiVideos(page, [], timeout);
        }
        if (!kwargs.all) videos = videos.slice(-1);
        const rows = await saveGeminiVideos(page, videos, outDir);
        return rows.map((r) => ({ ...r, url }));
    },
});
