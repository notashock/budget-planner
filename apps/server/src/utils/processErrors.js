/**
 * Last-resort handlers. A rejected promise nobody waited for is logged. After an
 * uncaught exception the process may be half broken, so it logs and exits, and
 * Docker or Vercel starts a fresh one.
 */
export function installProcessErrorHandlers(proc = process, log = console) {
  proc.on('unhandledRejection', (reason) => {
    log.error('Unhandled rejection:', reason?.stack || reason);
  });
  proc.on('uncaughtException', (err) => {
    log.error('Uncaught exception, stopping:', err?.stack || err);
    proc.exit(1);
  });
}
