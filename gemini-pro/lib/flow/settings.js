// Google Flow: per-project agent settings (model, ratio, count, confirmation).
import { CommandExecutionError } from '@jackwener/opencli/errors';
import { evaluate } from '../common.js';
import { HELPERS, waitVisible } from './shared.js';

/** Select one radio-like option by its words (empty = the first match of `selector`) and read it back. */
async function selectOption(page, what, selector, wanted) {
    let state = {};
    for (let i = 0; i < 10; i += 1) {
        state = await evaluate(page, `
          ((selector, wanted) => {
            ${HELPERS}
            const options = Array.from(document.querySelectorAll(selector)).filter(isVisible);
            const hit = bestMatch(options, wanted);
            if (!hit) return { missing: true, options: options.map(label) };
            const on = hit.getAttribute('aria-checked') === 'true' || !!hit.querySelector('input:checked');
            if (!on) hit.click();
            return { on };
          })(${JSON.stringify(selector)}, ${JSON.stringify(wanted)})
        `) || {};
        if (state.on) return;
        await page.sleep(0.5);
    }
    if (state.missing) {
        throw new CommandExecutionError(`Flow settings: ${what} "${wanted}" not found`, `Available: ${(state.options || []).join(' | ') || 'none'}`);
    }
    throw new CommandExecutionError(`Flow settings: ${what} "${wanted}" did not stay selected`);
}

/** Pick an aspect ratio from the dropdown (images) or the toggle (video). */
async function selectRatio(page, ratio) {
    let state = {};
    for (let i = 0; i < 12; i += 1) {
        state = await evaluate(page, `
          ((ratio) => {
            ${HELPERS}
            const trigger = Array.from(document.querySelectorAll('flow-agent-panel .aspect-ratio-menu-trigger')).find(isVisible);
            if (!trigger) return { toggle: true };
            if (bestMatch([trigger], ratio)) return { done: true };
            const items = Array.from(document.querySelectorAll('.cdk-overlay-container [role^="menuitem"]')).filter(isVisible);
            const hit = bestMatch(items, ratio);
            if (hit || !items.length) (hit || trigger).click();
            return { options: items.map(label) };
          })(${JSON.stringify(ratio)})
        `) || {};
        if (state.done) return;
        if (state.toggle) break;
        await page.sleep(0.5);
    }
    if (!state.toggle) {
        throw new CommandExecutionError(`Flow settings: aspect ratio "${ratio}" not found`, `Available: ${(state.options || []).join(' | ') || 'none'}`);
    }
    await selectOption(page, 'aspect ratio', PANEL_TOGGLE, ratio);
}

const PANEL_TOGGLE = 'flow-agent-panel mat-button-toggle-group button[role="radio"]';

async function openAgentSettings(page) {
    for (let i = 0; i < 10; i += 1) {
        const clicked = await evaluate(page, `
          (() => {
            ${HELPERS}
            // With the agent switched off (a global Flow preference) there is no settings button.
            const agent = document.querySelector('flow-agent-mode-switch button');
            if (agent && agent.getAttribute('aria-pressed') === 'false') { agent.click(); return false; }
            const btn = Array.from(document.querySelectorAll('flow-prompt-box button, flow-agent-panel button')).filter(isVisible)
              .find((b) => /^(智能体设置|agent settings)$/i.test(b.getAttribute('aria-label') || '') || /^(settings_2|tune)$/.test((b.textContent || '').trim()));
            if (btn) btn.click();
            return !!btn;
          })()
        `);
        if (clicked) {
            if (await waitVisible(page, 'flow-agent-panel .image-defaults-row')) return;
            throw new CommandExecutionError('The Flow "Agent settings" panel did not open (no .image-defaults-row)');
        }
        await page.sleep(0.5);
    }
    throw new CommandExecutionError('Could not find the "Agent settings" button (icon settings_2) next to the Flow composer');
}

/** One step back in the settings panel, then wait for `expected`. */
async function settingsBack(page, expected) {
    const clicked = await evaluate(page, `
      (() => {
        const btn = Array.from(document.querySelectorAll('flow-agent-panel button')).find((b) => (b.textContent || '').trim() === 'arrow_back');
        if (btn) btn.click();
        return !!btn;
      })()
    `);
    if (!clicked || !(await waitVisible(page, expected))) {
        throw new CommandExecutionError(`Could not go back in the Flow agent settings (arrow_back button, then ${expected})`);
    }
}

/**
 * Apply per-project agent settings: auto-confirm, model, aspect ratio and output count.
 * Panel: confirm toggle [always, never] plus one sub-page each for image and video defaults.
 * There is no save button; every click is saved on the project.
 */
export async function applyAgentSettings(page, { kind, ratio, count, model, autoConfirm }) {
    await openAgentSettings(page);
    await evaluate(page, `(() => { document.querySelector('flow-agent-panel .${kind}-defaults-row')?.click(); return true; })()`);
    if (!(await waitVisible(page, 'flow-agent-panel flow-radio-group label'))) {
        throw new CommandExecutionError(`The Flow ${kind} defaults page did not open (.${kind}-defaults-row)`);
    }
    // Two passes: the panel can show Flow's defaults for a moment before the project's own settings load.
    for (let pass = 0; pass < 2; pass += 1) {
        // Ratio first: it decides which models are offered (Nano Banana 2 Lite: only 16:9, 4:3, 1:1, 3:4, 9:16).
        if (ratio) await selectRatio(page, ratio);
        if (model) await selectOption(page, `model for ${ratio || 'the current ratio'}`, 'flow-agent-panel flow-radio-group label', model);
        if (count) await selectOption(page, 'output count', PANEL_TOGGLE, `x${count}`);
        await page.sleep(0.5);
    }
    await settingsBack(page, 'flow-agent-panel .image-defaults-row');
    const nth = autoConfirm ? 2 : 1;
    await selectOption(page, `confirm-before-generating option ${nth}`, `flow-agent-panel mat-button-toggle:nth-of-type(${nth}) button[role="radio"]`, '');
    await settingsBack(page, '.ProseMirror');
    await page.sleep(1);
}
