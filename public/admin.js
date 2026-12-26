import { appBase, appUrl, watchState } from './transport.js';
import { MusicPlayer } from './music-player.js?v=2.0.1';
import { Soundboard } from './soundboard.js?v=1.5.0';
const $ = selector => document.querySelector(selector);
const token = new URLSearchParams(location.search).get('token') || sessionStorage.getItem('kotori-token');
if (token) sessionStorage.setItem('kotori-token', token);
let state = null, offset = 0, armed = false, connected = false, toastTimer, playlistKey = '', settingsDirty = false;
let musicFiles = [];
let imagePointer = null;
let timelineEditing = false;
function clearImageDrag() {
  imagePointer = null;
  document.querySelectorAll('.item').forEach(row => row.classList.remove('dragging', 'drop-before', 'drop-after'));
}
function moveImage(id, targetId, after) {
  const ids = state.images.map(item => item.id);
  if (id === targetId || !ids.includes(id) || !ids.includes(targetId)) return;
  ids.splice(ids.indexOf(id), 1);
  ids.splice(ids.indexOf(targetId) + (after ? 1 : 0), 0, id);
  call('/api/reorder', { ids });
}
const audio = $('#audio');
const player = new MusicPlayer(audio, { onError: () => toast('Ton im Browser erneut aktivieren.') });
const soundboard = new Soundboard();
soundboard.preload().catch(() => {});
const stageMonitor = document.querySelector('.stage-preview iframe');
const monitorHost = stageMonitor.parentElement;
function resizeStageMonitor() {
  const scale = Math.min(monitorHost.clientWidth / 1280, monitorHost.clientHeight / 720);
  stageMonitor.style.transform = `scale(${scale})`;
  stageMonitor.style.left = `${(monitorHost.clientWidth - 1280 * scale) / 2}px`;
  stageMonitor.style.top = `${(monitorHost.clientHeight - 720 * scale) / 2}px`;
}
new ResizeObserver(resizeStageMonitor).observe(monitorHost);
resizeStageMonitor();
const mediaUrl = item => appUrl(item?.file ? `media/${item.id}${item.mime?.startsWith('audio/') ? '?v=1.5.0' : ''}` : `demo/${item?.id}.svg`);
function toast(message) { const el=$('#toast');el.textContent=message;el.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.classList.remove('show'),3800); }
async function api(path, value, raw=false) {
  const response = await fetch(appUrl(path), { method:'POST', headers:{Authorization:`Bearer ${token}`,...(raw?{}:{'Content-Type':'application/json'})}, body:raw?value:JSON.stringify(value) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Aktion fehlgeschlagen.');
  return result;
}
async function call(path, value, raw=false) { try { apply(await api(path,value,raw)); } catch(err) { toast(err.message); } }
function progress() { if(!state)return 0; return Math.min(state.settings.duration*1000, state.elapsedMs+(state.phase==='running'?Math.max(0,Date.now()+offset-state.serverNow):0)); }
function clock() { if(!state)return;const total=state.settings.duration*1000,elapsed=progress(),remaining=Math.max(0,Math.ceil((total-elapsed)/1000));$('#time').textContent=`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`;const p=Math.min(100,Math.round(elapsed/total*100));$('#meter').style.width=`${p}%`;$('#percent').textContent=`${p} %`;const timeline=$('#timeline');timeline.max=total;timeline.disabled=!state.image||!connected||!navigator.onLine;if(!timelineEditing)timeline.value=elapsed;timeline.setAttribute('aria-valuetext',`${Math.round(Number(timeline.value)/1000)} von ${state.settings.duration} Sekunden`);music(); }
function music(rewind = false, seekMs = null) {
  if (!state) return;
  player.update({ src: state.music ? mediaUrl(state.music) : null,
    playing: armed && connected && navigator.onLine && state.phase === 'running' && progress() < state.settings.duration * 1000,
    volume: state.settings.musicVolume, rewind, seekMs });
}
function musicOptions() {
  const select = $('#musicLibrary');
  select.replaceChildren(new Option(musicFiles.length ? 'Datei auf dem Server auswählen …' : 'Keine passende Datei vorhanden', ''));
  for (const file of musicFiles) select.add(new Option(file.name, file.file));
  select.value = state?.music?.file || '';
  select.disabled = !musicFiles.length || state?.phase === 'running' || state?.phase === 'paused';
}
async function refreshMusicLibrary(showError = true) {
  try {
    const response = await fetch(appUrl('api/music/library'), { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Dateiliste konnte nicht geladen werden.');
    musicFiles = result.files;
    musicOptions();
  } catch (err) {
    if (showError) toast(err.message);
  }
}
function playlist() {
  const container=$('#playlist');container.replaceChildren();
  if(!state.images.length){container.textContent='Noch keine Bilder. Lade ein Bild hoch.';return;}
  state.images.forEach((item,index)=>{
    const row=document.createElement('div');row.className=`item ${item.id===state.selectedId?'selected':''}`;
    const locked = state.phase === 'running';
    row.draggable = false;
    row.dataset.imageId = item.id;
    const img=document.createElement('img');img.className='thumb';img.src=mediaUrl(item);img.alt='';img.draggable=false;
    const name=document.createElement('span');name.className='item-name';name.textContent=item.name;
    const select=document.createElement('button');select.className='item-select';select.title='Bild auswählen; zum Sortieren ziehen';select.disabled=locked;select.append(img,name);select.onclick=event=>{if(event.detail===0)call('/api/select',{id:item.id});};
    select.onkeydown=event=>{
      if (!event.altKey || !['ArrowUp','ArrowDown'].includes(event.key) || locked) return;
      event.preventDefault();
      const delta = event.key === 'ArrowUp' ? -1 : 1;
      const target = state.images[index + delta];
      if (target) moveImage(item.id, target.id, delta > 0);
    };
    row.onpointerdown=event=>{
      if(event.button!==0 || state.phase==='running' || event.target.closest('.item-actions'))return;
      imagePointer={id:item.id,pointerId:event.pointerId,x:event.clientX,y:event.clientY,dragging:false,targetId:null,after:false};
      row.setPointerCapture(event.pointerId);
    };
    row.onpointermove=event=>{
      const pointer=imagePointer;
      if(!pointer || pointer.pointerId!==event.pointerId)return;
      if(!pointer.dragging && Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)<8)return;
      pointer.dragging=true;
      event.preventDefault();
      row.classList.add('dragging');
      document.querySelectorAll('.item').forEach(itemRow=>itemRow.classList.remove('drop-before','drop-after'));
      const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('.item');
      pointer.targetId=target?.dataset.imageId || null;
      if(!target || !container.contains(target) || pointer.targetId===pointer.id)return;
      pointer.after=event.clientY>target.getBoundingClientRect().top+target.offsetHeight/2;
      target.classList.add(pointer.after?'drop-after':'drop-before');
    };
    row.onpointerup=event=>{
      const pointer=imagePointer;
      if(!pointer || pointer.pointerId!==event.pointerId)return;
      clearImageDrag();
      if(row.hasPointerCapture(event.pointerId))row.releasePointerCapture(event.pointerId);
      if(state.phase==='running')return;
      if(pointer.dragging){event.preventDefault();if(pointer.targetId)moveImage(pointer.id,pointer.targetId,pointer.after);}
      else call('/api/select',{id:item.id});
    };
    row.onpointercancel=clearImageDrag;
    const actions=document.createElement('div');actions.className='item-actions';
    const remove=document.createElement('button');remove.textContent='×';remove.title='Bild entfernen';remove.disabled=state.phase==='running'||state.phase==='paused';remove.onclick=()=>call('/api/remove',{id:item.id});actions.append(remove);
    row.append(select,actions);container.append(row);
  });
}
function apply(next) {
  if(!next || (state && next.serverNow < state.serverNow))return;offset=next.serverNow-Date.now();
  const old=state;state=next;
  const rewindMusic = next.phase === 'idle' && (!old || old.seed !== next.seed || old.phase !== 'idle');
  $('#currentTitle').textContent=next.image?.name||'Bild auswählen';
  if (document.activeElement !== $('#roundNumber')) $('#roundNumber').value = next.round;
  $('#phase').textContent={idle:'BEREIT',running:'LÄUFT',paused:'PAUSE',finished:'AUFGELÖST'}[next.phase];$('#phase').className=`phase ${next.phase}`;
  const preview=$('#preview');preview.style.display=next.image?'block':'none';$('#previewEmpty').style.display=next.image?'none':'block';if(next.image&&(!old||old.selectedId!==next.selectedId))preview.src=mediaUrl(next.image);
  $('#toggle').innerHTML=next.phase==='running'?'Ⅱ Pause <kbd>Leertaste</kbd>':next.phase==='paused'?'▶ Fortsetzen <kbd>Leertaste</kbd>':'▶ Runde starten <kbd>Leertaste</kbd>';
  $('#toggle').disabled=!next.image||next.phase==='finished';
  $('#reveal').disabled=!next.image||next.phase==='idle'||next.phase==='finished';
  const locked=next.phase==='running'||next.phase==='paused';
  for(const selector of ['#imageUpload','#musicUpload','#duration','#saveSettings','#removeMusic'])$(selector).disabled=locked;
  document.querySelectorAll('input[name="mode"]').forEach(input=>input.disabled=locked);
  if(!settingsDirty){$('#duration').value=next.settings.duration;document.querySelector(`input[name="mode"][value="${next.settings.mode}"]`).checked=true;}
  $('#musicName').textContent=next.music?.name||'Keine Musik ausgewählt';
  $('#musicLibrary').value=next.music?.file||'';
  $('#musicLibrary').disabled=locked||!musicFiles.length;
  if(document.activeElement!==$('#volume'))$('#volume').value=Math.round(next.settings.musicVolume*100);
  const newPlaylistKey=JSON.stringify([next.images.map(item=>item.id),next.selectedId,next.phase]);if(newPlaylistKey!==playlistKey){playlistKey=newPlaylistKey;clearImageDrag();playlist();}music(rewindMusic, !old || (old.seekRevision || 0) !== (next.seekRevision || 0) || old.music?.id !== next.music?.id ? progress() : null);clock();
}
watchState(next=>{connected=true;apply(next);$('#connectionText').textContent='Verbunden';$('.connection').classList.add('connected');},()=>{connected=false;$('#connectionText').textContent='Verbindung unterbrochen';$('.connection').classList.remove('connected');music();});
setInterval(clock,100);
$('#timeline').oninput=()=>{timelineEditing=true;};
$('#timeline').onchange=()=>{
  const elapsedMs=Math.max(0,Math.min(state.settings.duration*1000,Math.round(Number($('#timeline').value))));
  timelineEditing=false;
  if(connected && navigator.onLine && state.image)call('/api/seek',{elapsedMs});
};
$('#timeline').onpointercancel=()=>{timelineEditing=false;clock();};
$('#timeline').onblur=()=>{timelineEditing=false;clock();};
$('#toggle').onclick=()=>call('/api/action',{type:'toggle'});
$('#reset').onclick=()=>call('/api/action',{type:'reset'});
$('#next').onclick=()=>call('/api/action',{type:'next'});
$('#reveal').onclick=()=>call('/api/action',{type:'reveal'});
$('#saveRound').onclick=()=>{
  const input = $('#roundNumber');
  if (!input.checkValidity()) { input.reportValidity(); return; }
  call('/api/round', { round: Number(input.value) });
};
$('#duration').oninput=()=>{settingsDirty=true;};document.querySelectorAll('input[name="mode"]').forEach(input=>input.onchange=()=>{settingsDirty=true;});
$('#saveSettings').onclick=async()=>{try{const result=await api('/api/settings',{mode:document.querySelector('input[name="mode"]:checked')?.value,duration:Number($('#duration').value)});settingsDirty=false;apply(result);toast('Einstellungen gespeichert.');}catch(err){toast(err.message);}};
$('#imageUpload').onchange=async event=>{for(const file of event.target.files){try{apply(await api(`/api/upload?kind=image&name=${encodeURIComponent(file.name)}`,file,true));}catch(err){toast(`${file.name}: ${err.message}`);}}event.target.value='';};
$('#musicUpload').onchange=async event=>{const file=event.target.files[0];if(file){await call(`/api/upload?kind=music&name=${encodeURIComponent(file.name)}`,file,true);await refreshMusicLibrary();}event.target.value='';};
$('#removeMusic').onclick=async()=>{await call('/api/music/remove',{});await refreshMusicLibrary();};
$('#musicLibrary').onchange=async event=>{if(event.target.value){await call('/api/music/select',{file:event.target.value});await refreshMusicLibrary();}};
$('#refreshMusicLibrary').onclick=()=>refreshMusicLibrary();
$('#volume').onchange=()=>call('/api/volume',{volume:Number($('#volume').value)/100});
$('#armAudio').onclick=async()=>{if(!state?.music){toast('Bitte zuerst Musik auswählen.');return;}armed=!armed;$('#armAudio').textContent=armed?'♫ Musik im Technikfenster aktiv':'♫ Musik im Technikfenster aktivieren';if(armed){music(false,progress());await player.prime();}music();};
for (const [id, kind, label] of [['wrongSound', 'wrong', 'Mööp'], ['rightSound', 'right', 'Ding-Ding-Ding']]) {
  $(`#${id}`).onclick = async () => {
    try { if (await soundboard.play(kind)) toast(`${label} abgespielt.`); }
    catch { toast('Signalton konnte nicht abgespielt werden. Bitte Browserton prüfen.'); }
  };
}
$('#openStage').onclick=()=>window.open(appBase.href, 'kotori-stage');
$('#openFullPreview').onclick=()=>window.open(appUrl(`image-preview?token=${encodeURIComponent(token||'')}`), 'kotori-full-preview');
$('#openStageMonitor').onclick=()=>window.open(appBase.href, 'kotori-stage-monitor');
async function links(){const box=$('#links');box.replaceChildren();let bases=[appBase.href];try{const response=await fetch(appUrl(`api/network?token=${encodeURIComponent(token||'')}`));if(response.ok){const info=await response.json();if(Array.isArray(info.bases)&&info.bases.length)bases=info.bases;else if(Array.isArray(info.addresses))bases=info.addresses.map(host=>`http://${host}:${info.port}/`);}}catch{}for(const base of bases)for(const [label,url] of [['Bühne',new URL('./',base).href],['Technik',new URL(`admin?token=${encodeURIComponent(token||'')}`,base).href]]){const div=document.createElement('div'),small=document.createElement('small'),a=document.createElement('a');small.textContent=label;a.textContent=url;a.href=url;div.append(small,a);box.append(div);}}
links();
refreshMusicLibrary(false);
document.addEventListener('keydown',event=>{if(event.repeat||event.altKey||event.ctrlKey||event.metaKey||['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName))return;const key=event.key.toLowerCase();const map={' ':'toggle',n:'next',r:'reset',f:'reveal'};if(map[key]){event.preventDefault();if(key===' '&&$('#toggle').disabled)return;if(key==='f'&&$('#reveal').disabled)return;call('/api/action',{type:map[key]});}});
