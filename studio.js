const ui = (id) => document.getElementById(id);
const surface = document.createElement('div');
surface.className = 'canvas-surface';
dropZone.append(surface);
surface.append(canvas);
const baseDraw = drawImage;
let originalImage = null;
let restoreImage = null;
let history = [];
let historyIndex = -1;
let historyTimer;
let estimateTimer;
let restoring = false;
let brushDrawing = false;
let activeTool = 'move';
let brushCanvas = null;
let brushPrevious = null;
let zoom = 1;
let autoFit = true;
let spaceHeld = false;
let viewDrag = null;
let exportBlob = null;
let exportUrl = null;
let exportRevision = 0;
let previewOnly = false;
const settingIds = ['width-input', 'height-input', 'lock-ratio', 'format-select', 'quality-input', 'background-input', 'transparent-toggle', 'filename-input', 'selected-color-input', 'color-tolerance-input', 'brush-size', 'brush-softness'];

function imageUrl(image) {
  return image instanceof HTMLCanvasElement ? image.toDataURL('image/png') : image.src;
}
function snapshot() {
  return { image: imageUrl(sourceImage), originalReference: originalImage ? imageUrl(originalImage) : null, restoreReference: restoreImage ? imageUrl(restoreImage) : null, name: sourceName, fit: fitMode, pan: { ...imagePan }, settings: Object.fromEntries(settingIds.map((id) => {
    const el = ui(id); return [id, el.type === 'checkbox' ? el.checked : el.value];
  })) };
}
function historyButtons() {
  ui('undo-button').disabled = restoring || historyIndex <= 0;
  ui('redo-button').disabled = restoring || historyIndex >= history.length - 1;
}
function commitHistory() {
  clearTimeout(historyTimer);
  if (!sourceImage || restoring || brushDrawing) return;
  const state = snapshot();
  if (historyIndex >= 0 && JSON.stringify(state) === JSON.stringify(history[historyIndex])) return;
  history = history.slice(0, historyIndex + 1);
  history.push(state);
  // Keep image snapshots bounded; settings-only steps reuse the same data URL.
  if (history.length > 40) history.shift();
  historyIndex = history.length - 1;
  historyButtons();
}
function changed() {
  if (restoring || brushDrawing || imageDragging || cropDragging || previewOnly) return;
  clearTimeout(historyTimer);
  historyTimer = setTimeout(commitHistory, 180);
  scheduleEstimate();
}
function decodeImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Bilddaten konnten nicht geladen werden.'));
    img.src = url;
  });
}
async function applyState(state) {
  const [img, original, restore] = await Promise.all([decodeImage(state.image), state.originalReference ? decodeImage(state.originalReference) : Promise.resolve(originalImage), state.restoreReference ? decodeImage(state.restoreReference) : Promise.resolve(restoreImage)]);
  originalImage = original; restoreImage = restore;
  sourceImage = img;
  sourceName = state.name;
  for (const id of settingIds) {
    if (!(id in state.settings)) continue;
    const el = ui(id);
    if (el.type === 'checkbox') el.checked = state.settings[id]; else el.value = state.settings[id];
  }
  fitMode = state.fit;
  imagePan = { ...state.pan };
  ratio = img.width / img.height;
  transparentBackground = transparentToggle.checked;
  originalSize.textContent = `${img.width} x ${img.height}`;
  fitButtons.forEach((b) => b.classList.toggle('is-active', b.dataset.fit === fitMode));
  setCropMode(false);
  setColorPickMode(false);
  selectTool('move');
  updateQuality(); updateTolerance(); drawImage();
  ui('brush-size').oninput(); ui('brush-softness').oninput();
}
async function travelHistory(delta) {
  if (restoring || brushDrawing) return;
  commitHistory();
  const next = historyIndex + delta;
  if (next < 0 || next >= history.length) return;
  restoring = true; document.querySelector('.studio-stage').inert = true;
  historyButtons();
  try { await applyState(history[next]); historyIndex = next; setStatus(delta < 0 ? 'Rückgängig' : 'Wiederholt'); }
  catch (error) { setStatus(error.message); }
  finally { restoring = false; document.querySelector('.studio-stage').inert = false; historyButtons(); scheduleEstimate(); }
}
function studioImageLoaded() {
  originalImage = sourceImage; restoreImage = sourceImage;
  ui('filename-input').value = sourceName;
  ui('compare-toggle').checked = false;
  document.querySelector('.compare-control').hidden = true;
  history = []; historyIndex = -1; selectTool('move');
  ui('save-project').disabled = false; ui('compare-toggle').disabled = false;
  document.querySelectorAll('[data-tool]').forEach((b) => b.disabled = false);
  autoFit = true; updateView(); commitHistory(); scheduleEstimate();
}

