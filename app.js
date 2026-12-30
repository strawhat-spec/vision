'use strict';
const $ = id => document.getElementById(id);
const el = (tag, text = '') => {
  const item = document.createElement(tag);
  item.textContent = text;
  return item;
};
async function api(route = 'state', data) {
  const res = await fetch('/api/' + route, data === undefined ? {} : {
    method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || 'Unable to process request');
  return result;
}
function bind(control, action) {
  if (typeof control === 'string') control = $(control);
  control.onclick = async () => {
    control.disabled = true;
    $('status').textContent = 'Working…';
    try {
      const message = await action();
      $('status').textContent = typeof message === 'string' ? message : 'Updated';
    } catch (err) {
      $('status').textContent = err.message;
    } finally {
      control.disabled = false;
    }
  };
}
function button(text, action) {
  const b = el('button', text);
  b.className = 'minor';
  bind(b, action);
  return b;
}
function card(id, heading, text) {
  const item = el('article');
  item.append(el('h3', heading), el('p', text));
  $(id).append(item);
  return item;
}
function bytes(file) {
  if (file.size > 5242880) throw Error('Choose a file up to 5 MiB');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(Error('File read failed'));
    reader.readAsDataURL(file);
  });
}
function save(name, content, type = 'text/plain') {
  const link = el('a');
  link.href = URL.createObjectURL(new Blob([content], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
let report;
async function refresh() {
  const state = await api();
  $('ocr').disabled = !state.ocr;
  $('count').textContent = state.ocr?'OCR available':'Install Tesseract for OCR';
  $('history').replaceChildren();
  for (const h of state.history) {
    const row = card('history','Report '+h.id,h.created+' UTC');
    row.append(button('View data',async ()=>show(await api('report',{id:h.id}))),
      button('Delete',async ()=>{
        await api('delete',{id:h.id});
        if (report?.id===h.id) { report=null; $('results').replaceChildren(); resetView(); }
        await refresh();
      }));
  }
}
function show(result) {
  const {image,...data}=result;
  report=data;
  $('results').replaceChildren();
  $('regionCount').textContent=(data.total??data.regions.length)+' regions · '+data.milliseconds+' ms';
  $('mode').textContent=image?'Annotated image':'Stored report';
  $('overlay').hidden=false;$('overlay').replaceChildren();
  $('sample').hidden=true;
  $('picture').hidden=true;
  $('toggle').disabled=!image;
  $('toggle').textContent='Show original';
  if(!image)$('overlay').append(el('small','Report data only · original image not stored'));
  if (image) {
    const preview = el('img');
    preview.src='data:image/png;base64,'+image;
    preview.alt='Annotated image';
    const download=el('a','Save annotated PNG');
    download.download='vision.png';
    download.href=preview.src;
    $('overlay').append(preview);
    $('results').append(download);
    document.querySelector('.stage').getAnimations({subtree:true}).forEach(a=>{a.cancel();a.play()});
  }
  $('results').append(button('Export JSON',()=>save('report.json',JSON.stringify(data,null,2),'application/json')));
  card('results',(data.total??data.regions.length)+' regions · '+data.milliseconds+' ms',data.text||'No OCR text');
  if (Object.keys(data.tracks).length) card('results','Motion tracks',Object.keys(data.tracks).length+' tracks • green trails on the last frame');
  data.regions.forEach((r,i)=>{
    const [, ,width,height]=r.box
    const measured=Number.isFinite(r.area)&&width>0&&height>0
    const detail=measured?' · Area '+r.area+' px² · Box coverage '+(100*r.area/(width*height)).toFixed(1)+'%':''
    card('results',(i+1)+' · '+r.label,'Bounds '+r.box.join(', ')+detail)
  });
}
bind('run',async ()=>{
  const f=$('photo').files[0];
  let data;
  if (f) data=await bytes(f);
  else {
    const canvas=$('sample');
    canvas.width=720;canvas.height=360;
    const g=canvas.getContext('2d');
    g.fillStyle='white';g.fillRect(0,0,720,360);
    g.fillStyle='#192244';g.fillRect(62,48,178,140);g.beginPath();g.arc(485,117,78,0,Math.PI*2);g.fill();
    g.font='bold 54px sans-serif';g.fillText('VISION 2026',150,300);
    data=canvas.toDataURL().split(',')[1];
  }
  show(await api('analyze',{data,threshold:+$('threshold').value,ocr:$('ocr').checked}));
  await refresh();
});

refresh().catch(err => $('status').textContent = err.message);


const sample=$('sample').getContext('2d');
sample.fillStyle='white';sample.fillRect(0,0,720,360);
sample.fillStyle='#192244';sample.fillRect(62,48,178,140);sample.beginPath();sample.arc(485,117,78,0,Math.PI*2);sample.fill();
sample.font='bold 54px sans-serif';sample.fillText('VISION 2026',150,300);
$('threshold').oninput=()=>$('value').value=$('threshold').value;
function resetView(){
  $('sample').hidden=Boolean($('photo').files.length);
  $('picture').hidden=!$('sample').hidden;
  $('overlay').replaceChildren();$('overlay').hidden=false;
  $('mode').textContent=$('sample').hidden?'Selected input':'Sample input';
  $('toggle').disabled=true;$('toggle').textContent='Show original';
  $('regionCount').textContent='Geometry analysis';
}
$('photo').onchange=async()=>{
  const f=$('photo').files[0];
  $('results').replaceChildren();resetView();
  if(f)try{$('picture').src='data:'+f.type+';base64,'+await bytes(f)}catch(e){$('status').textContent=e.message}
};
$('toggle').onclick=()=>{
  const original=!$('overlay').hidden;
  $('overlay').hidden=original;
  $('sample').hidden=!original||Boolean($('photo').files.length);
  $('picture').hidden=!original||!$('photo').files.length;
  $('mode').textContent=original?'Source image':'Annotated image';
  $('toggle').textContent=original?'Show annotation':'Show original';
};
