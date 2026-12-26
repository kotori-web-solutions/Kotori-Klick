import { appUrl, watchState } from './transport.js';
const canvas = document.querySelector('#canvas');
const ctx = canvas.getContext('2d', { alpha: false });
const statusEl = document.querySelector('#status');
const emptyEl = document.querySelector('#empty');
const roundEl = document.querySelector('#round');
const progressEl = document.querySelector('#progress');
const timeEl = document.querySelector('#time');
let state = null, image = null, loadedId = null, serverOffset = 0, mesh = [], meshSeed = '', connected = false;
const tiny = document.createElement('canvas');
const tinyContext = tiny.getContext('2d');
const mediaUrl = item => appUrl(item?.file ? `media/${item.id}` : `demo/${item?.id}.svg`);

function hash(str) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; }
function rng(seed) { let s = hash(seed) || 1; return () => { s += 0x6D2B79F5; let t = Math.imul(s ^ s >>> 15, 1 | s); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function makeMesh(seed) {
  const rand = rng(seed); const cols = 13, rows = 9; const points = [];
  for (let y = 0; y <= rows; y++) { const row = []; for (let x = 0; x <= cols; x++) row.push([(x + (x && x < cols ? (rand()-.5)*.7 : 0))/cols,(y + (y && y < rows ? (rand()-.5)*.7 : 0))/rows]); points.push(row); }
  const cells=[]; for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){const a=points[y][x],b=points[y][x+1],c=points[y+1][x],d=points[y+1][x+1]; if(rand()<.5)cells.push([a,b,c],[b,c,d]);else cells.push([a,b,d],[a,c,d]);}
  for(let i=cells.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[cells[i],cells[j]]=[cells[j],cells[i]];} return cells;
}
function imageFor(item) {
  if (!item) { image=null; loadedId=null; return; }
  if (item.id===loadedId) return;
  loadedId=item.id; image=null;
  const next=new Image(); next.onload=()=>{if(loadedId===item.id)image=next;}; next.onerror=()=>{if(loadedId===item.id){emptyEl.style.display='grid';emptyEl.querySelector('strong').textContent='Bild konnte nicht geladen werden.';emptyEl.querySelector('small').textContent='Bitte die Technik informieren.';}};next.src=mediaUrl(item);
}
function apply(next) {
  if (state && next.serverNow < state.serverNow) return;
  const received=Date.now(); serverOffset=next.serverNow-received; state=next; connected=true; imageFor(next.image);
  if(next.seed!==meshSeed){meshSeed=next.seed;mesh=makeMesh(next.seed);}
  statusEl.textContent={idle:'BEREIT',running:'LÄUFT',paused:'PAUSE',finished:'AUFGELÖST'}[next.phase];
  statusEl.className=`badge ${next.phase}`;
  emptyEl.style.display=next.image&&next.phase!=='idle'?'none':'grid';
  emptyEl.querySelector('strong').textContent=next.image?'Gleich geht’s los.':'Bereit für das nächste Bild.';
  emptyEl.querySelector('small').textContent='Die Spielleitung startet die Runde.';
  roundEl.textContent=String(Math.max(next.round,1)).padStart(2,'0');
}
function elapsed() {
  if(!state)return 0;
  if(state.phase!=='running'||!connected)return state.elapsedMs;
  return Math.min(state.settings.duration*1000,Math.max(0,state.elapsedMs+(Date.now()+serverOffset-state.serverNow)));
}
function draw() {
  const rect=canvas.getBoundingClientRect(), dpr=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(rect.width*dpr)||canvas.height!==Math.round(rect.height*dpr)){canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);}
  const w=canvas.width,h=canvas.height; ctx.fillStyle='#151a2c';ctx.fillRect(0,0,w,h);
  if(state){const duration=state.settings.duration*1000, progress=Math.min(1,elapsed()/duration); progressEl.style.width=`${progress*100}%`;const remain=Math.max(0,Math.ceil((duration-elapsed())/1000));timeEl.textContent=`${Math.floor(remain/60)}:${String(remain%60).padStart(2,'0')}`;
    if(image&&state.phase!=='idle'){const scale=Math.min(w/image.width,h/image.height),iw=image.width*scale,ih=image.height*scale,x=(w-iw)/2,y=(h-ih)/2; ctx.fillStyle='#0b0e1b';ctx.fillRect(x,y,iw,ih);
      if(state.settings.mode==='pixels'){
        if(progress>=1)ctx.drawImage(image,x,y,iw,ih);
        else { const base=Math.min(image.width,Math.max(4,Math.round(4*Math.pow(Math.max(1,image.width/4),progress)))); const aspect=iw/ih; if(tiny.width!==base||tiny.height!==Math.max(2,Math.round(base/aspect))){tiny.width=base;tiny.height=Math.max(2,Math.round(base/aspect));}tinyContext.clearRect(0,0,tiny.width,tiny.height);tinyContext.drawImage(image,0,0,tiny.width,tiny.height);ctx.imageSmoothingEnabled=false;ctx.drawImage(tiny,x,y,iw,ih);ctx.imageSmoothingEnabled=true; }
      } else {
        if(progress>=1)ctx.drawImage(image,x,y,iw,ih);
        else {const visible=Math.floor(progress*mesh.length);if(visible){ctx.save();ctx.beginPath();for(let i=0;i<visible;i++){const poly=mesh[i];ctx.moveTo(x+poly[0][0]*iw,y+poly[0][1]*ih);for(let j=1;j<poly.length;j++)ctx.lineTo(x+poly[j][0]*iw,y+poly[j][1]*ih);ctx.closePath();}ctx.clip();ctx.drawImage(image,x,y,iw,ih);ctx.restore();}}
      }
    }
  }
  requestAnimationFrame(draw);
}
watchState(apply,()=>{const frozen=elapsed();connected=false;if(state?.phase==='running'){state.elapsedMs=frozen;state.phase='paused';}statusEl.textContent='VERBINDUNG UNTERBROCHEN';statusEl.className='badge';});
draw();
