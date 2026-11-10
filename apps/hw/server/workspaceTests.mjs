import { mkdir, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomBytes } from 'crypto';
import { runTests, findPomRoots, warmMavenCache } from '../../../shared/server/tests/testRunner.mjs';
import { runGit } from './git.mjs';

// Student code only ever runs in the shared Docker sandbox, which has no
// network; the Maven cache it reads is filled from the (trusted) template.
export function makeTestRunner({ templateUrl }) {
  const warmed = new Map(); // `${org}/${templateRepo}` -> Promise

  function warmTemplate(org, templateRepo) {
    const key = `${org}/${templateRepo}`;
    if (!warmed.has(key)) {
      warmed.set(key, (async () => {
        const dir = join(tmpdir(), `hw_template_${Date.now()}_${randomBytes(4).toString('hex')}`);
        try {
          await mkdir(dir, { recursive: true });
          await runGit(['clone', '--quiet', '--depth', '1', templateUrl(org, templateRepo, { auth: true }), dir], { timeout: 120_000 });
          await warmMavenCache(dir);
        } catch (err) {
          warmed.delete(key);
          console.error(`warm ${key}: ${err.message.split('\n')[0]}`);
        } finally {
          await rm(dir, { recursive: true, force: true }).catch(() => {});
        }
      })());
    }
    return warmed.get(key);
  }

  return async (dir, { org, templateRepo }) => {
    if (templateRepo && findPomRoots(dir).length > 0) await warmTemplate(org, templateRepo);
    return runTests(dir);
  };
}
