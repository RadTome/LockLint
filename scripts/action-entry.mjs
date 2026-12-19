import { runAction } from '../packages/cli/src/action.ts';

const { exitCode } = await runAction();
process.exitCode = exitCode;
