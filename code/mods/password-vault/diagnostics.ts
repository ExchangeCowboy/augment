export type VaultReason='INVALID_ARGUMENTS'|'PRIVATE_ENTRY_UNAVAILABLE'|'CANCELLED'|'REMOTE_MANAGEMENT_NOT_AUTHORIZED';
const messages:Record<VaultReason,string>={
 INVALID_ARGUMENTS:'Invalid vault arguments. Correct the named field using the advertised syntax; never put credentials in arguments or chat.',
 PRIVATE_ENTRY_UNAVAILABLE:'Private entry requires a supported interactive owner terminal with a usable controlling terminal. WebUI entry is unavailable; never put credentials in chat.',
 CANCELLED:'Private password entry cancelled; nothing saved.',
 REMOTE_MANAGEMENT_NOT_AUTHORIZED:'The authenticated receiving agent does not authorize this remote-management operation. Ask its owner to review the existing management policy; do not change permissions or retry automatically.',
};
/** Known classified boundary; preserve the aggregate operation outcome across later requests. */
export class VaultDiagnostic extends Error{
 readonly code:VaultReason;
 readonly outcome:'not_applied'|'unknown';
 constructor(code:VaultReason,outcome:'not_applied'|'unknown'='not_applied'){super(messages[code]+(outcome==='unknown'?' The change may have applied, but confirmation failed. Inspect recipient state before retrying; do not replay automatically.':''));this.code=code;this.outcome=outcome;}
}
export function diagnosticResult(error:unknown){return error instanceof VaultDiagnostic?{ok:false as const,data:{code:error.code,outcome:error.outcome},error:error.message}:undefined;}
