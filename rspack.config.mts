import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import rspack from '@rspack/core';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string };

// Private submodule (src/private, thkruz/signal-range-private). Absent in OSS
// clones. When its app entry exists the bundle may dynamic-import private
// modules through the @private alias; when it is absent the guarded imports
// are dead code and rspack never resolves the path (no stubs needed).
const PRIVATE_APP_DIR = path.resolve(__dirname, 'src/private/app');
const IS_PRIVATE = fs.existsSync(path.join(PRIVATE_APP_DIR, 'index.ts'));
// Authoring tools need the dev-server file endpoints, so they only exist in
// development builds of the private edition. Never true in a deployed build.
const IS_AUTHORING = IS_PRIVATE && process.env.NODE_ENV === 'development';

// Get git commit SHA at build time
const getGitCommitSha = (format = '--short'): string => {
  try {
    return execSync(`git rev-parse ${format} HEAD`).toString().trim();
  } catch {
    return 'unknown';
  }
};

// First loaded always wins, so load .env first
if (process.env.NODE_ENV === 'development') {
  dotenv.config({ path: '.env' });
}

// For production builds, also load .env.production
dotenv.config({ path: '.env.production' });

// Local KeepTrack build to serve/copy at /keeptrack instead of the fetched bundle (see scripts/fetch-keeptrack-embed.mjs).
const KEEPTRACK_EMBED_DIR = process.env.KEEPTRACK_EMBED_DIR ? path.resolve(process.env.KEEPTRACK_EMBED_DIR) : '';

const isProduction = process.env.NODE_ENV === 'production';

