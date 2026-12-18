'use strict';
const form=document.querySelector('form'),statusLine=document.querySelector('#status');
chrome.storage.local.get('mode').then(({mode='click'})=>{form.elements.mode.value=mode;});
form.onchange=async()=>{
  await chrome.storage.local.set({mode:form.elements.mode.value});
  statusLine.textContent='Saved';
};
document.querySelector('#clear').onclick=async()=>{
  const result=await chrome.runtime.sendMessage({type:'clear'});
  statusLine.textContent=result?.ok?'Cleared':'Unable to clear';
};
