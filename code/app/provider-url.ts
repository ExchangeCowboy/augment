import {isIP} from 'node:net';

/** Synchronous runtime policy: private literals and conventional private DNS names. */
export function providerURL(value:string):URL {
 const url=new URL(value);
 const host=url.hostname.toLowerCase().replace(/^\[|\]$/g,'');
 const ip=isIP(host);
 const octets=host.split('.').map(Number);
 const privateHost=host==='localhost'||host==='::1'||(ip===4&&(octets[0]===127||octets[0]===10||(octets[0]===172&&octets[1]>=16&&octets[1]<=31)||(octets[0]===192&&octets[1]===168)||(octets[0]===169&&octets[1]===254)))||(ip===6&&(/^(fc|fd)/.test(host)||/^fe[89ab]/.test(host)))||(!ip&&(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(host)||/\.(lan|local|home|internal|home\.arpa)$/.test(host)));
 if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||(url.protocol==='http:'&&privateHost)))throw new Error('Use HTTPS or a local/LAN HTTP URL, without credentials, query or fragment.');
 return url;
}
