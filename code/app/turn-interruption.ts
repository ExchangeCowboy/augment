export class TurnInterrupted extends Error {
  constructor(){super('Turn interrupted. Completed actions are not undone; completed tool results remain in context.');}
}
export function checkTurn(signal?:AbortSignal){if(signal?.aborted)throw new TurnInterrupted();}