function updateView() {
  const availableWidth = Math.max(100, dropZone.clientWidth - 48);
  const availableHeight = Math.max(100, dropZone.clientHeight - 48);
  if (autoFit) zoom = Math.min(availableWidth / canvas.width, availableHeight / canvas.height, 1);
  zoom = Math.max(.02, Math.min(8, zoom));
  canvas.style.width = `${canvas.width * zoom}px`;
  canvas.style.height = `${canvas.height * zoom}px`;
  surface.style.width = `${Math.max(dropZone.clientWidth, canvas.width * zoom + 48)}px`;
  surface.style.height = `${Math.max(dropZone.clientHeight, canvas.height * zoom + 48)}px`;
  ui('zoom-label').textContent = `${Math.round(zoom * 100)}%`;
}
function setZoom(value, anchor) {
  const oldZoom = zoom;
  const rect = dropZone.getBoundingClientRect();
  const x = anchor ? anchor.clientX - rect.left : dropZone.clientWidth / 2;
  const y = anchor ? anchor.clientY - rect.top : dropZone.clientHeight / 2;
  const imageRect = canvas.getBoundingClientRect();
  const px = (rect.left + x - imageRect.left) / oldZoom;
  const py = (rect.top + y - imageRect.top) / oldZoom;
  autoFit = false; zoom = value; updateView();
  const newRect = canvas.getBoundingClientRect();
  dropZone.scrollLeft += newRect.left + px * zoom - rect.left - x;
  dropZone.scrollTop += newRect.top + py * zoom - rect.top - y;
}
drawImage = function(showOverlay = true) {
  baseDraw(false);
  if (showOverlay && originalImage && ui('compare-toggle').checked) {
    const edited = document.createElement('canvas'); edited.width = canvas.width; edited.height = canvas.height;
    edited.getContext('2d').drawImage(canvas, 0, 0);
    const saved = sourceImage; sourceImage = originalImage;
    baseDraw(false); sourceImage = saved;
    const split = canvas.width * Number(ui('compare-position').value) / 100;
    ctx.save(); ctx.beginPath(); ctx.rect(split, 0, canvas.width - split, canvas.height); ctx.clip(); ctx.drawImage(edited, 0, 0); ctx.restore();
    ctx.strokeStyle = '#69bfdc'; ctx.lineWidth = Math.max(1, 2 / zoom); ctx.beginPath(); ctx.moveTo(split, 0); ctx.lineTo(split, canvas.height); ctx.stroke();
  }
  if (showOverlay) drawCropOverlay();
  updateView(); changed();
};
ui('undo-button').onclick = () => travelHistory(-1);
ui('redo-button').onclick = () => travelHistory(1);
ui('zoom-in').onclick = () => setZoom(zoom * 1.25);
ui('zoom-out').onclick = () => setZoom(zoom / 1.25);
ui('zoom-actual').onclick = () => setZoom(1);
ui('zoom-fit').onclick = () => { autoFit = true; updateView(); dropZone.scrollTo(0, 0); };
new ResizeObserver(updateView).observe(dropZone);
dropZone.addEventListener('wheel', (event) => { event.preventDefault(); setZoom(zoom * Math.exp(-event.deltaY * .0015), event); }, { passive: false });
ui('compare-toggle').onchange = () => {
  if (ui('compare-toggle').checked) { selectTool('move'); setCropMode(false); setColorPickMode(false); }
  document.querySelector('.compare-control').hidden = !ui('compare-toggle').checked; drawImage();
};
ui('compare-position').oninput = () => drawImage();

