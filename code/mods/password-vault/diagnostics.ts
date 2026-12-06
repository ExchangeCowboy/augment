export type VaultReason='INVALID_ARGUMENTS'|'PRIVATE_ENTRY_UNAVAILABLE'|'CANCELLED'|'REMOTE_MANAGEMENT_NOT_AUTHORIZED';
const messages:Record<VaultReason,string>={
 INVALID_ARGUMENTS:'Invalid vault arguments. Correct the named field using the advertised syntax; never put credentials in arguments or chat.',
 PRIVATE_ENTRY_UNAVAILABLE:'Private entry requires a supported interactive owner terminal with a usable controlling terminal. WebUI entry is unavailable; never put credentials in chat.',
 CANCELLED:'Private password entry cancelled; nothing saved.',
 REMOTE_MANAGEMENT_NOT_AUTHORIZED:'The authenticated receiving agent does not authorize this remote-management operation. Ask its owner to review the existing management policy; do not change permissions or retry automatically.',
};
/** Only known pre-effect boundaries may construct this error. Never wrap arbitrary I/O. */
export class VaultDiagnostic extends Error{
 readonly code:VaultReason;
 constructor(code:VaultReason){super(messages[code]);this.code=code;}
}
export function diagnosticResult(error:unknown){return error instanceof VaultDiagnostic?{ok:false as const,data:{code:error.code,outcome:'not_applied'},error:error.message}:undefined;}
