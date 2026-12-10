import { randomUUID } from 'node:crypto';

export const frameTestPages = [
  { title: 'Lottie → GE', path: '/auto-frame-test' },
  { title: 'GE → Lottie', path: '/ge-lottie-auto-frame-test' },
  { title: 'GE → IR → GE', path: '/ge-auto-frame-test' },
];

const statuses = new Set(['loading', 'running', 'completed', 'error']);
const counts = ['total', 'passed', 'failed', 'skipped'];

export function getFrameTestExitCode(suites) {
  if (!Array.isArray(suites) || suites.length > frameTestPages.length || suites.some(suite =>
    suite == null || !statuses.has(suite.status) ||
    counts.some(key => !Number.isInteger(suite[key]) || suite[key] < 0))) {
    throw new Error('Invalid frame test progress.');
  }
  if (suites.length !== frameTestPages.length || suites.some(suite => !['completed', 'error'].includes(suite.status))) {
    return null;
  }

  return suites.every(suite => suite.status === 'completed' && suite.total > 0 &&
    suite.passed === suite.total && suite.failed === 0 && suite.skipped === 0) ? 0 : 1;
}

export function createFrameTestSession({ onProgress = () => undefined, timeout = 240000 } = {}) {
  const run = randomUUID();
  const endpoint = `/__frame-tests/${run}`;
  const suites = frameTestPages.map(() => ({ status: 'loading', total: 0, passed: 0, failed: 0, skipped: 0 }));
  const timers = [];
  let settled = false;
  let resolveResult;
  let rejectResult;
  const result = new Promise((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  // Startup errors can occur before the caller begins awaiting browser results.
  void result.catch(() => undefined);

  function cancel(error) {
    if (settled) { return; }
    settled = true;
    timers.forEach(clearTimeout);
    rejectResult(error);
  }

  function resetTimeout(index) {
    clearTimeout(timers[index]);
    timers[index] = setTimeout(() => updateProgress(index, {
      ...suites[index], status: 'error', error: 'Frame test page stopped reporting progress.',
    }), timeout);
  }

  function updateProgress(index, progress) {
    if (settled || ['completed', 'error'].includes(suites[index].status)) { return; }
    if (JSON.stringify(suites[index]) === JSON.stringify(progress)) { return; }
    suites[index] = progress;
    if (['completed', 'error'].includes(progress.status)) {
      clearTimeout(timers[index]);
    } else {
      resetTimeout(index);
    }
    onProgress([...suites]);
    const exitCode = getFrameTestExitCode(suites);

    if (exitCode !== null) {
      settled = true;
      timers.forEach(clearTimeout);
      resolveResult(exitCode);
    }
  }

  frameTestPages.forEach((_, index) => resetTimeout(index));

  async function middleware(request, response, next) {
    if (request.url !== endpoint) { next(); return; }
    if (request.method !== 'POST') { response.writeHead(405).end(); return; }

    try {
      let body = '';

      for await (const chunk of request) {
        body += chunk.toString();
        if (body.length > 16384) { response.writeHead(413).end(); return; }
      }
      const update = JSON.parse(body);
      const index = frameTestPages.findIndex(page => page.path === update.suite);

      if (index === -1) { throw new Error('Unknown frame test page.'); }
      getFrameTestExitCode([update.progress]);

      response.writeHead(204).end();
      updateProgress(index, update.progress);
    } catch (error) {
      response.writeHead(400).end(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    run, result, cancel, middleware,
    plugin: {
      name: 'frame-test-session',
      configureServer(server) {
        server.middlewares.use(middleware);
      },
    },
  };
}
