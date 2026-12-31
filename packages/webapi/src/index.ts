/** webapi entry point. Bun serves the default export's `fetch`; `start.ts` does the work. */
import { startWebapi } from "./start";

const server = await startWebapi();

console.log(`webapi listening on http://${server.hostname}:${server.port}`);

export default server;
