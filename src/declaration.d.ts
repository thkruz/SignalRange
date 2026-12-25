declare global {
  // Build-time constants injected by rspack DefinePlugin
  const __APP_VERSION__: string;
  const __GIT_COMMIT_SHA__: string;
  /** True when the private submodule's app entry (src/private/app/index.ts) is present at build time. */
  const __IS_PRIVATE__: boolean;
  /** True only for development builds of the private edition; gates the scenario authoring tools. */
  const __AUTHORING__: boolean;
  /** True for development and e2e builds: test hooks on `window` and developer switches. Production has none; `pnpm run bundle:hooks` checks it. */
  const __DEV_HOOKS__: boolean;
  /** KeepTrack embed license key (env KT_EMBED_LICENSE at build time); empty string when unset. Domain-locked, not a secret. */
  const __KT_EMBED_LICENSE__: string;
  /** True when env PUBLIC_FEEDBACK_EDGE_LIVE is "true" at build time: the feedback-submit function is deployed and smoked, so every signed-in player sees the Feedback form. */
  const __FEEDBACK_EDGE_LIVE__: boolean;
  /** True when env PUBLIC_ERROR_REPORTS_LIVE is "true" at build time: the client-errors function is deployed, so crash reports are sent and the setting shows. */
  const __ERROR_REPORTS_LIVE__: boolean;

  interface Window {
    signalRange: App;
  }
  interface GlobalThis {
    signalRange: App;
  }
}

export {};
