import { InvalidActionResponse } from './protocol.ts';

export type ProviderFailureKind = 'timeout' | 'network' | 'invalid-response' | 'http' | 'cancelled' | 'rejected' | 'repetition' | 'response-limit';
/** Closed public categories: never project exception text or provider payloads. */
export class ProviderFailure extends Error {
  readonly kind:ProviderFailureKind;
  readonly httpStatus?:number;
  constructor(kind: ProviderFailureKind, httpStatus?: number) {
    super(kind === 'response-limit' ? 'Provider response exceeded the bounded answer, reasoning or transport size limit; generation was stopped before action execution.' : kind === 'repetition' ? 'Provider generated excessive repetitive output; generation was stopped before action execution.' : kind === 'timeout' ? 'Provider request timed out.' : kind === 'network' ? 'Provider connection failed.' : kind === 'cancelled' ? 'Provider request interrupted.' : kind === 'rejected' ? 'Provider rejected the model request.' : kind === 'http' ? `Provider HTTP ${httpStatus}.` : 'Provider returned an invalid or incomplete response.');
    this.kind=kind;this.httpStatus=httpStatus;
  }
}
export function transportFailure(error: unknown, signal?: AbortSignal): ProviderFailure {
  if(signal?.aborted)return new ProviderFailure(signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled');
  const value=error as {name?:string;code?:string;cause?:{code?:string}};
  return new ProviderFailure(value?.name==='TimeoutError'||['UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(value?.code??value?.cause?.code??'')?'timeout':'network');
}
export function turnFailureMessage(error: unknown): string {
  const cause=error instanceof ProviderFailure ? error.message : error instanceof InvalidActionResponse ? 'Provider returned an invalid action response.' : 'Turn failed for an unexpected local or provider error.';
  return `${cause} Completed actions are not undone; effects may be incomplete. Inspect conversation and affected state before retrying. No automatic replay occurred.`;
}
