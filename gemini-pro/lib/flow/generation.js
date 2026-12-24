// Google Flow: `flow image` / `flow video` runs and waiting for their results.
import { ArgumentError, CommandExecutionError, TimeoutError } from '@jackwener/opencli/errors';
import { evaluate } from '../common.js';
import { attachFlowReferences, isPromptSent, submitPrompt } from './composer.js';
import { finishedMedia, getTiles, listMedia, renderIfHidden, saveFlowMedia } from './media.js';
import { openProject, projectUrl } from './projects.js';
import { applyAgentSettings } from './settings.js';
import { DEFAULT_FLOW_DIR, HELPERS, IMAGE_MODELS, IMAGE_RATIOS, VIDEO_MODELS, VIDEO_RATIOS } from './shared.js';

/** Whether the agent is still working (Flow puts a stop button next to the send button). */
export async function isAgentBusy(page) {
    return !!(await evaluate(page, `
      Array.from(document.querySelectorAll('flow-stop-icon-button, flow-generate-icon-button mat-spinner, flow-base-prompt-box button[aria-label^="停止"], flow-base-prompt-box button[aria-label^="stop" i]'))
        .some((el) => el.getClientRects().length > 0)
    `));
}

/** Latest agent text bubble (used to surface questions / refusals). */
export async function getLastAgentText(page) {
    const text = await evaluate(page, `
      (() => {
        const bubbles = Array.from(document.querySelectorAll('flow-agent-message, [class*="agent-message"], [class*="model-message"], [class*="response"]'))
          .map((n) => (n.innerText || '').trim()).filter(Boolean);
        return bubbles.length ? bubbles[bubbles.length - 1].slice(0, 800) : '';
      })()
    `);
    return typeof text === 'string' ? text : '';
}

/** Click a confirmation button if the agent asks before generating. */
export async function clickAgentConfirm(page) {
    return !!(await evaluate(page, `
      (() => {
        ${HELPERS}
        const btn = Array.from(document.querySelectorAll('button')).filter(isVisible)
          .find((b) => /^(生成|确认|继续|开始生成|generate|confirm|continue|yes)$/i.test((b.textContent || '').trim()) && b.type !== 'submit');
        if (!btn) return false;
        btn.click();
        return true;
      })()
    `));
}

/** Wait for `expected` new media of `kind` to appear and finish rendering. */
export async function waitForNewMedia(page, beforeIds, { kind, expected, beforePending, timeoutSeconds }) {
    const before = new Set(beforeIds);
    const deadline = Date.now() + timeoutSeconds * 1000;
    let idleRounds = 0;
    let stable = 0;
    let lastKey = '';
    while (Date.now() < deadline) {
        await page.sleep(5);
        await renderIfHidden(page);
        const busy = await isAgentBusy(page);
        const tiles = await getTiles(page);
        const ready = finishedMedia(tiles).filter((m) => !before.has(m.id) && m.kind === kind);
        // Tiles appear immediately as placeholders, before their media is ready.
        const pending = Math.max(0, tiles.filter((t) => t.pending).length - beforePending);
        const key = ready.map((m) => m.id).join('|');
        if (ready.length >= expected && !pending) {
            stable = key === lastKey ? stable + 1 : 1;
            lastKey = key;
            if (stable >= 2) return ready;
            continue;
        }
        if (busy || pending > 0) { idleRounds = 0; continue; }
        if (ready.length) {
            // Agent idle, nothing pending: accept fewer outputs than requested.
            stable = key === lastKey ? stable + 1 : 1;
            lastKey = key;
            if (stable >= 3) return ready;
            continue;
        }
        idleRounds += 1;
        const text = await getLastAgentText(page);
        // Queued renders: the agent replies, the tile shows up later.
        if (/排队|正在处理|正在生成|稍后|queued|in progress|generating|will be ready/i.test(text)) { idleRounds = 0; continue; }
        if (idleRounds === 2 && (await clickAgentConfirm(page))) continue;
        if (idleRounds >= 6) {
            throw new CommandExecutionError('Flow agent finished without producing media', text || 'Open the project in Chrome to see the agent reply.');
        }
    }
    throw new TimeoutError(`flow ${kind}`, timeoutSeconds, 'Generation is still running. Use `opencli flow media --project <id>` and `opencli flow download` later.');
}

/** Resolve a model alias or free-form display name. */
export function resolveModel(kind, value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const table = kind === 'video' ? VIDEO_MODELS : IMAGE_MODELS;
    return table[raw.toLowerCase()] || raw;
}

