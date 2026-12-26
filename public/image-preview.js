import { appUrl, watchState } from './transport.js';

const image = document.querySelector('#fullImage');
const empty = document.querySelector('#empty');
const connection = document.querySelector('#connection');
let selectedId = null;
let generation = 0;

watchState(state => {
  connection.textContent = 'Verbunden';
  if (state.image?.id === selectedId) return;
  selectedId = state.image?.id || null;
  const request = ++generation;
  image.style.display = 'none';
  empty.style.display = 'block';
  if (!state.image) { empty.textContent = 'Kein Bild ausgewählt.'; return; }
  empty.textContent = 'Bild wird geladen …';
  image.onload = () => {
    if (request !== generation) return;
    image.style.display = 'block';
    empty.style.display = 'none';
  };
  image.onerror = () => {
    if (request !== generation) return;
    empty.textContent = 'Bild konnte nicht geladen werden.';
  };
  image.src = appUrl(state.image.file ? `media/${state.image.id}` : `demo/${state.image.id}.svg`);
}, () => { connection.textContent = 'Verbindung unterbrochen'; });
