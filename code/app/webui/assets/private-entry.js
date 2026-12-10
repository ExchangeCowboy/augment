'use strict';
window.AugmentPrivateEntry={init(api){
 const dialog=document.getElementById('private-entry-dialog'),form=document.getElementById('private-entry-form'),username=document.getElementById('private-username'),password=document.getElementById('private-password'),confirmation=document.getElementById('private-confirmation'),save=document.getElementById('private-save'),cancel=document.getElementById('private-cancel'),error=document.getElementById('private-error');
 let current=null,origin=null,sending=false;
 const clear=()=>{username.value='';password.value='';confirmation.value='';};
 function close(){clear();const wasOpen=dialog.open;current=null;if(wasOpen)dialog.close();if(wasOpen&&origin?.isConnected)origin.focus({preventScroll:true});origin=null;}
 function show(session,prompt){
  if(!prompt){close();return;}
  if(current?.session===session&&current.id===prompt.id)return;
  close();origin=document.activeElement;current={session,...prompt};error.textContent='';
  document.getElementById('private-heading').textContent=prompt.kind==='credentials'?'Vault · Private entry':prompt.title;
  document.getElementById('private-target').textContent=prompt.title+' · '+prompt.target;
  const credentials=prompt.kind==='credentials';document.getElementById('private-credentials').hidden=!credentials;document.getElementById('private-confirm').hidden=credentials;
  username.required=password.required=credentials;confirmation.required=!credentials;save.textContent=credentials?'Save login':'Confirm reset';save.disabled=cancel.disabled=false;
  dialog.showModal();(credentials?username:confirmation).focus();
 }
 async function answer(cancelled){
  if(!current||sending)return;
  const prompt=current;let value=cancelled?{id:prompt.id,cancel:true}:prompt.kind==='credentials'?{id:prompt.id,username:username.value,password:password.value}:{id:prompt.id,confirm:confirmation.value};
  clear();sending=true;save.disabled=cancel.disabled=true;error.textContent='';
  try{await api('/api/sessions/'+prompt.session+'/private-entry',value);if(current===prompt)close();}
  catch{if(current===prompt)error.textContent='Private entry was not confirmed. Fields were cleared. Check the current prompt before entering again.';}
  finally{value=null;sending=false;save.disabled=cancel.disabled=false;}
 }
 form.onsubmit=event=>{event.preventDefault();void answer(false);};cancel.onclick=()=>answer(true);
 document.getElementById('private-update')?.addEventListener('click',()=>{if(sending)return;clear();dialog.close();document.getElementById('message')?.focus({preventScroll:true});});
 dialog.addEventListener('cancel',event=>{event.preventDefault();void answer(true);});
 dialog.addEventListener('close',clear);addEventListener('pagehide',close);
 return {show,close};
}};
