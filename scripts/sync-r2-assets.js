#!/usr/bin/env node

/**
 * R2 Asset Sync Script
 *
 * Synchronizes campaign assets (audio and image files) between local directory and Cloudflare R2 bucket.
 * Uses wrangler CLI to upload/download files to/from the signal-range-assets bucket.
 *
 * Usage:
 *   node scripts/sync-r2-assets.js [options]
 *
 * Options:
 *   --pull       Download assets from R2 (skips files that exist locally)
 *   --dry-run    Show what would be uploaded/downloaded without actually doing it
 *   --delete     Remove files from R2 that don't exist locally (dangerous!)
 *   --verbose    Show detailed progress information
 *   --help       Show this help message
 *
 * Examples:
 *   npm run r2:sync              # Upload new/changed files to R2
 *   npm run r2:sync:dry          # Preview what would be uploaded
 *   npm run r2:pull              # Download assets from R2
 *   npm run r2:pull:dry          # Preview what would be downloaded
 *
 * Every file is uploaded without its metadata (scripts/strip-metadata.js): no prompts, model names, tool names, tags or
 * EXIF reach the bucket. The local file keeps them. A file that cannot be cleaned is not uploaded.
 */

const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const https = require('node:https');
const os = require('node:os');
const { cleanAsset } = require('./strip-metadata.js');

// Configuration
const BUCKET_NAME = 'signal-range-assets';
const PUBLIC_ASSETS_URL = 'https://assets.signalrange.space';
const ASSET_DIRS = [
  {
    localDir: path.join(__dirname, '..', 'public', 'assets', 'campaigns'),
    r2Prefix: 'assets/campaigns',
  },
  {
    localDir: path.join(__dirname, '..', 'public', 'assets', 'characters'),
    r2Prefix: 'assets/characters',
  },
  {
    localDir: path.join(__dirname, '..', 'public', 'assets', 'achievements'),
    r2Prefix: 'assets/achievements',
  },
];

// Parse command line arguments
const args = process.argv.slice(2);
const isDryRun = args.includes('--dry-run');
const shouldDelete = args.includes('--delete');
const isVerbose = true; // args.includes('--verbose');
const showHelp = args.includes('--help') || args.includes('-h');
const isPull = args.includes('--pull');
const isForce = args.includes('--force');
const HEAD_CONCURRENCY = 16;

// Colors for terminal output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
};

function log(message, color = 'reset') {
  // Leading and trailing line breaks are layout; any inside the text (for example from a file name) could forge log lines.
  const text = String(message);
  let n1 = 0;
  while (n1 < text.length && text[n1] === '\n') n1++;
  let n2 = 0;
  while (n2 < text.length - n1 && text[text.length - 1 - n2] === '\n') n2++;
  const safe = `${'\n'.repeat(n1)}${text.slice(n1, text.length - n2).replace(/\n/gu, '').replace(/\r/gu, '')}${'\n'.repeat(n2)}`;
  console.log(`${colors[color]}${safe}${colors.reset}`);
}

function verbose(message) {
  if (isVerbose) {
    log(`  ${message}`, 'cyan');
  }
}

function showHelpMessage() {
  console.log(`
${colors.bright}R2 Asset Sync Script${colors.reset}

Synchronizes campaign assets (audio and image files) with Cloudflare R2 bucket.

${colors.bright}Usage:${colors.reset}
  node scripts/sync-r2-assets.js [options]

${colors.bright}Options:${colors.reset}
  --pull       Download assets from R2 (skips files that exist locally)
  --dry-run    Show what would be uploaded/downloaded without actually doing it
  --delete     Remove files from R2 that don't exist locally (dangerous!)
  --force      Upload every file, even ones whose remote copy is identical
  --verbose   Show detailed progress information
  --help       Show this help message

${colors.bright}Examples:${colors.reset}
  npm run r2:sync              # Upload new/changed files to R2
  npm run r2:sync:dry          # Preview what would be uploaded
  npm run r2:pull              # Download assets from R2
  npm run r2:pull:dry          # Preview what would be downloaded

${colors.bright}Notes:${colors.reset}
  - Sync uploads only new or changed files: it compares each file's MD5 with
    the ETag the public URL returns (R2 single-part ETag = MD5)
  - Metadata is removed from every file on the way up; the local file keeps it
  - Syncs audio files: .mp3, .wav, .ogg
  - Syncs image files: .png, .jpg, .jpeg, .webp
  - Syncs 3D scene files: .glb, .hdr
  - Pull downloads from public URL (no auth needed)
  - Sync/upload requires wrangler to be installed and authenticated
  `);
}

/**
 * MD5 of what would be uploaded: the file without its metadata
 */
