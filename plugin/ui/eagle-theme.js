/* Eagle theme adapter: host event + Auto/system changes; no scheduler or data access. */
(function(){'use strict';
const root=document.documentElement;
const media=typeof window.matchMedia==='function'?window.matchMedia('(prefers-color-scheme: dark)'):null;
let hostTheme='';
function current(){try{if(typeof eagle!=='undefined'&&eagle.app&&eagle.app.theme)return eagle.app.theme;}catch(_){}return new URLSearchParams(window.location.search).get('theme')||'Auto';}
function resolve(value){const name=String(value||'Auto').toUpperCase();if(name==='LIGHT'||name==='LIGHTGRAY')return 'light';if(['DARK','GRAY','BLUE','PURPLE'].includes(name))return 'dark';try{const dark=eagle.app.isDarkColors();if(typeof dark==='boolean')return dark?'dark':'light';}catch(_){}return media&&media.matches?'dark':'light';}
function apply(value){hostTheme=typeof value==='string'?value:current();const theme=resolve(hostTheme);root.dataset.theme=theme;root.style.colorScheme=theme;const meta=document.querySelector('meta[name="color-scheme"]');if(meta)meta.content=theme;}
apply(current());
try{if(typeof eagle!=='undefined'&&typeof eagle.onThemeChanged==='function')eagle.onThemeChanged(apply);}catch(_){}
if(media){const update=()=>{if(String(hostTheme).toUpperCase()==='AUTO')apply(current());};if(media.addEventListener)media.addEventListener('change',update);else if(media.addListener)media.addListener(update);}
window.addEventListener('focus',()=>apply(current()));document.addEventListener('visibilitychange',()=>{if(!document.hidden)apply(current());});
})();
