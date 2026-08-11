import { describe, expect, it } from 'vitest';
import { readGitHubRepositoryIdentity } from './productReset.js';

const repository = process.env['GITHUB_REPOSITORY']?.trim();
const token = process.env['GITHUB_TOKEN']?.trim();
const [owner, name] = repository?.split('/') ?? [];
const configured = owner && name && token
  ? {
      locator: { provider: 'github' as const, owner, name },
      credentials: { token },
    }
  : null;

describe.skipIf(configured === null)('GitHub Product Reset integration', () => {
  it('reads the canonical identity for a configured repository', async () => {
    const result = await readGitHubRepositoryIdentity(configured!);

    expect(result).toMatchObject({
      provider: 'github',
      owner,
      name,
      fullName: `${owner}/${name}`,
      webUrl: `https://github.com/${owner}/${name}`,
    });
    expect(result.repositoryId).toEqual(expect.any(String));
    expect(result.defaultBranch).toEqual(expect.any(String));
  });
});
