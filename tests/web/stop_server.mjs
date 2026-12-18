/** Wait until a test server releases its SQLite files. Windows rejects unlink while the process still holds them. */

export function stopServer(child) {
  return new Promise(resolve => {
    if (!child || child.exitCode != null || child.signalCode != null) {
      resolve();
      return;
    }
    const finish = () => resolve();
    child.once("exit", finish);
    child.kill();
    setTimeout(() => {
      if (child.exitCode == null && child.signalCode == null) child.kill("SIGKILL");
    }, 2000);
  });
}
