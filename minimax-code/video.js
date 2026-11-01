// opencli minimax-code video — generate a video with MiniMax H3 / Hailuo in the MiniMax Code app.
import { cli, Strategy } from '@jackwener/opencli/registry';
import { ArgumentError, CommandExecutionError } from '@jackwener/opencli/errors';
import {
    DEFAULT_OUT, RATIOS, RESOLUTIONS, VIDEO_MODELS,
    attachReferences, clearReferences, enableVideoMode, evaluate, sendMessage, waitForVideo, workingDirectory, fillPrompt, newTask, parseDuration, readVideoSettings,
    requireCdp, resolveModel, resolveRefs, setModel, setVideoParams,
} from './lib/mm.js';

cli({
    site: 'minimax-code',
    name: 'video',
    access: 'write',
    description: 'Generate a video with MiniMax H3 / Hailuo via the MiniMax Code video-creator',
    example: 'opencli minimax-code video "neon city flythrough at night" --model h3 --ratio 16:9 --resolution 2K --duration 6',
    strategy: Strategy.UI,
    browser: true,
    navigateBefore: false,
    args: [
        { name: 'prompt', positional: true, required: true, help: 'Video prompt' },
        { name: 'model', default: 'h3', help: `Video model: ${Object.keys(VIDEO_MODELS).join(', ')} (or display name)` },
        { name: 'ratio', default: '16:9', choices: RATIOS, help: 'Aspect ratio' },
        { name: 'resolution', default: '768P', choices: RESOLUTIONS, help: 'Resolution (H3: 768P/2K, Hailuo-2.3: 768P/1080P)' },
        { name: 'duration', default: '6', help: 'Duration in seconds (H3: 5-15, Hailuo-2.3: 6 or 10)' },
        { name: 'ref', help: 'Reference image(s)/video(s), comma-separated local paths' },
        { name: 'out', default: DEFAULT_OUT, help: 'Output directory' },
        { name: 'workdir', help: 'MiniMax project folder where the app writes outputs (default: app working directory, ~/.minimax-agent/projects)' },
        { name: 'async', type: 'boolean', default: false, help: 'Return right after submitting (output lands in the MiniMax working directory under videos/)' },
        { name: 'dry-run', type: 'boolean', default: false, help: 'Apply all settings and fill the prompt, but do not send' },
        { name: 'timeout', type: 'int', default: 900, help: 'Max seconds to wait for the video' },
    ],
    func: async (page, kwargs) => {
        requireCdp();
        // Where the app writes outputs (the folder picked in the project selector).
        if (kwargs.workdir) process.env.MINIMAX_WORKDIR = String(kwargs.workdir);
        const prompt = String(kwargs.prompt ?? '').trim();
        if (!prompt) throw new ArgumentError('prompt is required');
        const model = resolveModel(kwargs.model);
        const duration = parseDuration(kwargs.duration);
        const refs = resolveRefs(kwargs.ref);

        await newTask(page);
        // The video-creator chip lives inside the editor, so type the prompt before enabling it.
        await fillPrompt(page, prompt);
        await enableVideoMode(page);
        // References only upload under the default H3 model; switching models keeps them.
        await clearReferences(page);
        if (refs.length) await attachReferences(page, refs);
        // Switching models resets the parameters, so pick the model first.
        await setModel(page, model);
        if (refs.length) {
            const kept = await evaluate(page, `document.querySelectorAll('[data-testid^="attachment-remove-"]').length`);
            if (kept < refs.length) throw new CommandExecutionError(`${model} kept only ${kept} of ${refs.length} reference(s)`);
        }
        await setVideoParams(page, { ratio: kwargs.ratio, resolution: kwargs.resolution, duration });
        const settings = await readVideoSettings(page);

        if (kwargs['dry-run'] ?? kwargs.dryRun) {
            return { status: 'dry-run', ...settings };
        }
        const since = Date.now();
        await sendMessage(page);
        if (kwargs.async) {
            return { status: 'submitted', ...settings, workdir: workingDirectory() };
        }
        return waitForVideo(page, since, { timeoutSeconds: Number(kwargs.timeout) || 900, outDir: kwargs.out });
    },
});
