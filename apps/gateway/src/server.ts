import assets from "virtual:assets";
import { ConfigError } from "./config";
import { startServer, unlockServer } from "./selfhost";

const [command, ...rest] = process.argv.slice(2);
try {
  if (rest.length || (command !== undefined && command !== "unlock")) {
    console.error("Usage: [unlock]\n  (no command)  start the gateway\n  unlock        lift the lockout after too many wrong passwords");
    process.exit(2);
  }
  if (command === "unlock") {
    const had = await unlockServer(process.env);
    console.log(had ? "Sign-in is unlocked. You can try your password again." : "There were no wrong passwords to clear.");
    process.exit(0);
  }
  const s = await startServer(process.env, assets);
  console.log(`nikothine gateway listening on port ${s.port} for ${s.config.origin}`);
  console.log(`Data: ${s.file}`);
  let stopping = false;
  for (const sig of ["SIGINT", "SIGTERM"])
    process.on(sig, () => {
      if (stopping) return;
      stopping = true;
      void s.stop().then(() => process.exit(0));
    });
} catch (e) {
  console.error(`gateway: ${e instanceof ConfigError ? `${e.message}${e.problem ? ` ${e.problem.fix}` : ""}` : (e as Error).message}`);
  process.exit(1);
}
