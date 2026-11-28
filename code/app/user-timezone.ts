/** Owner location is a confirmed setting, independent of editable identity prose. */
export type UserTimezone={zip:string;timezone:string;confirmed:true};
export function validZip(value:unknown):string {
 if(typeof value!=="string"||!/^\d{5}$/.test(value))throw Error("Ask for a five-digit US ZIP string, preserving leading zeros.");
 return value;
}
export function validZone(value:unknown):string {
 if(typeof value!=="string"||!/^[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+)+$/.test(value))throw Error("Use a confirmed IANA timezone such as America/Chicago, not a fixed offset.");
 try{new Intl.DateTimeFormat("en-US",{timeZone:value}).format();}catch{throw Error("Unknown IANA timezone; ask the user to clarify.");}
 return value;
}
export function userTimezone(value:unknown):UserTimezone|undefined {
 if(value===undefined)return;
 if(!value||typeof value!=="object"||Array.isArray(value))throw Error("user_timezone must contain only a confirmed ZIP/timezone pairing.");
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(k=>!["zip","timezone","confirmed"].includes(k))||v.confirmed!==true)throw Error("Ask the user to explicitly confirm the ZIP/timezone pairing before saving; do not guess ambiguous or unresolved codes.");
 return {zip:validZip(v.zip),timezone:validZone(v.timezone),confirmed:true};
}
