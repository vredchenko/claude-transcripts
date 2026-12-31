/**
 * `claude-transcripts serve` — the webapi, web UI and docs as one process, out of this
 * binary (ADR 0040). With `storage: "server"` it replaces the app container only: CouchDB
 * and the rest are wherever the environment says, which on an installed instance is its
 * own stack. With `folder` it is everything.
 *
 *   claude-transcripts serve [--port N] [--host ADDR] [--storage server|folder]
 *
 * The webapi is imported on use. Every other command, the hook above all, starts in the
 * same process image and must not pay for a server it doesn't run.
 */
import { existsSync, readFileSync } from "node:fs";
import { type AppConfigFile, resolveStorage } from "@claude-transcripts/shared";
import { loadAppConfig } from "../lib/app-config";
import { parseFlags, strOpt } from "../lib/args";
import { EMBEDDED_DOCS, EMBEDDED_WEBUI } from "../lib/embedded-site";
import { type EnvMap, parseEnv } from "../lib/instance-env";
import { installPaths } from "../lib/paths";
import { runningFromSource } from "../lib/version";

const nonEmpty = <T extends object>(files: T): T | undefined =>
  Object.keys(files).length ? files : undefined;

/**
 * What the server runs on: the instance's own env if this machine has one, then this
 * process's environment, then the flags. Unlike other commands this never creates an
 * instance env, so `serve` can run against stores that `install` didn't set up.
 */
export function serveEnv(
  instance: EnvMap,
  processEnv: Record<string, string | undefined>,
  flags: { port?: string; host?: string } = {},
): Record<string, string | undefined> {
  return {
    ...instance,
    ...processEnv,
    ...(flags.port ? { WEBAPI_PORT: flags.port } : {}),
    ...(flags.host ? { WEBAPI_HOST: flags.host } : {}),
  };
}

/** Can we listen there? Asked before anything touches the stores. */
function portProblem(hostname: string, port: number): string | null {
  try {
    Bun.listen({ hostname, port, socket: { data() {} } }).stop(true);
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

export async function runServe(argv: string[]): Promise<number> {
  const { options } = parseFlags(argv);
  const { instanceEnv, historyDir } = installPaths();
  const instance = existsSync(instanceEnv) ? parseEnv(readFileSync(instanceEnv, "utf8")) : {};
  const env = serveEnv(instance, process.env, {
    port: strOpt(options, "port"),
    host: strOpt(options, "host"),
  });
  // This binary is the CLI the webapi offers for download and runs to finish sessions
  // that never ended. From a checkout, `process.execPath` is Bun and the webapi finds the
  // workspace's CLI by itself.
  if (!runningFromSource()) env.CT_CLI_BIN ||= process.execPath;

  env.CT_DATA_DIR ||= historyDir;
  const app = loadAppConfig();
  const storage = strOpt(options, "storage") ?? app.storage;
  try {
    app.storage = resolveStorage({ storage: storage as AppConfigFile["storage"] });
  } catch (err) {
    console.error(`serve: ${(err as Error).message}`);
    return 1;
  }

  const hostname = env.WEBAPI_HOST || "127.0.0.1";
  const port = Number(env.WEBAPI_PORT || 7650);
  // First, because starting runs migrations: a second server must fail before it does.
  const problem = portProblem(hostname, port);
  if (problem) {
    console.error(`serve: can't listen on ${hostname}:${port} (${problem}).`);
    console.error(
      "  If the app container is running, stop it with `docker stop claude-transcripts-app`,",
    );
    console.error("  or pick another port with `--port`.");
    return 1;
  }

  const { startWebapi } = await import("@claude-transcripts/webapi/start");
  const embedded = { webui: nonEmpty(EMBEDDED_WEBUI), docs: nonEmpty(EMBEDDED_DOCS) };
  let started: Awaited<ReturnType<typeof startWebapi>>;
  try {
    started = await startWebapi({
      app,
      env: { ...env, WEBAPI_HOST: hostname, WEBAPI_PORT: String(port) },
      embedded,
    });
  } catch (err) {
    // A history folder that is in use or can't be written.
    console.error(`serve: ${(err as Error).message}`);
    return 1;
  }
  const server = Bun.serve(started);

  const base = `http://${hostname.includes(":") ? `[${hostname}]` : hostname}:${port}`;
  const hasUi = Boolean(env.CT_STATIC_DIR || embedded.webui);
  console.log(`serve: listening on ${base}`);
  console.log(
    hasUi ? `  UI       ${base}/app` : "  UI       not in this build (release binaries have it)",
  );
  console.log(`  API      ${base}/api/docs`);
  if (app.storage === "folder") console.log(`  History  ${env.CT_DATA_DIR}`);

  // The dispatcher exits the process when a runner returns, so this one returns only
  // when it is told to stop.
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  // Requests in flight get to finish, but an open change feed must not hold the exit.
  await Promise.race([server.stop(), Bun.sleep(3000)]);
  return 0;
}
