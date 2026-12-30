import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../script.js', import.meta.url), 'utf8');
const errorClass = source.slice(source.indexOf('class GitHubRequestError'), source.indexOf('function createGitHubAccessId'));
const resolver = source.slice(source.indexOf('function decodeGitHubPathSegments'), source.indexOf('function showGitHubAccessToast'));
const api = 'https://api.github.com/repos/example/notes';
const sha = 'a'.repeat(40);

function mockImport(suffix, validRef, status = 422) {
  const requests = [];
  const { GitHubRequestError, parseGitHubImportUrl, resolveGitHubLocation } = vm.runInNewContext(
    `${errorClass}\n${resolver}\n({ GitHubRequestError, parseGitHubImportUrl, resolveGitHubLocation })`,
    {
      URL,
      async fetchGitHubJson(url) {
        requests.push(url);
        if (url === api) return { default_branch: 'main' };
        if (url === `${api}/commits/${validRef}`) return { sha };
        throw new GitHubRequestError(status);
      }
    }
  );
  const parsed = parseGitHubImportUrl(`https://github.com/example/notes${suffix}`);
  return { requests, result: resolveGitHubLocation(parsed) };
}

test('folder import retries a shorter ref after 422', async () => {
  const { requests, result } = mockImport('/tree/main/wiki', 'main');
  const location = await result;
  assert.equal(location.refName, 'main');
  assert.equal(location.basePath, 'wiki');
  assert.equal(location.commitSha, sha);
  assert.deepEqual(requests, [api, `${api}/commits/main%2Fwiki`, `${api}/commits/main`]);
});

test('nested file preserves a slash in the ref and decodes spaces in the path', async () => {
  const { requests, result } = mockImport('/blob/topic/docs/User%20Guide/First%20Steps.md', 'topic%2Fdocs');
  const location = await result;
  assert.equal(location.refName, 'topic/docs');
  assert.equal(location.filePath, 'User Guide/First Steps.md');
  assert.deepEqual(requests, [api, `${api}/commits/topic%2Fdocs%2FUser%20Guide`, `${api}/commits/topic%2Fdocs`]);
});

test('404 still falls back to a shorter ref', async () => {
  const { result } = mockImport('/blob/main/wiki/FAQ.md', 'main', 404);
  assert.equal((await result).filePath, 'wiki/FAQ.md');
});

test('an unknown ref exhausts candidates without using the default branch', async () => {
  const { result } = mockImport('/tree/missing/wiki', 'main');
  await assert.rejects(result, /No matching branch/);
});

test('permission errors stop ref resolution immediately', async () => {
  const { requests, result } = mockImport('/tree/main/wiki', 'main', 403);
  await assert.rejects(result, { status: 403 });
  assert.deepEqual(requests, [api, `${api}/commits/main%2Fwiki`]);
});

test('repository URLs use the default branch directly', async () => {
  const { requests, result } = mockImport('', 'main');
  assert.equal((await result).refName, 'main');
  assert.deepEqual(requests, [api, `${api}/commits/main`]);
});
