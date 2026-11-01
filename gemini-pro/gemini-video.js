// opencli gemini video — generate a video with Veo through the Gemini web app.
import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError, CommandExecutionError } from '@jackwener/opencli/errors';
import { hostGemini, requirePositiveInt, resolveInputFiles, resolveOutputDir, toBool } from './lib/common.js';
import {
    DEFAULT_VIDEO_DIR,
    GEMINI_DOMAIN,
    attachReferenceImages,
    currentUrl,
    enableVideoTool,
    getGeminiVideoSources,
    saveGeminiVideos,
    setVideoAspectRatio,
    waitForConversationUrl,
    waitForGeminiVideos,
} from './lib/gemini.js';

cli({
    site: 'gemini',
    name: 'video',
    access: 'write',
    description: 'Generate a video with Veo in the Gemini web app (Google AI Pro/Ultra) and save it locally',
    example: 'opencli gemini video "A paper boat drifting down a rainy street, cinematic" --ratio 9:16',
    domain: GEMINI_DOMAIN,
    strategy: Strategy.COOKIE,
    browser: true,
    siteSession: 'persistent',
    navigateBefore: false,
    args: [
        { name: 'prompt', positional: true, required: true, help: 'Video prompt' },
        { name: 'ratio', default: '16:9', choices: ['16:9', '9:16'], help: 'Aspect ratio' },
        { name: 'image', help: 'Reference image(s) for image-to-video, comma-separated local paths' },
        { name: 'out', default: DEFAULT_VIDEO_DIR, help: 'Output directory' },
        { name: 'async', type: 'boolean', default: false, help: 'Return the conversation URL right after submitting; fetch later with `gemini video-get`' },
        { name: 'timeout', type: 'int', default: 600, help: 'Max seconds to wait for the video' },
    ],
    columns: ['status', 'file', 'url'],
    func: async (page, kwargs) => {
        const prompt = String(kwargs.prompt ?? '').trim();
        if (!prompt) throw new ArgumentError('prompt is required');
        const timeout = requirePositiveInt(kwargs.timeout ?? 600, 'timeout');
        const ratio = String(kwargs.ratio || '16:9');
        const images = kwargs.image ? resolveInputFiles(kwargs.image) : [];
        const outDir = resolveOutputDir(kwargs.out, DEFAULT_VIDEO_DIR);

        const g = await hostGemini();
        await g.startNewGeminiChat(page);

        if (!(await enableVideoTool(page))) {
            throw new CommandExecutionError(
                'Could not enable the Gemini "Create video" tool',
                'Check that your account has video generation access (Google AI Pro/Ultra) and that the tools menu shows a video option.',
            );
        }
        if (!(await setVideoAspectRatio(page, ratio))) {
            throw new CommandExecutionError(`Could not set aspect ratio ${ratio}`);
        }
        if (images.length) {
            await attachReferenceImages(page, images);
        }

        const before = (await getGeminiVideoSources(page)).map((v) => v.src);
        await g.sendGeminiMessage(page, prompt);
        const url = await waitForConversationUrl(page, 30);
        if (!url) {
            throw new CommandExecutionError('The prompt was not submitted', `Open ${await currentUrl(page)} to check the composer state.`);
        }

        if (toBool(kwargs.async)) {
            return [{ status: 'submitted', file: '-', url }];
        }

        const videos = await waitForGeminiVideos(page, before, timeout);
        const rows = await saveGeminiVideos(page, videos, outDir);
        return rows.map((r) => ({ ...r, url }));
    },
});
