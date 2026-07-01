import { CliError } from '../client.js';
import { exitCodeFromApiCode } from '../exitCode.js';

const TTL_ERROR = '--ttl must be a positive integer number of minutes';

export function parseTtlSeconds(raw: string | undefined): number {
  const input = raw ?? '60';
  const minutes = Number(input);
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new CliError(
      { code: 'bad_request', message: TTL_ERROR },
      exitCodeFromApiCode('bad_request'),
    );
  }
  return minutes * 60;
}