/** Common arg definitions for `flow image` / `flow video`. */
export function generationArgs(kind) {
    const ratios = kind === 'video' ? VIDEO_RATIOS : IMAGE_RATIOS;
    const models = Object.keys(kind === 'video' ? VIDEO_MODELS : IMAGE_MODELS);
    return [
        { name: 'prompt', positional: true, required: true, help: `${kind === 'video' ? 'Video' : 'Image'} prompt (sent to the Flow creation agent)` },
        { name: 'project', default: 'new', help: 'Project id/URL to work in, or "new" to create a project' },
        { name: 'ratio', default: kind === 'video' ? '16:9' : '1:1', choices: ratios, help: 'Aspect ratio' },
        { name: 'count', type: 'int', default: 1, choices: ['1', '2', '3', '4'], help: 'Number of outputs (1-4)' },
        { name: 'model', help: `Model alias (${models.join(', ')}) or display name; default keeps the project setting` },
        { name: 'ref', help: 'Reference image(s), comma-separated local paths (subject / scene / style / first frame)' },
        { name: 'out', default: DEFAULT_FLOW_DIR, help: 'Output directory' },
        { name: 'no-download', type: 'boolean', default: false, help: 'Only generate; do not download files' },
        { name: 'async', type: 'boolean', default: false, help: 'Return right after submitting; fetch later with `flow media` / `flow download`' },
        { name: 'timeout', type: 'int', default: kind === 'video' ? 900 : 300, help: 'Max seconds to wait' },
    ];
}

/** Shared implementation for `flow image` / `flow video`. */
export async function runFlowGeneration(page, kwargs, kind, helpers) {
    const { requirePositiveInt, resolveInputFiles, resolveOutputDir, toBool } = helpers;
    const prompt = String(kwargs.prompt ?? '').trim();
    if (!prompt) throw new ArgumentError('prompt is required');
    const count = requirePositiveInt(kwargs.count ?? 1, 'count');
    if (count > 4) throw new ArgumentError('--count must be between 1 and 4');
    const timeout = requirePositiveInt(kwargs.timeout ?? 300, 'timeout');
    const ratio = String(kwargs.ratio || (kind === 'video' ? '16:9' : '1:1'));
    const model = resolveModel(kind, kwargs.model);
    const refs = kwargs.ref ? resolveInputFiles(kwargs.ref) : [];
    const outDir = resolveOutputDir(kwargs.out, DEFAULT_FLOW_DIR);

    const projectId = await openProject(page, kwargs.project);
    await applyAgentSettings(page, { kind, ratio, count, model, autoConfirm: true });
    if (refs.length) await attachFlowReferences(page, refs);

    // Explicit instruction keeps the agent from asking follow-up questions.
    const kindWord = kind === 'video' ? 'video' : 'image';
    const instruction = `${prompt}\n\n[Generate ${count} ${kindWord}${count > 1 ? 's' : ''} now, aspect ratio ${ratio}${refs.length ? ', using the attached reference image(s)' : ''}. Do not ask follow-up questions.]`;

    const beforeIds = (await listMedia(page)).map((m) => m.id);
    const countPending = async () => (await getTiles(page)).filter((t) => t.pending).length;
    const beforePending = await countPending();
    await submitPrompt(page, instruction);

    // Confirm the agent picked up the prompt.
    let started = false;
    for (let i = 0; i < 20 && !started; i += 1) {
        await page.sleep(1);
        started = (await isAgentBusy(page)) || (await countPending()) > beforePending || (await isPromptSent(page, prompt));
    }
    if (!started) {
        throw new CommandExecutionError('Flow did not start working on the prompt', `Open ${projectUrl(projectId)} to check the composer.`);
    }
    if (toBool(kwargs.async)) {
        return [{ status: 'submitted', kind, project: projectId, url: projectUrl(projectId) }];
    }

    const items = await waitForNewMedia(page, beforeIds, { kind, expected: count, beforePending, timeoutSeconds: timeout });
    if (toBool(kwargs['no-download'] ?? kwargs.noDownload)) {
        return items.map((m) => ({ status: 'generated', kind: m.kind, id: m.id, project: projectId, url: projectUrl(projectId) }));
    }
    const rows = await saveFlowMedia(page, items, outDir);
    return rows.map((r) => ({ ...r, project: projectId }));
}
