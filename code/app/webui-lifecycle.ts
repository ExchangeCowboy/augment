import type { Config } from './config.ts';
import type { WebUIOptions, WebUI } from './webui/server.ts';

/** The only web runtime import boundary. Disabled means no module evaluation. */
export async function maybeStartWebUI(options: WebUIOptions & {config:Config}, loader = () => import('./webui/server.ts')):Promise<WebUI|undefined> {
 if(options.config.webui===false)return undefined;
 return (await loader()).startWebUI(options);
}
