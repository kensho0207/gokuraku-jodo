(()=>{
const home=document.querySelector('#home'), film=document.querySelector('#givingFilm'),reduce=matchMedia('(prefers-reduced-motion: reduce)');
const stops=[[55,45,49],[99,59,31],[32,48,79],[63,32,50],[24,62,58],[65,43,29],[30,25,39]];
let raf=0,visible=false,manual=null;
film.defaultMuted=true;film.muted=true;film.playsInline=true;film.controls=false;
function icon(){film.setAttribute('aria-pressed',String(!film.paused))}
function start(){if(film.error)film.load();film.play().catch(icon)}
function play(){
 const on=visible&&!document.hidden&&!document.body.classList.contains('in-view')&&(manual??!reduce.matches);
 if(on)start();else film.pause();
}
function act(){manual=film.paused;if(manual)start();else film.pause()}
film.onclick=act;film.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act()}};
film.onplaying=film.onpause=icon;icon();
new MutationObserver(icon).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
new IntersectionObserver(([e])=>{visible=e.isIntersecting;play()}).observe(film);
new MutationObserver(play).observe(document.body,{attributes:true,attributeFilter:['class']});
document.addEventListener('visibilitychange',play);
function paint(){
 raf=0;
 let y=scrollY,mid=Math.max(1,film.getBoundingClientRect().top+y+film.offsetHeight/2-innerHeight/2);
 let end=Math.max(mid+1,home.offsetHeight-innerHeight);
 let p=reduce.matches?0:Math.max(0,Math.min(6,y<=mid?y/mid:1+5*(y-mid)/(end-mid)));
 let i=Math.min(5,Math.floor(p)),mix=stops[i].map((v,j)=>Math.round(v+(p-i)*(stops[i+1][j]-v)));
 home.style.setProperty('--glow','rgb('+mix.join(',')+')');
 home.style.setProperty('--shade','rgb('+mix.map(v=>Math.round(v*.52)).join(',')+')');
}
function queue(){if(!raf)raf=requestAnimationFrame(paint)}
addEventListener('scroll',queue,{passive:true});addEventListener('resize',queue);new ResizeObserver(queue).observe(home);reduce.addEventListener('change',()=>{queue();play()});paint();
})();
function labelFilm(){
 const ja=document.documentElement.lang==='ja';
 document.querySelector('#filmNote').textContent=ja?'着用イメージ（AI生成）':'Lookbook · AI-generated';
 document.querySelector('#givingFilm').setAttribute('aria-label',ja?'極楽浄土 パーカー着用イメージ':'GRJD hoodie lookbook');
}
new MutationObserver(labelFilm).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});labelFilm();
(()=>{
const sound=document.getElementById('soundLook'),v=document.getElementById('givingFilm');
function label(){sound.textContent=(document.documentElement.lang==='ja'?'音声 ':'Sound ')+(v.muted?'ON':'OFF')}
sound.onclick=()=>{v.muted=!v.muted;if(!v.muted&&v.paused)v.click();label()};
new MutationObserver(label).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});label();
})();