function selectTool(tool) {
  activeTool = tool;
  document.querySelectorAll('[data-tool]').forEach((b) => { b.classList.toggle('is-active', b.dataset.tool === tool); b.setAttribute('aria-pressed', b.dataset.tool === tool); });
  canvas.classList.toggle('brush-cursor', tool !== 'move');
  if (tool !== 'move') {
    setCropMode(false); setColorPickMode(false);
    ui('compare-toggle').checked = false; document.querySelector('.compare-control').hidden = true;
    ui('cutout-section').open = true;
  }
}
document.querySelectorAll('[data-tool]').forEach((b) => b.onclick = () => selectTool(b.dataset.tool));
cropModeButton.addEventListener('click', () => selectTool('move'));
pickColorButton.addEventListener('click', () => selectTool('move'));
ui('brush-size').oninput = () => ui('brush-size-label').textContent = `${ui('brush-size').value} px`;
ui('brush-softness').oninput = () => ui('brush-softness-label').textContent = `${ui('brush-softness').value}%`;

function sourceGeometry() {
  let w = canvas.width, h = canvas.height;
  const sr = sourceImage.width / sourceImage.height, tr = w / h;
  if (fitMode === 'contain') { if (sr > tr) h = w / sr; else w = h * sr; }
  if (fitMode === 'cover') { if (sr > tr) w = h * sr; else h = w / sr; }
  return { x: (canvas.width - w) / 2 + imagePan.x, y: (canvas.height - h) / 2 + imagePan.y, w, h };
}
function prepareCropReferences(rect) {
  const saved = sourceImage;
  function cropReference(image) {
    sourceImage = image; baseDraw(false);
    const result = document.createElement('canvas'); result.width = rect.width; result.height = rect.height;
    result.getContext('2d').drawImage(canvas, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height);
    return result;
  }
  restoreImage = cropReference(restoreImage || saved);
  originalImage = cropReference(originalImage || saved);
  sourceImage = saved; baseDraw(false);
}
function paintBrush(event) {
  const point = getCanvasPoint(event), g = sourceGeometry();
  const current = { x: (point.x - g.x) * brushCanvas.width / g.w, y: (point.y - g.y) * brushCanvas.height / g.h };
  const radius = Number(ui('brush-size').value) * brushCanvas.width / g.w / 2;
  const softness = Number(ui('brush-softness').value) / 100;
  const work = brushCanvas.getContext('2d');
  const mask = document.createElement('canvas'); mask.width = brushCanvas.width; mask.height = brushCanvas.height;
  const mc = mask.getContext('2d');
  const previous = brushPrevious || current;
  const count = Math.max(1, Math.ceil(Math.hypot(current.x - previous.x, current.y - previous.y) / Math.max(1, radius / 4)));
  for (let i = 0; i <= count; i++) {
    const x = previous.x + (current.x - previous.x) * i / count, y = previous.y + (current.y - previous.y) * i / count;
    if (softness > 0) {
      const gradient = mc.createRadialGradient(x, y, radius * (1 - softness), x, y, radius);
      gradient.addColorStop(0, '#fff'); gradient.addColorStop(1, '#ffffff00'); mc.fillStyle = gradient;
    } else mc.fillStyle = '#fff';
    mc.beginPath(); mc.arc(x, y, radius, 0, Math.PI * 2); mc.fill();
  }
  if (activeTool === 'erase') { work.globalCompositeOperation = 'destination-out'; work.drawImage(mask, 0, 0); }
  else {
    mc.globalCompositeOperation = 'source-in'; mc.drawImage(restoreImage, 0, 0, mask.width, mask.height);
    work.globalCompositeOperation = 'source-over'; work.drawImage(mask, 0, 0);
  }
  work.globalCompositeOperation = 'source-over'; brushPrevious = current;
  sourceImage = brushCanvas; drawImage();
}
canvas.addEventListener('pointerdown', (event) => {
  if (restoring) { event.stopImmediatePropagation(); return; }
  if (spaceHeld || event.button === 1) {
    event.preventDefault(); event.stopImmediatePropagation();
    viewDrag = { x: event.clientX, y: event.clientY, left: dropZone.scrollLeft, top: dropZone.scrollTop };
    canvas.setPointerCapture(event.pointerId); return;
  }
  if (ui('compare-toggle').checked) { event.stopImmediatePropagation(); return; }
  if (!sourceImage || activeTool === 'move' || event.button !== 0) return;
  event.preventDefault(); event.stopImmediatePropagation(); commitHistory();
  if (!restoreImage || restoreImage.width !== sourceImage.width || restoreImage.height !== sourceImage.height) restoreImage = sourceImage;
  brushCanvas = document.createElement('canvas'); brushCanvas.width = sourceImage.width; brushCanvas.height = sourceImage.height;
  brushCanvas.getContext('2d').drawImage(sourceImage, 0, 0);
  brushDrawing = true; brushPrevious = null; transparentBackground = true; transparentToggle.checked = true;
  if (formatSelect.value === 'image/jpeg') formatSelect.value = 'image/png';
  canvas.setPointerCapture(event.pointerId); paintBrush(event);
}, true);
canvas.addEventListener('pointermove', (event) => {
  if (viewDrag) { event.stopImmediatePropagation(); dropZone.scrollLeft = viewDrag.left + viewDrag.x - event.clientX; dropZone.scrollTop = viewDrag.top + viewDrag.y - event.clientY; }
  else if (brushDrawing) { event.stopImmediatePropagation(); paintBrush(event); }
}, true);
function endStroke(event) {
  if (!brushDrawing && !viewDrag) return;
  event.stopImmediatePropagation(); viewDrag = null;
  if (brushDrawing) { brushDrawing = false; brushPrevious = null; commitHistory(); scheduleEstimate(); }
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
}
canvas.addEventListener('pointerup', endStroke, true);
canvas.addEventListener('pointercancel', endStroke, true);
canvas.addEventListener('pointerup', () => { commitHistory(); scheduleEstimate(); });
document.addEventListener('keydown', (event) => {
  if (event.target.matches('input,select,textarea') || event.target.isContentEditable) return;
  if (event.code === 'Space') { event.preventDefault(); spaceHeld = true; }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); travelHistory(event.shiftKey ? 1 : -1); }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); travelHistory(1); }
});
document.addEventListener('keyup', (event) => { if (event.code === 'Space') spaceHeld = false; });
window.addEventListener('blur', () => { spaceHeld = false; });
document.querySelector('.control-shell').addEventListener('input', changed);
document.querySelector('.control-shell').addEventListener('change', changed);
resetButton.addEventListener('click', (event) => {
  if (!originalImage || restoring) return;
  event.stopImmediatePropagation(); commitHistory();
  sourceImage = originalImage; restoreImage = originalImage; imagePan = { x: 0, y: 0 };
  ratio = sourceImage.width / sourceImage.height;
  widthInput.value = sourceImage.width; heightInput.value = sourceImage.height;
  transparentBackground = false; transparentToggle.checked = false; fitMode = 'contain';
  fitButtons.forEach((b) => b.classList.toggle('is-active', b.dataset.fit === fitMode));
  setCropMode(false); setColorPickMode(false); selectTool('move'); drawImage(); commitHistory(); setStatus('Bild zurückgesetzt');
}, true);

