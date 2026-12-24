// Google Flow: home page, projects and navigation.
import { ArgumentError, CommandExecutionError } from '@jackwener/opencli/errors';
import { evaluate } from '../common.js';
import { FLOW_HOME, HELPERS } from './shared.js';

export function parseProjectId(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    const m = raw.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    if (!m) throw new ArgumentError(`Not a Flow project id or URL: ${raw}`);
    return m[0].toLowerCase();
}

export function projectUrl(id) {
    return `${FLOW_HOME}project/${id}`;
}

export async function currentProjectId(page) {
    const url = await evaluate(page, 'location.href').catch(() => '');
    const m = String(url || '').match(/\/project\/([0-9a-f-]{36})/i);
    return m ? m[1].toLowerCase() : '';
}

/** Open a URL with a clean page: goto() to the URL that is already open does not reload it. */
async function openFresh(page, url) {
    const current = await evaluate(page, 'location.href').catch(() => '');
    if (current !== url) {
        await page.goto(url, { waitUntil: 'load', settleMs: 3000 });
        return;
    }
    await evaluate(page, '(() => { window.__flowStale = true; setTimeout(() => location.reload(), 0); return true; })()');
    for (let i = 0; i < 40; i += 1) {
        await page.sleep(0.5);
        const fresh = await evaluate(page, `!window.__flowStale && document.readyState === 'complete'`).catch(() => false);
        if (fresh) return;
    }
    throw new CommandExecutionError(`Flow did not reload ${url}`);
}

/** Close onboarding / changelog dialogs that block the UI. */
export async function dismissDialogs(page) {
    await evaluate(page, `
      (() => {
        ${HELPERS}
        const labels = ['开始使用', 'get started', '知道了', 'got it', 'ok, got it', '关闭横幅', 'close banner'];
        let n = 0;
        for (const b of document.querySelectorAll('[role="dialog"] button, .cdk-overlay-container button, button[aria-label]')) {
          if (!isVisible(b)) continue;
          const t = norm(b.textContent);
          const a = norm(b.getAttribute('aria-label'));
          if (labels.some((l) => t === norm(l) || a === norm(l))) { b.click(); n += 1; }
        }
        return n;
      })()
    `);
}

/**
 * Accept the "image usage rights" dialog Flow shows after uploads
 * (user opted in to always accept when using --ref).
 */
export async function acceptUploadTerms(page) {
    return !!(await evaluate(page, `
      (() => {
        ${HELPERS}
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], mat-dialog-container, .cdk-overlay-pane')).filter(isVisible);
        for (const d of dialogs) {
          const text = d.innerText || '';
          if (!/使用权|必要权利|usage rights|necessary rights|prohibited use policy|使用限制政策/i.test(text)) continue;
          const btn = Array.from(d.querySelectorAll('button')).filter(isVisible)
            .find((b) => /^(我同意|同意|i agree|agree|accept)$/i.test((b.textContent || '').trim()));
          if (btn) { btn.click(); return true; }
        }
        return false;
      })()
    `));
}

/**
 * Open Flow home on its "Projects" tab. Flow remembers the last tab, and "Quick flows"
 * shows neither the project list nor the "New project" button.
 */
async function openProjectsTab(page) {
    await openFresh(page, FLOW_HOME);
    let state = {};
    for (let i = 0; i < 20; i += 1) {
        await dismissDialogs(page);
        state = await evaluate(page, `
          (() => {
            ${HELPERS}
            if (Array.from(document.querySelectorAll('button')).filter(isVisible).some((b) => /新建项目|new project/i.test(b.textContent || ''))) return { ready: true };
            const tab = Array.from(document.querySelectorAll('[role="tab"]')).filter(isVisible)
              .find((t) => /-tab-projects$/.test(t.id) || /^(项目|projects)$/i.test(label(t)));
            if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
            return { ready: false, tab: !!tab };
          })()
        `) || {};
        if (state.ready) return;
        await page.sleep(0.5);
    }
    throw new CommandExecutionError(
        state.tab ? 'Could not find the "New project" button on the "Projects" tab of Flow home' : 'Could not find the "Projects" tab on Flow home',
        `Open ${FLOW_HOME} in Chrome and check you are signed in.`,
    );
}

/** List projects from the Flow home page. */
export async function listProjects(page) {
    await openProjectsTab(page);
    await page.sleep(1);
    const rows = await evaluate(page, `
      (() => {
        const out = [];
        const seen = new Set();
        for (const a of document.querySelectorAll('a[href*="/project/"]')) {
          const m = a.href.match(/\\/project\\/([0-9a-f-]{36})/i);
          if (!m || seen.has(m[1])) continue;
          seen.add(m[1]);
          const card = a.closest('[class*="card"], li, article') || a.parentElement;
          const title = (card && card.innerText || a.innerText || '').split('\\n').map((s) => s.trim())
            .filter((s) => s && !/^(edit|delete|more_vert)$/.test(s))[0] || '';
          out.push({ id: m[1], title, url: a.href });
        }
        return out;
      })()
    `);
    return Array.isArray(rows) ? rows : [];
}

/** Create a new project from the home page and return its id. */
export async function createProject(page) {
    await openProjectsTab(page);
    const clicked = await evaluate(page, `
      (() => {
        ${HELPERS}
        const btn = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter(isVisible)
          .find((b) => /新建项目|new project/i.test(b.textContent || ''));
        if (!btn) return false;
        btn.click();
        return true;
      })()
    `);
    if (!clicked) throw new CommandExecutionError('Could not find the "New project" button on Flow home');
    for (let i = 0; i < 30; i += 1) {
        await page.sleep(1);
        const id = await currentProjectId(page);
        if (id) return id;
    }
    throw new CommandExecutionError('Flow did not open the new project');
}

/** Navigate to a project (or create one) and wait for the composer. */
export async function openProject(page, projectArg) {
    let id = projectArg === 'new' || !projectArg ? '' : parseProjectId(projectArg);
    if (!id) {
        id = await createProject(page);
    } else {
        // A clean page: no open panels or drafts left from a previous run.
        await openFresh(page, projectUrl(id));
    }
    for (let i = 0; i < 30; i += 1) {
        await dismissDialogs(page);
        await acceptUploadTerms(page);
        // Flow home has a .ProseMirror composer too, so check the URL as well.
        const ready = await evaluate(page, `!!document.querySelector('.ProseMirror')`);
        if (ready && (await currentProjectId(page)) === id) return id;
        await page.sleep(1);
    }
    throw new CommandExecutionError('Flow composer did not load', `Open ${projectUrl(id)} in Chrome and check you are signed in.`);
}
