import { Command } from 'commander';
import os from 'os';
import type { Config } from './client.js';
import { registerList } from './commands/list.js';
import { registerNext } from './commands/next.js';
import { registerShow } from './commands/show.js';
import { registerContext } from './commands/context.js';
import { registerClaim } from './commands/claim.js';
import { registerRelease } from './commands/release.js';
import { registerMove } from './commands/move.js';
import { registerDone } from './commands/done.js';
import { registerComment } from './commands/comment.js';
import { registerChecklist } from './commands/checklist.js';
import { registerAttach } from './commands/attach.js';
import { registerRun } from './commands/run.js';
import { registerRunEvidence } from './commands/runEvidence.js';
import { registerWatch } from './commands/watch.js';
import { registerInit } from './commands/init.js';
import { registerVerify } from './commands/verify.js';

const program = new Command();

program
  .name('agentboard')
  .description('AgentBoard CLI — headless agentic task orchestrator')
  .version('0.1.0')
  .option('--url <url>', 'Server URL', process.env.AGENTBOARD_URL ?? 'http://localhost:4000')
  .option('--token <token>', 'API token', process.env.AGENTBOARD_TOKEN)
  .option('--worker <name>', 'Worker identity', process.env.AGENTBOARD_WORKER ?? os.userInfo().username)
  .option('--project <id-or-slug>', 'Project id or slug', process.env.AGENTBOARD_PROJECT)
  .option('--json', 'Machine-readable JSON output');

function getConfig(): Config {
  const opts = program.opts<{
    url: string;
    token?: string;
    worker: string;
    project?: string;
    json?: boolean;
  }>();
  return {
    url: opts.url,
    token: opts.token,
    worker: opts.worker,
    project: opts.project,
    json: opts.json ?? false,
  };
}

registerList(program, getConfig);
registerNext(program, getConfig);
registerShow(program, getConfig);
registerContext(program, getConfig);
registerClaim(program, getConfig);
registerRelease(program, getConfig);
registerMove(program, getConfig);
registerDone(program, getConfig);
registerComment(program, getConfig);
registerChecklist(program, getConfig);
registerAttach(program, getConfig);
registerRun(program, getConfig);
registerRunEvidence(program, getConfig);
registerWatch(program, getConfig);
registerInit(program);
registerVerify(program, getConfig);

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(`Fatal: ${String(err)}\n`);
  process.exitCode = 1;
});