function getUploadHash(filePath) {
  return crypto.createHash('md5').update(cleanAsset(filePath)).digest('hex');
}

/** Upload the file without its metadata, from a temporary copy with the same name */
function uploadClean(filePath, r2Key) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-sync-'));
  try {
    const copy = path.join(dir, path.basename(filePath));
    fs.writeFileSync(copy, cleanAsset(filePath));
    return uploadToR2(copy, r2Key);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Get all asset files (audio and images) in a directory recursively
 */
function getAssetFiles(dir, fileList = []) {
  const files = fs.readdirSync(dir);

  files.forEach(file => {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);

    if (stat.isDirectory()) {
      // Skip "wip" directories
      if (file.toLowerCase() === 'wip') {
        return;
      }
      getAssetFiles(filePath, fileList);
    } else if (/\.(mp3|wav|ogg|png|jpe?g|webp|glb|hdr)$/i.test(file)) {
      fileList.push(filePath);
    }
  });

  return fileList;
}

/**
 * Execute wrangler command
 */
function runWranglerCommand(command, options = {}) {
  try {
    const output = execSync(command, {
      encoding: 'utf8',
      stdio: options.silent ? 'pipe' : 'inherit',
      ...options,
    });
    return { success: true, output };
  } catch (error) {
    return { success: false, error: error.message, output: error.stdout };
  }
}

/**
 * Upload a file to R2
 */
function uploadToR2(localPath, r2Key) {
  const command = `wrangler r2 object put ${BUCKET_NAME}/${r2Key} --file="${localPath}" --remote`;

  verbose(`Uploading: ${localPath} → ${r2Key}`);

  if (isDryRun) {
    log(`  [DRY RUN] Would upload: ${r2Key}`, 'yellow');
    return { success: true };
  }

  return runWranglerCommand(command, { silent: !isVerbose });
}

/**
 * Read the remote object's ETag with a HEAD request to the public URL.
 * Resolves to { status, etag } (etag without quotes, or null).
 * The query string bypasses any edge cache so the answer reflects R2 now.
 */
function fetchRemoteEtag(r2Key) {
  const url = `${PUBLIC_ASSETS_URL}/${encodeURI(r2Key)}?sync=${Date.now()}`;
  return new Promise(resolve => {
    const req = https.request(url, { method: 'HEAD', headers: { 'User-Agent': 'signal-range-sync/1.0' } }, res => {
      res.resume();
      const raw = res.headers.etag;
      const etag = raw ? raw.replace(/^W\//u, '').replace(/"/gu, '') : null;
      resolve({ status: res.statusCode, etag });
    });
    req.on('error', err => resolve({ status: 0, etag: null, error: err.message }));
    req.setTimeout(15000, () => req.destroy(new Error('timeout')));
    req.end();
  });
}

/**
 * Decide which files need uploading: new (404), changed (ETag differs) or
 * unknown (request failed or multipart ETag). Runs HEADs in parallel.
 */
async function classifyFiles(entries) {
  const results = new Array(entries.length);
  let next = 0;
  async function worker() {
    while (next < entries.length) {
      const i = next++;
      const entry = entries[i];
      let localHash;
      try {
        localHash = getUploadHash(entry.filePath);
      } catch (error) {
        results[i] = { ...entry, reason: 'unclean', error: error.message };
        continue;
      }
      if (isForce) {
        results[i] = { ...entry, reason: 'forced' };
        continue;
      }
      const remote = await fetchRemoteEtag(entry.r2Key);
      let reason;
      if (remote.status === 404) reason = 'new';
      else if (remote.status !== 200 || !remote.etag || remote.etag.includes('-')) reason = 'unknown';
      else reason = remote.etag === localHash ? 'same' : 'changed';
      results[i] = { ...entry, reason };
    }
  }
  await Promise.all(Array.from({ length: HEAD_CONCURRENCY }, worker));
  return results;
}

/**
 * Fetch the asset manifest from the public URL
 * Returns array of asset keys or null on error
 */
async function fetchManifest() {
  const manifestUrl = `${PUBLIC_ASSETS_URL}/manifest.json`;
  verbose(`Fetching manifest from: ${manifestUrl}`);

  return new Promise(resolve => {
    https.get(manifestUrl, res => {
      if (res.statusCode !== 200) {
        verbose(`Failed to fetch manifest: HTTP ${res.statusCode}`);
        resolve(null);
        return;
      }

      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const manifest = JSON.parse(data);
          resolve(manifest.files || []);
        } catch {
          verbose('Failed to parse manifest JSON');
          resolve(null);
        }
      });
    }).on('error', err => {
      verbose(`Failed to fetch manifest: ${err.message}`);
      resolve(null);
    });
  });
}