const config: rspack.Configuration = {
  entry: {
    main: './src/index.ts',
    'popup-callback': './src/user-account/popup-callback.ts',
  },
  output: {
    filename: '[name].[contenthash].js',
    path: path.resolve(__dirname, 'dist'),
    clean: true,
    publicPath: '/',
    // An AudioWorkletGlobalScope has no importScripts, so a worklet chunk must carry every module it needs.
    // With chunk loading on, the dev server's client entries land in a separate vendor chunk the worklet
    // can never load, and the processor never registers. With it off, no worker or worklet can load a
    // split chunk either, so optimization.splitChunks below keeps every worker entry chunk whole.
    workerChunkLoading: false,
  },
  resolve: {
    extensions: ['.ts', '.js'],
    // The rftk DSP packages are ESM TypeScript that import their own files with a .js suffix
    extensionAlias: { '.js': ['.ts', '.js'] },
    alias: {
      // The game finds the stations of its level editor when it is built, tests and scripts read the folder
      [path.resolve(__dirname, 'src/site3d/station-files')]: path.resolve(__dirname, 'src/site3d/station-files.bundle.ts'),
      [path.resolve(__dirname, 'src/site3d/faults/variant-files')]: path.resolve(__dirname, 'src/site3d/faults/variant-files.bundle.ts'),
      '@app': path.resolve(__dirname, 'src'),
      // rftk DSP for real receivers: only the modules that run in a browser (no Node file access)
      '@rftk/dsp-types': path.resolve(__dirname, 'lib/rftk/packages/dsp-types/src/index.ts'),
      '@rftk/dsp-kernels': path.resolve(__dirname, 'lib/rftk/packages/dsp/src/kernels.ts'),
      // klgs packages import rftk by its bare package name
      'rftk/rx-frontend': path.resolve(__dirname, 'lib/rftk/packages/rx-frontend/src/index.ts'),
      '@klgs/equipment/receivers': path.resolve(__dirname, 'lib/klgs/packages/equipment/src/receivers'),
      rftk$: path.resolve(__dirname, 'lib/rftk/src/index.ts'),
      '@klgs/equipment/hardware/products': path.resolve(__dirname, 'lib/klgs/packages/equipment/src/hardware/products.ts'),
      '@klgs/equipment/db': path.resolve(__dirname, 'lib/klgs/packages/equipment/src/db.ts'),
      '@klgs/equipment': path.resolve(__dirname, 'lib/klgs/packages/equipment/src/index.ts'),
      '@klgs/rf-environment': path.resolve(__dirname, 'lib/klgs/packages/rf-environment/src/index.ts'),
      '@klgs/space-link': path.resolve(__dirname, 'lib/klgs/packages/space-link/src/index.ts'),
      '@klgs/spectrum-plan': path.resolve(__dirname, 'lib/klgs/packages/spectrum-plan/src/index.ts'),
      '@klgs/station-plan': path.resolve(__dirname, 'lib/klgs/packages/station-plan/src/index.ts'),
      '@rftk/dsp-wasm': path.resolve(__dirname, 'lib/rftk/packages/dsp-wasm/src/index.ts'),
      '@rftk/demod': path.resolve(__dirname, 'lib/rftk/packages/demod/src/index.ts'),
      '@rftk/signal-synth': path.resolve(__dirname, 'lib/rftk/packages/signal-synth/src/index.ts'),
      '@rftk/rx-frontend': path.resolve(__dirname, 'lib/rftk/packages/rx-frontend/src/index.ts'),
      '@rftk/network': path.resolve(__dirname, 'lib/rftk/packages/network/src/index.ts'),
      '@rftk$': path.resolve(__dirname, 'lib/rftk/src/index.ts'),
      '@engine': path.resolve(__dirname, 'src/engine'),
      '@private': PRIVATE_APP_DIR,
      // External plugin clones (see scripts/plugin). The generated manifest
      // only ever imports plugins present on disk, so this never dangles.
      '@plugins-external': path.resolve(__dirname, 'src/plugins-external'),
    },
  },
  // Production emits maps but keeps the sourceMappingURL out of the bundle,
  // matching keeptrack; dev keeps the reference for debuggability.
  devtool: isProduction ? 'hidden-source-map' : 'source-map',
  module: {
    // Bundle `context.audioWorklet.addModule(new URL(...))` targets as separate worklet chunks
    // (the FM receiver worklet, src/ham/audio/fm-receiver-audio.ts). The variable must be named `context`.
    parser: { javascript: { worker: ['*context.audioWorklet.addModule()', '...'] } },
    rules: [
      {
        // Rust/SWC transpile, no type-check: `pnpm run typecheck` (tsgo) owns
        // types. Replaces ts-loader, which re-ran tsc on every build.
        test: /\.ts$/u,
        loader: 'builtin:swc-loader',
        exclude: [/node_modules/u],
        options: {
          jsc: {
            parser: {
              syntax: 'typescript',
            },
            target: 'es2022',
          },
        },
      },
      {
        test: /\.css$/u,
        use: [
          'style-loader',
          {
            loader: 'css-loader',
            options: {
              // Root-relative urls are server paths, not module requests. The
              // self-hosted fonts in src/fonts.css point at /fonts/*.woff2,
              // which CopyRspackPlugin puts in the output as-is; without this
              // filter css-loader tries to resolve them against src/ and the
              // build fails with "Can't resolve '/fonts/...'".
              url: { filter: (url: string) => !url.startsWith('/') },
            },
          },
        ],
      },
      {
        test: /\.(png|jpg|jpeg|gif|svg|otf|ttf|woff|woff2)$/u,
        type: 'asset/resource',
      },
      {
        test: /\.(mp3|wav)$/u,
        type: 'asset/resource',
      },
    ],
  },
  plugins: [
    new rspack.HtmlRspackPlugin({
      template: './public/index.html',
      chunks: ['main'],
      filename: 'index.html',
    }),
    new rspack.HtmlRspackPlugin({
      template: './public/auth/callback.html',
      chunks: ['popup-callback'],
      filename: 'auth/callback.html',
    }),
    new rspack.DefinePlugin({
      'process.env.PUBLIC_SUPABASE_URL': JSON.stringify(process.env.PUBLIC_SUPABASE_URL),
      'process.env.PUBLIC_SUPABASE_ANON_KEY': JSON.stringify(process.env.PUBLIC_SUPABASE_ANON_KEY),
      'process.env.PUBLIC_USER_API_URL': JSON.stringify(process.env.PUBLIC_USER_API_URL || 'https://user.keeptrack.space'),
      // Sharp ground pictures for GeoMap (src/components/geo-map/earth-tiles.ts). Set but empty: one built-in picture
      'process.env.PUBLIC_EARTH_TILES_URL': JSON.stringify(process.env.PUBLIC_EARTH_TILES_URL ?? 'https://tiles.keeptrack.space/v1'),
      'process.env.PUBLIC_ASSETS_BASE_URL': JSON.stringify(process.env.PUBLIC_ASSETS_BASE_URL || ''),
      'process.env.PUBLIC_DEV_USER_IDS': JSON.stringify(process.env.PUBLIC_DEV_USER_IDS || ''),
      __KT_EMBED_LICENSE__: JSON.stringify(process.env.KT_EMBED_LICENSE || ''),
      __FEEDBACK_EDGE_LIVE__: JSON.stringify(process.env.PUBLIC_FEEDBACK_EDGE_LIVE === 'true'),
      __ERROR_REPORTS_LIVE__: JSON.stringify(process.env.PUBLIC_ERROR_REPORTS_LIVE === 'true'),
      'process.env.PUBLIC_LOG_LEVEL': JSON.stringify(process.env.PUBLIC_LOG_LEVEL || 'LOG'),
      __APP_VERSION__: JSON.stringify(pkg.version),
      __GIT_COMMIT_SHA__: JSON.stringify(getGitCommitSha()),
      __IS_PRIVATE__: JSON.stringify(IS_PRIVATE),
      __AUTHORING__: JSON.stringify(IS_AUTHORING),
      __DEV_HOOKS__: JSON.stringify(process.env.NODE_ENV === 'development'),
    }),
    // No case-sensitive-paths equivalent in rspack; the Linux CI build is what
    // catches casing mistakes now.
    // The private app imports its authoring tools and player replay behind a run-time check, which leaves them in the bundle
    !IS_AUTHORING && new rspack.IgnorePlugin({ resourceRegExp: /^\.\/(?:authoring|player-replay)\/register$/u, contextRegExp: /[\\/]private[\\/]app$/u }),
    new rspack.CopyRspackPlugin({
      patterns: [
        // noErrorOnMissing on the next two patterns preserves webpack's
        // behaviour: copy-webpack-plugin tolerated them, CopyRspackPlugin
        // errors. Both currently match nothing -- public/assets/logo.png does
        // not exist, and public/assets/characters holds only .png files, which
        // this pattern's own ignore list excludes. Neither has ever emitted
        // anything into dist/. Kept (rather than deleted) so the intent
        // survives if non-png character art is added.
        { from: 'public/assets/logo.png', to: 'logo.png', noErrorOnMissing: true },
        {
          from: 'public/assets/characters/',
          to: 'assets/characters/',
          noErrorOnMissing: true,
          globOptions: {
            ignore: ['**/*.png', '**/wip/**'],
          },
        },
        {
          from: 'public/images/',
          to: 'images/',
          globOptions: {
            ignore: ['**/wip/**'],
          },
        },
        // What is deployed, for scripts/smoke-check.mjs: the whole commit, as the deploy job knows it
        {
          from: 'package.json',
          to: 'version.json',
          toType: 'file',
          transform: () => `${JSON.stringify({ version: pkg.version, commit: getGitCommitSha('--verify') })}\n`,
        },
        // Credits and licenses, linked from the game menu
        { from: 'public/credits.txt', to: 'credits.txt' },
        { from: 'public/third-party-licenses.txt', to: 'third-party-licenses.txt' },
        { from: 'public/browser-check.js', to: 'browser-check.js' },
        // Response headers for the static host, with the content security policy
        { from: 'public/_headers', to: '[name]', toType: 'template' },
        // Menu soundtrack ships with the application, independent of campaign CDN assets.
        { from: 'public/music/', to: 'music/', globOptions: { ignore: ['**/wip/**'] } },
        // UI and equipment effects use same-origin /sfx URLs in SoundManager.
        { from: 'public/sfx/', to: 'sfx/', globOptions: { ignore: ['**/wip/**'] } },
        // KeepTrack embed bundle (fetched into public/keeptrack, or a local build via KEEPTRACK_EMBED_DIR).
        // Absent bundle is fine: the app falls back to GeoMap. Files must stay under the 25 MiB Workers asset limit.
        {
          from: KEEPTRACK_EMBED_DIR || 'public/keeptrack/',
          to: 'keeptrack/',
          noErrorOnMissing: true,
          globOptions: { ignore: ['**/*.map', '**/.embed-version'] },
        },
        // Phase 3 TLE sets (fetched into public/assets/tle-sets by scripts/fetch-tle-sets.mjs). Absent is fine.
        { from: 'public/assets/tle-sets/', to: 'assets/tle-sets/', noErrorOnMissing: true },
        // Yard camera models and textures, loaded when the antenna console first shows the monitor. Not in git: without
        // them the monitor says NO VIDEO.
        { from: 'public/cctv/', to: 'cctv/', noErrorOnMissing: true },
        // Self-hosted web fonts. Copied verbatim (not run through the
        // asset/resource rule) so the URLs in src/fonts.css stay stable.
        {
          from: 'public/fonts/',
          to: 'fonts/',
        },
      ],
    }),
  ],
  optimization: {
    // Default 'async' splitting, minus worker and worklet entry chunks (the async chunks that carry their own
    // runtime). With workerChunkLoading off they cannot load a split-out chunk: the propagation worker's
    // shared ootk vendor chunk was never fetched, so the worker never started.
    splitChunks: { chunks: (chunk) => !chunk.canBeInitial() && !chunk.hasRuntime() },
    ...(isProduction
    ? {
      minimizer: [
        new rspack.SwcJsMinimizerRspackPlugin({
          minimizerOptions: {
            compress: { keep_classnames: true },
            mangle: { keep_classnames: true },
          },
        }),
        new rspack.LightningCssMinimizerRspackPlugin({}),
      ],
    }
    : {}),
  },
  // Persistent filesystem cache makes local rebuilds near-instant. Skipped in
  // CI, where a cold runner would write a cache it never reads.
  cache: process.env.CI
    ? false
    : {
      type: 'persistent',
      // Namespace by mode so dev and prod never read each other's
      // (differently minified) cached modules.
      version: isProduction ? 'production' : 'development',
      buildDependencies: [path.resolve(__dirname, 'rspack.config.mts'), path.resolve(__dirname, 'package.json')],
      storage: {
        type: 'filesystem',
        directory: 'node_modules/.cache/rspack',
      },
    },
  // Dev lazy compilation builds a module (the receiver worklet entry, dynamic imports) when first requested. That
  // rebuild gives the worklet chunk a new hash after the page already holds the first build's name, so the
  // request fell through to the HTML fallback and audio failed on every cold start (observed 5 of 5).
  lazyCompilation: false,
  devServer: {
    static: {
      directory: path.join(__dirname, 'public'),
    },
    compress: false,
    port: Number(process.env.SR_DEV_PORT) || 3000,
    hot: true,
    historyApiFallback: {
      rewrites: [
        // Don't redirect auth callback - serve the actual HTML file
        { from: /^\/auth\/callback/u, to: '/auth/callback.html' },
        // Extensionless routes go to index.html. A path with a file extension (a stale hashed chunk, a missing
        // hot-update manifest) is NOT rewritten: it must 404, because HTML answered for a JS module shows up as
        // "Unexpected token '<'" in the HMR client and a MIME error in addModule.
        { from: /^[^.]*$/u, to: '/index.html' },
      ],
    },
    liveReload: false,
    // Private dev endpoints (scenario authoring file access). The module is
    // part of the private submodule; without it the dev server is unchanged.
    //
    // Under webpack-dev-server this registered straight onto `devServer.app`,
    // which was an Express app. @rspack/dev-server does not expose one (its
    // `app` has no .get/.post), so we build an Express app here and mount it as
    // a middleware instead -- an Express app is itself a (req, res, next)
    // handler. This keeps dev-middleware.cjs's Express contract intact without
    // changing the private submodule. It is unshifted so the /__author routes
    // resolve before historyApiFallback rewrites them to index.html.
    setupMiddlewares: (middlewares) => {
      // The level editor's Save: writes a site layout, for this machine only (scripts/site3d-layout-save.mjs)
      const { layoutSave } = require('./scripts/site3d-layout-save.mjs');
      middlewares.unshift({ name: 'site3d-layout-save', middleware: layoutSave({ root: __dirname }) });
      const { lightBake } = require('./scripts/site3d-bake-server.mjs');
      middlewares.unshift({ name: 'site3d-bake', middleware: lightBake({ root: __dirname }) });
      const { stationNew } = require('./scripts/site3d-station-new.mjs');
      middlewares.unshift({ name: 'site3d-station-new', middleware: stationNew({ root: __dirname }) });
      const { variantSave } = require('./scripts/site3d-variant-save.mjs');
      middlewares.unshift({ name: 'site3d-variant-save', middleware: variantSave({ root: __dirname }) });
      const privateMiddleware = path.join(PRIVATE_APP_DIR, 'dev-middleware.cjs');

      if (IS_AUTHORING && fs.existsSync(privateMiddleware)) {
        const express = require('express');
        const authoringApp = express();

        require(privateMiddleware).register(authoringApp, { repoRoot: __dirname });
        middlewares.unshift({ name: 'private-authoring', middleware: authoringApp });
      }

      return middlewares;
    },
  },
};

export default config;
