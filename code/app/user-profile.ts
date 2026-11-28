export const USER_PROFILE_CHARACTER_LIMIT=4000;
export function validateUserProfile(content:string):number{const characters=Array.from(content).length;if(!content.trim())throw Error('user.md must contain nonempty Markdown.');if(characters>=USER_PROFILE_CHARACTER_LIMIT)throw Error('user.md must stay under 4,000 characters.');return characters;}