/**
 * Download a file from the public assets URL
 */
function downloadFromPublicUrl(r2Key, localPath) {
  const fileUrl = `${PUBLIC_ASSETS_URL}/${r2Key}`;

  verbose(`Downloading: ${fileUrl} → ${localPath}`);

  if (isDryRun) {
    log(`  [DRY RUN] Would download: ${r2Key}`, 'yellow');
    return Promise.resolve({ success: true });
  }

  // Ensure parent directory exists
  const parentDir = path.dirname(localPath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  return new Promise(resolve => {
    const file = fs.createWriteStream(localPath);
    https.get(fileUrl, res => {
      if (res.statusCode !== 200) {
        file.close();
        fs.unlinkSync(localPath);
        resolve({ success: false, error: `HTTP ${res.statusCode}` });
        return;
      }

      res.pipe(file);
      file.on('finish', () => {
        file.close();
        resolve({ success: true });
      });
    }).on('error', err => {
      file.close();
      if (fs.existsSync(localPath)) fs.unlinkSync(localPath);
      resolve({ success: false, error: err.message });
    });
  });
}

/**
 * Main sync function
 */
async function syncAssets() {
  log('\n' + '='.repeat(60), 'bright');
  log('  R2 Asset Sync', 'bright');
  log('='.repeat(60) + '\n', 'bright');

  // Collect all files from all configured directories
  const allFiles = [];

  for (const { localDir, r2Prefix } of ASSET_DIRS) {
    if (!fs.existsSync(localDir)) {
      log(`⚠️  Directory not found (skipping): ${localDir}`, 'yellow');
      continue;
    }

    log(`📂 Scanning ${path.basename(localDir)}...`, 'blue');
    const files = getAssetFiles(localDir);

    for (const filePath of files) {
      allFiles.push({ filePath, localDir, r2Prefix });
    }

    log(`   Found ${files.length} file(s)`, 'green');
  }

  if (allFiles.length === 0) {
    log('\n   No asset files found to sync.', 'yellow');
    log('   Add audio (.mp3, .wav, .ogg) or image (.png, .jpg) files to the asset directories.\n', 'yellow');
    process.exit(0);
  }

  log(`\n📊 Total: ${allFiles.length} asset file(s)\n`, 'green');

  // Upload files
  let uploaded = 0;
  let skipped = 0;
  let failed = 0;

  log(isForce ? '🔁 --force: uploading every file' : '🔎 Comparing local MD5s with remote ETags...', 'blue');
  const classified = await classifyFiles(
    allFiles.map(({ filePath, localDir, r2Prefix }) => ({
      filePath,
      r2Key: `${r2Prefix}/${path.relative(localDir, filePath).replace(/\\/gu, '/')}`,
    })),
  );
  const counts = classified.reduce((acc, { reason }) => ({ ...acc, [reason]: (acc[reason] || 0) + 1 }), {});
  log(
    `   new ${counts.new || 0}, changed ${counts.changed || 0}, unknown ${counts.unknown || 0}, ` +
      `unchanged ${counts.same || 0}${counts.forced ? `, forced ${counts.forced}` : ''}\n`,
    'green',
  );

  for (const { filePath, r2Key, reason, error } of classified) {
    if (reason === 'same') {
      skipped++;
      continue;
    }
    if (reason === 'unclean') {
      failed++;
      log(`✗ Not uploaded, its metadata cannot be removed: ${error}`, 'red');
      continue;
    }
    const fileSize = fs.statSync(filePath).size;
    const fileSizeMB = (fileSize / 1024 / 1024).toFixed(2);

    log(`📤 ${r2Key} (${fileSizeMB} MB, ${reason})`, 'bright');

    const result = uploadClean(filePath, r2Key);

    if (result.success) {
      uploaded++;
      log(`   ✓ Uploaded successfully`, 'green');
    } else {
      failed++;
      log(`   ✗ Upload failed: ${result.error}`, 'red');
    }
  }

  // Generate and upload manifest for pull functionality
  const manifestKeys = allFiles.map(({ filePath, localDir, r2Prefix }) => {
    const relativePath = path.relative(localDir, filePath);
    return `${r2Prefix}/${relativePath.replace(/\\/g, '/')}`;
  });

  const manifest = {
    generatedAt: new Date().toISOString(),
    files: manifestKeys,
  };

  const manifestPath = path.join(__dirname, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  log(`\n📋 Uploading manifest (${manifestKeys.length} files)...`, 'blue');
  const manifestResult = uploadToR2(manifestPath, 'manifest.json');

  if (manifestResult.success) {
    log(`   ✓ Manifest uploaded`, 'green');
  } else {
    log(`   ✗ Manifest upload failed: ${manifestResult.error}`, 'red');
    failed++;
  }

  // Clean up local manifest file
  fs.unlinkSync(manifestPath);

  // Summary
  log('\n' + '='.repeat(60), 'bright');
  log('  Sync Complete', 'bright');
  log('='.repeat(60), 'bright');

  if (isDryRun) {
    log(`\n🔍 DRY RUN MODE - No files were actually uploaded`, 'yellow');
  }

  log(`\n📊 Summary:`, 'bright');
  log(`   Total files:    ${allFiles.length}`);
  log(`   Uploaded:       ${uploaded}`, uploaded > 0 ? 'green' : 'reset');
  log(`   Skipped:        ${skipped}`, skipped > 0 ? 'yellow' : 'reset');
  log(`   Failed:         ${failed}`, failed > 0 ? 'red' : 'reset');

  if (isDryRun) {
    log(`\n💡 Run without --dry-run to actually upload files`, 'cyan');
  }

  if (failed > 0) {
    log(`\n⚠️  Some uploads failed. Check errors above.`, 'red');
    process.exit(1);
  }

  log('');
  process.exit(0);
}

/**
 * Main pull function - downloads assets from public URL to local
 */
async function pullAssets() {
  log('\n' + '='.repeat(60), 'bright');
  log('  R2 Asset Pull', 'bright');
  log('='.repeat(60) + '\n', 'bright');

  log(`📂 Fetching manifest from ${PUBLIC_ASSETS_URL}...`, 'blue');

  const r2Keys = await fetchManifest();

  if (!r2Keys) {
    log(`\n❌ Failed to fetch manifest. Run 'npm run r2:sync' first to generate it.`, 'red');
    process.exit(1);
  }

  if (r2Keys.length === 0) {
    log(`   No files found in manifest.`, 'yellow');
    process.exit(0);
  }

  log(`   Found ${r2Keys.length} file(s) in manifest`, 'green');

  let downloaded = 0;
  let skipped = 0;
  let failed = 0;

  for (const r2Key of r2Keys) {
    // Find matching ASSET_DIR config for this key
    const config = ASSET_DIRS.find(({ r2Prefix }) => r2Key.startsWith(r2Prefix + '/'));

    if (!config) {
      verbose(`Skipping unknown prefix: ${r2Key}`);
      continue;
    }

    // Convert R2 key to local path
    const relativePath = r2Key.slice(config.r2Prefix.length + 1);
    const localPath = path.join(config.localDir, relativePath);

    // Check if file already exists locally
    if (fs.existsSync(localPath)) {
      verbose(`Skipping (exists): ${relativePath}`);
      skipped++;
      continue;
    }

    log(`📥 ${r2Key}`, 'bright');

    const result = await downloadFromPublicUrl(r2Key, localPath);

    if (result.success) {
      downloaded++;
      log(`   ✓ Downloaded successfully`, 'green');
    } else {
      failed++;
      log(`   ✗ Download failed: ${result.error}`, 'red');
    }
  }

  // Summary
  log('\n' + '='.repeat(60), 'bright');
  log('  Pull Complete', 'bright');
  log('='.repeat(60), 'bright');

  if (isDryRun) {
    log(`\n🔍 DRY RUN MODE - No files were actually downloaded`, 'yellow');
  }

  log(`\n📊 Summary:`, 'bright');
  log(`   Total in manifest: ${r2Keys.length}`);
  log(`   Downloaded:        ${downloaded}`, downloaded > 0 ? 'green' : 'reset');
  log(`   Skipped:           ${skipped}`, skipped > 0 ? 'yellow' : 'reset');
  log(`   Failed:            ${failed}`, failed > 0 ? 'red' : 'reset');

  if (isDryRun) {
    log(`\n💡 Run without --dry-run to actually download files`, 'cyan');
  }

  if (failed > 0) {
    log(`\n⚠️  Some downloads failed. Check errors above.`, 'red');
    process.exit(1);
  }

  log('');
  process.exit(0);
}

// Main execution
if (showHelp) {
  showHelpMessage();
  process.exit(0);
}

// Check if wrangler is installed
try {
  execSync('wrangler --version', { stdio: 'pipe' });
} catch (error) {
  log('❌ Error: wrangler CLI not found', 'red');
  log('   Install it with: npm install -g wrangler', 'yellow');
  log('   Or use npx: npx wrangler ...', 'yellow');
  process.exit(1);
}

// Run sync or pull based on --pull flag
const mainFn = isPull ? pullAssets : syncAssets;
mainFn().catch(error => {
  log(`\n❌ Fatal error: ${error.message}`, 'red');
  if (isVerbose) {
    console.error(error);
  }
  process.exit(1);
});
