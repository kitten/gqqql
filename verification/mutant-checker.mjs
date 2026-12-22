// @ref LLP 0022#model-runner
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { runChecker } = await import('@0no-co/graphql-tla/checker');
  process.once('message', async ({ args, options }) => {
    process.send(await runChecker(args, options));
    process.disconnect();
  });
}

export function runMutantChecker(args, options, timeout = 300_000) {
  return new Promise((resolve, reject) => {
    const group = process.platform !== 'win32';
    const child = fork(fileURLToPath(import.meta.url), [], { detached: group, execArgv: [] });
    let result;
    const timer = setTimeout(() => {
      reject(new Error(`${args.at(-1)}: isolated checker timed out after ${timeout}ms`));
      if (group) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') child.kill('SIGKILL');
        }
      } else {
        child.kill('SIGKILL');
      }
    }, timeout);
    child.once('message', message => { result = message; });
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timer);
      if (code === 0 && result) resolve(result);
      else reject(new Error(`${args.at(-1)}: isolated checker exited without a result`));
    });
    child.send({ args, options });
  });
}
