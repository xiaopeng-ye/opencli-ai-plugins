// Google Flow (flow.google.com) helpers.
//
// Flow generation goes through its creation agent chat (StreamChat RPC guarded by
// reCAPTCHA Enterprise), so we drive the real page instead of calling RPCs.
// The send button only accepts trusted input, so Flow commands run in a
// foreground window and use CDP clicks for submission.

export {
    FLOW_DOMAIN,
    FLOW_HOME,
    DEFAULT_FLOW_DIR,
    IMAGE_RATIOS,
    VIDEO_RATIOS,
    IMAGE_MODELS,
    VIDEO_MODELS,
} from './flow/shared.js';
export {
    parseProjectId,
    projectUrl,
    currentProjectId,
    dismissDialogs,
    acceptUploadTerms,
    listProjects,
    createProject,
    openProject,
} from './flow/projects.js';
export {
    applyAgentSettings,
} from './flow/settings.js';
export {
    attachFlowReferences,
    fillPrompt,
    submitPrompt,
} from './flow/composer.js';
export {
    listMedia,
    originalUrl,
    saveFlowMedia,
} from './flow/media.js';
export {
    isAgentBusy,
    getLastAgentText,
    clickAgentConfirm,
    waitForNewMedia,
    resolveModel,
    generationArgs,
    runFlowGeneration,
} from './flow/generation.js';
