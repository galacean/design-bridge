import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createFrameTestSession, frameTestPages } from './frame-test-session.mjs';

const webRoot = fileURLToPath(new URL('..', import.meta.url));
const { values } = parseArgs({
  options: {
    'no-open': { type: 'boolean', default: false },
    max: { type: 'string' },
  },
});

if (values.max != null && (!Number.isInteger(Number(values.max)) || Number(values.max) <= 0)) {
  throw new Error('--max must be a positive integer.');
}

const progressIntervalMs = 10000;
let server;
let interrupted = false;
let progressTimer;
let latestSuites = frameTestPages.map(() => ({ status: 'loading', total: 0, passed: 0, failed: 0, skipped: 0 }));

function formatSuites(suites) {
  return '[frames] ' + suites.map((suite, index) =>
    `${frameTestPages[index].title}: ${suite.status}, ${suite.passed}/${suite.total} passed` +
    (suite.error ? ` (${suite.error})` : '')).join(' | ');
}

const session = createFrameTestSession({
  onProgress(suites) {
    latestSuites = suites;
  },
});

function openPage(pagePath) {
  console.info(new URL(pagePath, server.resolvedUrls.local[0]).href);
  if (!values['no-open']) {
    server.config.server.open = pagePath;
    server.openBrowser();
  }
}

function interrupt() {
  interrupted = true;
  clearInterval(progressTimer);
  session.cancel(new Error('Frame tests interrupted.'));
}

process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);

try {
  server = await createServer({
    root: webRoot,
    configFile: path.join(webRoot, 'vite.config.js'),
    plugins: [session.plugin],
    server: { port: 8080, strictPort: false, hmr: false, open: false },
  });
  await server.listen();
  if (interrupted) { throw new Error('Frame tests interrupted.'); }

  const params = new URLSearchParams({ run: session.run });

  if (values.max != null) { params.set('max', values.max); }
  for (const page of frameTestPages) {
    openPage(`${page.path}?${params}`);
  }

  console.info('Waiting for all three frame tests. Press Ctrl+C to cancel.');
  progressTimer = setInterval(() => {
    console.info(formatSuites(latestSuites));
  }, progressIntervalMs);
  process.exitCode = await session.result;
  clearInterval(progressTimer);
  console.info(formatSuites(latestSuites));
  console.info(`Frame tests finished with exit code ${process.exitCode}. Results remain in the browser.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = interrupted ? 130 : 1;
} finally {
  clearInterval(progressTimer);
  session.cancel(new Error('Frame test session closed.'));
  await server?.close();
  process.removeListener('SIGINT', interrupt);
  process.removeListener('SIGTERM', interrupt);
}