function formatBytes(bytes) { return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`; }
function exportCanvas() {
  baseDraw(false);
  const out = document.createElement('canvas'); out.width = canvas.width; out.height = canvas.height;
  const oc = out.getContext('2d');
  if (formatSelect.value === 'image/jpeg') { oc.fillStyle = backgroundInput.value; oc.fillRect(0, 0, out.width, out.height); }
  oc.drawImage(canvas, 0, 0); drawImage(); return out;
}
function makeBlob(out) { return new Promise((resolve, reject) => out.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Export nicht möglich.')), formatSelect.value, Number(qualityInput.value) / 100)); }
function scheduleEstimate() {
  clearTimeout(estimateTimer); if (!sourceImage || restoring || brushDrawing) return;
  estimateTimer = setTimeout(async () => {
    const revision = ++exportRevision;
    try { const out = document.createElement('canvas'); baseDraw(false); out.width = canvas.width; out.height = canvas.height; const oc = out.getContext('2d'); if (formatSelect.value === 'image/jpeg') { oc.fillStyle = backgroundInput.value; oc.fillRect(0, 0, out.width, out.height); } oc.drawImage(canvas, 0, 0); previewOnly = true; drawImage(); previewOnly = false; const blob = await makeBlob(out); if (revision === exportRevision) ui('estimated-size').textContent = `Dateigröße: ca. ${formatBytes(blob.size)}`; }
    catch { ui('estimated-size').textContent = 'Dateigröße nicht verfügbar'; }
  }, 400);
}
function fileName() { return (ui('filename-input').value.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-') || 'pixel-studio'); }
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function openExport() {
  try {
    exportBlob = await makeBlob(exportCanvas());
    if (exportUrl) URL.revokeObjectURL(exportUrl);
    exportUrl = URL.createObjectURL(exportBlob); ui('export-preview-image').src = exportUrl;
    const ext = formatSelect.value.split('/')[1].replace('jpeg', 'jpg');
    ui('confirm-download').dataset.filename = `${fileName()}.${ext}`;
    ui('export-info').textContent = `${fileName()}.${ext} · ${canvas.width} × ${canvas.height} px · ${formatBytes(exportBlob.size)}${ext === 'jpg' ? ' · Ohne Transparenz' : ''}`;
    ui('export-dialog').showModal();
  } catch (error) { setStatus(error.message); }
}
ui('close-export').onclick = () => ui('export-dialog').close();
ui('confirm-download').onclick = () => { if (exportBlob) downloadBlob(exportBlob, ui('confirm-download').dataset.filename); };
ui('save-project').onclick = () => {
  if (!sourceImage || restoring || brushDrawing) return;
  commitHistory();
  const project = { application: 'Pixel Studio', version: 1, state: snapshot(), original: imageUrl(originalImage), restore: imageUrl(restoreImage) };
  downloadBlob(new Blob([JSON.stringify(project)], { type: 'application/json' }), `${fileName()}.pixelstudio`);
  setStatus('Projekt gespeichert');
};
ui('project-input').onchange = async () => {
  const file = ui('project-input').files[0]; if (!file) return;
  try {
    if (file.size > 150 * 1024 * 1024) throw new Error('Projektdatei ist zu groß.');
    const project = JSON.parse(await file.text());
    const s = project.state;
    const validImage = (value) => typeof value === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(value);
    if (project.application !== 'Pixel Studio' || project.version !== 1 || !s || !validImage(s.image) || !validImage(project.original) || !validImage(project.restore) || !s.settings || !['contain', 'cover', 'stretch'].includes(s.fit) || !s.pan || !Number.isFinite(s.pan.x) || !Number.isFinite(s.pan.y) || typeof s.name !== 'string') throw new Error('Ungültige Pixel-Studio-Projektdatei.');
    for (const id of ['width-input', 'height-input']) if (!Number.isInteger(Number(s.settings[id])) || Number(s.settings[id]) < 1 || Number(s.settings[id]) > 8000) throw new Error('Ungültige Projektgröße.');
    if ((s.originalReference && !validImage(s.originalReference)) || (s.restoreReference && !validImage(s.restoreReference))) throw new Error('Ungültige Referenzbilder.');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(s.settings['format-select'])) throw new Error('Ungültiges Exportformat.');
    const [original, restore] = await Promise.all([decodeImage(project.original), decodeImage(project.restore)]);
    restoring = true; await applyState(s); originalImage = original; restoreImage = restore;
    downloadButton.disabled = cropModeButton.disabled = pickColorButton.disabled = removeColorButton.disabled = removeBackgroundButton.disabled = false;
    ui('save-project').disabled = ui('compare-toggle').disabled = false;
    document.querySelectorAll('[data-tool]').forEach((b) => b.disabled = false);
    ui('compare-toggle').checked = false; document.querySelector('.compare-control').hidden = true;
    history = []; historyIndex = -1; restoring = false; autoFit = true; drawImage(); commitHistory(); setStatus(`${file.name} geöffnet`);
  } catch (error) { restoring = false; setStatus(error.message || 'Projekt konnte nicht geöffnet werden.'); }
  finally { ui('project-input').value = ''; historyButtons(); }
};
if (window.lucide) lucide.createIcons();
drawImage();
