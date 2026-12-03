import { listInputFiles } from './input-sources.js';
import { sendJson } from './utils.js';

export function registerGE2LottieInputRoutes(server, rootDir) {
  server.middlewares.use('/api/ge2lottie/list-input', async (_req, res) => {
    try {
      sendJson(res, { files: await listInputFiles(rootDir, 'ge-from-lottie') });
    } catch (err) {
      sendJson(res, { error: err.message }, 500);
    }
  });
}
