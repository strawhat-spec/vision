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

const route=location.pathname.slice(1);
const feedback=message=>$('status').textContent=message;
function option(select,label,value){
  const opt=el('option',label); opt.value=value; select.append(opt);
}
function renderList(items,draw){
  $('list').replaceChildren();
  for(const item of items)draw(item);
}
// Compare normalized bounding boxes only. Greedily pair the greatest
// overlap first, using each retained outline at most once.
function pairOutlines(a,b,minimum,cutoff){
  function boxes(report){
    const [width,height]=report.size
    return (report.outlines||report.regions).slice(0,100).flatMap((r,i)=>{
      if(minimum&&!(r.area>=minimum))return []
      if(!Array.isArray(r.box)||r.box.length!==4||!r.box.every(Number.isFinite))return []
      const [x,y,w,h]=r.box
      if(w<=0||h<=0||width<=0||height<=0)return []
      return [{id:i+1,x:x/width,y:y/height,right:(x+w)/width,bottom:(y+h)/height,area:w*h/(width*height)}]
    })
  }
  const left=boxes(a),right=boxes(b),pairs=[]
  for(const l of left)for(const r of right){
    const w=Math.min(l.right,r.right)-Math.max(l.x,r.x)
    const h=Math.min(l.bottom,r.bottom)-Math.max(l.y,r.y)
    if(w<=0||h<=0)continue
    const overlap=Math.min(1,w*h/(l.area+r.area-w*h))
    if(overlap+1e-10>=cutoff)pairs.push({baseline:l.id,comparison:r.id,overlap})
  }
  const usedLeft=new Set(),usedRight=new Set()
  const matches=pairs.sort((x,y)=>y.overlap-x.overlap).filter(p=>{
    if(usedLeft.has(p.baseline)||usedRight.has(p.comparison))return false
    usedLeft.add(p.baseline)
    usedRight.add(p.comparison)
    return true
  })
  return {matches,baselineOnly:left.filter(x=>!usedLeft.has(x.id)).map(x=>x.id),
    comparisonOnly:right.filter(x=>!usedRight.has(x.id)).map(x=>x.id)}
}
// Keep the summary on the same snapshot as the visible report list.
function installSummary(history,selected){
  const panel=el('details'),scope=el('p'),metrics=el('p'),warning=el('p')
  panel.id='selectionSummary'
  scope.setAttribute('role','status')
  const download=el('button','Download summary JSON')
  panel.append(el('summary','Report statistics'),scope,metrics,warning,download)
  document.querySelector('.rail').after(panel)
  function update(){
    const rows=history.filter(r=>!selected.size||selected.has(r.id))
    const pixels=rows.reduce((sum,r)=>sum+r.size[0]*r.size[1],0)
    const regions=rows.reduce((sum,r)=>sum+r.total,0)
    const thresholds=[...new Set(rows.map(r=>r.threshold))].sort((a,b)=>a-b)
    const density=Number((regions*1e6/pixels).toFixed(2))
    const summary={reportIds:rows.map(r=>r.id),pixels,regions,regionsPerMegapixel:density,thresholds}
    scope.textContent=(selected.size?'Selected':'All')+' · '+rows.length+(rows.length===1?' report':' reports')
    metrics.textContent=regions+' regions across '+pixels.toLocaleString()+' pixels · '+density+' regions per megapixel'
    warning.textContent=thresholds.length>1
      ?'Mixed thresholds ('+thresholds.join(', ')+'). Different thresholds can affect region counts.'
      :'Threshold '+thresholds[0]
    download.onclick=()=>save('vision-summary.json',JSON.stringify(summary,null,2),'application/json')
  }
  update()
  return update
}
async function start(){
  const state=await api();

  $('count').textContent=state.history.length+' recent reports';
  const load=id=>api('report',{id});
  const describe=r=>r.size.join(' × ')+' px · Threshold '+r.threshold+' · '+(r.total??r.regions.length)+' regions';
  if(route==='reports'){
    const selected=new Set()
    let exportCsv
    if(state.history.length){
      exportCsv=button('Export measurements CSV',async()=>{
        const reports=state.history.filter(r=>!selected.size||selected.has(r.id))
        const rows=['report,width,height,threshold,regions,regions_per_megapixel']
        const metrics=typeof storageKey==='string'?await api('metrics',{ids:reports.map(r=>r.id)}):null
        for(const [i,item] of reports.entries()){
          const report=metrics?metrics[i]:await load(item.id)
          const [width,height]=report.size
          const count=report.total??report.regions.length
          rows.push([report.id,width,height,report.threshold,count,(count*1e6/(width*height)).toFixed(2)].join(','))
        }
        save('measurements.csv',rows.join('\r\n'),'text/csv')
      })
      const clear=el('button','Clear selection')
      clear.disabled=true
      clear.onclick=()=>{
        selected.clear()
        for(const input of document.querySelectorAll('#list input[type=checkbox]'))input.checked=false
        syncSelection()
      }
      const summary=typeof storageKey==='string'?installSummary(state.history,selected):null
      function syncSelection(){
        summary?.()
        clear.disabled=!selected.size
        exportCsv.textContent=selected.size?'Export selected CSV ('+selected.size+')':'Export measurements CSV'
      }
      const invert=el('button','Invert selection')
      const ids=new Map(state.history.map(r=>[String(r.id),r.id]))
      invert.onclick=()=>{
        for(const input of document.querySelectorAll('#list input[type=checkbox]')){
          const id=ids.get(input.value)
          input.checked=!selected.has(id)
          if(input.checked)selected.add(id)
          else selected.delete(id)
        }
        syncSelection()
      }
      document.querySelector('.rail').append(exportCsv,invert,clear)
      $('list').onchange=e=>{
        if(e.target.type!=='checkbox')return
        const id=ids.get(e.target.value)
        if(id==null)return
        if(e.target.checked)selected.add(id)
        else selected.delete(id)
        syncSelection()
      }
    }
    renderList(state.history,r=>{
      const a=card('list','Report '+r.id,r.created+' UTC');
      const info=el('p');
      const label=el('label'),pick=el('input')
      pick.type='checkbox'
      pick.value=String(r.id)
      pick.style.width='auto'
      label.append(pick,' Include report '+r.id+(typeof storageKey==='string'?' in CSV and statistics':' in CSV'))
      a.append(label)
      if(state.history.length>1){
        const baseline=el('a','Use as baseline')
        baseline.href='/compare#baseline-'+r.id
        a.append(baseline)
      }
      a.append(button('View measurements',async()=>{
        const report=await load(r.id);
        a.querySelector('.region-map')?.remove()
        const [w,h]=report.size
        const regions=(report.regions||[]).filter(r=>Array.isArray(r.box)&&r.box.length===4&&r.box.every(Number.isFinite))
        if(regions.length&&w>0&&h>0){
          const panel=el('div'),map=el('canvas'),pick=el('select'),caption=el('p')
          panel.className='region-map'
          map.width=640;map.height=Math.max(1,Math.min(640,Math.round(640*h/w)))
          map.style.width='100%'
          map.setAttribute('aria-label','Region map from saved bounding boxes')
          pick.setAttribute('aria-label','Inspect region')
          caption.setAttribute('role','status')
          regions.forEach((r,i)=>option(pick,'Region '+(i+1)+' · '+r.label,i))
          const g=map.getContext('2d'),scale=Math.min(map.width/w,map.height/h)
          const pad=(map.width-w*scale)/2
          const pin=el('button','Set reference region'),distance=el('p')
          pin.className='minor'
          distance.setAttribute('aria-live','polite')
          const center=({box:[x,y,w,h]})=>[x+w/2,y+h/2]
          const nearest=el('button','Find nearest region')
          nearest.hidden=true
          nearest.onclick=()=>{
            const [x,y]=center(regions[reference])
            let closest=Infinity
            regions.forEach((region,i)=>{
              if(i===reference)return
              const [a,b]=center(region),distance=Math.hypot(a-x,b-y)
              if(distance<closest){closest=distance;pick.selectedIndex=i}
            })
            drawMap()
          }
          let reference=null
          pin.onclick=()=>{
            reference=reference===null?pick.selectedIndex:null
            pin.textContent=reference===null?'Set reference region':'Clear reference region'
            drawMap()
          }
          function drawMap(){
            g.fillStyle='#101c2b';g.fillRect(0,0,map.width,map.height)
            const active=regions[pick.selectedIndex]
            for(const region of [...regions.filter(r=>r!==active),active]){
              const [x,y,width,height]=region.box
              g.strokeStyle=region===active?'#ffe695':'#53ced0'
              g.lineWidth=region===active?4:1
              g.strokeRect(pad+x*scale,y*scale,width*scale,height*scale)
            }
            nearest.hidden=reference===null||regions.length<2
            distance.textContent=''
            if(reference!==null){
              const base=regions[reference]
              const [x,y]=center(base),[x2,y2]=center(active)
              if(reference===pick.selectedIndex)distance.textContent='Reference '+(reference+1)+' · Choose another region.'
              else{
                g.save();g.strokeStyle='#ff9b70';g.lineWidth=2;g.setLineDash([5,4])
                g.beginPath();g.moveTo(pad+x*scale,y*scale);g.lineTo(pad+x2*scale,y2*scale);g.stroke();g.restore()
                const delta=active.area-base.area
                distance.textContent='From region '+(reference+1)+' · Box centers '+Math.hypot(x2-x,y2-y).toFixed(2)+' px apart · Area change '+(delta>0?'+':'')+delta+' px²'
              }
            }
            caption.textContent='Region '+(pick.selectedIndex+1)+' · '+active.label+' · '+active.area+' px² · Box '+active.box.join(', ')
          }
          map.onclick=e=>{
            const rect=map.getBoundingClientRect()
            const x=((e.clientX-rect.left)*map.width/rect.width-pad)/scale
            const y=(e.clientY-rect.top)*map.height/rect.height/scale
            const i=regions.findIndex(({box:[l,t,a,b]})=>x>=l&&x<=l+a&&y>=t&&y<=t+b)
            if(i>=0){pick.selectedIndex=i;drawMap()}
          }
          pick.onchange=drawMap
          const exportMap=button('Save marked map',async()=>{
            const image=el('canvas')
            image.width=map.width;image.height=map.height+(distance.textContent?100:72)
            const paint=image.getContext('2d')
            paint.fillStyle='#101c2b'
            paint.fillRect(0,0,image.width,image.height)
            paint.drawImage(map,0,0)
            paint.fillStyle='#ffe695';paint.font='bold 16px sans-serif'
            paint.fillText('VISION   /   Report '+report.id+'   /   '+w+' × '+h+' px   /   Region map',16,map.height+26,608)
            paint.fillStyle='#ffffff';paint.font='15px sans-serif'
            paint.fillText(caption.textContent,16,map.height+52,608)
            if(distance.textContent)paint.fillText(distance.textContent,16,map.height+78,608)
            const regionNumber=pick.selectedIndex+1
            const blob=await new Promise(resolve=>image.toBlob(resolve,'image/png'))
            if(!blob)throw Error('Image export unavailable.')
            save('map-'+report.id+'-region-'+regionNumber+'.png',blob,'image/png')
          })
          panel.append(el('h3','Region map'),map,pick,caption,pin,nearest,distance,exportMap)
          a.append(panel);drawMap()
        }
        info.textContent=describe(report)+'\n'+(report.text||'No OCR text');
      }),button('Download JSON',async()=>save('report-'+r.id+'.json',JSON.stringify(await load(r.id),null,2),'application/json')),info);
    });
  }else if(state.history.length>=2){
    const selects=[$('left'),$('right')];
    let version=0;
    async function compare(){
      const v=++version;
      $('list').replaceChildren();
      $('delta').hidden=true;
      if($('outlineControls'))$('outlineControls').hidden=true
      if(selects[0].value===selects[1].value){
        feedback('Choose two different reports to compare.');
        return;
      }
      feedback('Loading measurements…');
      let a,b;
      try{[a,b]=typeof storageKey==='string'
        ?await api('metrics',{ids:selects.map(s=>s.value)})
        :await Promise.all(selects.map(s=>load(s.value)))}
      catch(error){if(version===v)feedback(error.message);return}
      if(version===v)feedback('');
      if(version!==v)return;
      const count=r=>r.total??r.regions.length
      const maps=[]
      renderList([a,b],(r)=>{
        const c=card('list','Report '+r.id,describe(r));
        const m=el('progress');m.max=Math.max(1,count(a),count(b));m.value=count(r);
        m.setAttribute('aria-label','Region count');c.append(m)
        const regions=(r.outlines||r.regions).filter(item=>Array.isArray(item.box)&&item.box.length===4&&item.box.every(Number.isFinite))
        const [width,height]=r.size
        const canvas=el('canvas'),caption=el('p')
        canvas.width=720;canvas.height=405
        canvas.setAttribute('role','img')
        canvas.setAttribute('aria-label','Retained region outlines for report '+r.id)
        const g=canvas.getContext('2d')
        c.append(canvas,caption)
        maps.push(minimum=>{
          g.fillStyle='#111827';g.fillRect(0,0,720,405)
          const scale=Math.min(690/width,375/height)
          const x=(720-width*scale)/2,y=(405-height*scale)/2
          g.fillStyle='#24354b';g.fillRect(x,y,width*scale,height*scale)
          const visible=regions.filter(region=>!minimum||region.area>=minimum)
          g.strokeStyle=r===a?'#68e3c4':'#ffbf73';g.lineWidth=3
          for(const {box:[left,top,w,h]} of visible)g.strokeRect(x+left*scale,y+top*scale,w*scale,h*scale)
          caption.textContent=visible.length+' shown · '+regions.length+' retained · '+count(r)+' detected'
        })
      });
      let controls=$('outlineControls')
      if(!controls){
        controls=el('div')
        controls.id='outlineControls'
        $('list').before(controls)
      }
      controls.hidden=false
      const scope=el('select'),labelText=el('label','Minimum region area ')
      for(const n of [0,100,1000,10000])option(scope,n?n+' px²':'All retained',String(n))
      const overlap=el('details'),slider=el('input'),summary=el('p'),pairs=el('ol')
      overlap.id='overlap'
      slider.type='range'
      slider.min='10';slider.max='100';slider.step='5';slider.value='50'
      slider.setAttribute('aria-label','Minimum box overlap in percent')
      const download=el('button','Save outline matches')
      overlap.append(el('summary','Compare region positions'),
        el('p','Boxes are scaled to a common frame. Matches use intersection over union, with each box paired once. Similar position alone cannot establish object identity.'),
        slider,summary,pairs,download)
      function match(){
        const minimum=Number(scope.value),cutoff=Number(slider.value)/100
        const result=pairOutlines(a,b,minimum,cutoff)
        summary.textContent=slider.value+'% minimum overlap · '+result.matches.length+' pairs · '+result.baselineOnly.length+' baseline only · '+result.comparisonOnly.length+' comparison only'
        pairs.replaceChildren()
        for(const p of result.matches.slice(0,10)){
          pairs.append(el('li','Baseline #'+p.baseline+' ↔ Comparison #'+p.comparison+' · '+(p.overlap*100).toFixed(1)+'%'))
        }
        download.onclick=()=>save('outline-matches.json',JSON.stringify({baseline:a.id,comparison:b.id,minimumArea:minimum,minimumOverlap:cutoff,...result},null,2),'application/json')
      }
      slider.oninput=match
      scope.onchange=()=>{maps.forEach(draw=>draw(Number(scope.value)));match()}
      labelText.append(scope)
      controls.replaceChildren(labelText,el('p','Saved outlines only. Each image fits its own frame. Filtering the outlines leaves the totals and exports unchanged.'))
      controls.append(overlap)
      scope.onchange()
      $('delta').hidden=false;
      // Keep the selected pair on refresh without exposing any images or OCR text.
      history.replaceState(null,'','#pair-'+a.id+'-'+b.id)
      const rows=[a,b].map(r=>({report:r.id,width:r.size[0],height:r.size[1],threshold:r.threshold,regions:r.total??r.regions.length}))
      const delta=rows[1].regions-rows[0].regions
      const percent=rows[0].regions?' ('+(delta*100/rows[0].regions).toFixed(1)+'%)':' (zero baseline)'
      $('delta').textContent='Change in regions  '+delta+percent+'  /  Change in threshold  '+(b.threshold-a.threshold)
      if(a.size.join()!==b.size.join())$('delta').append(el('p','Different resolutions. Region counts may change with image scale.'))
      const density=r=>count(r)*1e6/(r.size[0]*r.size[1])
      $('delta').append(el('p','Regions per megapixel · Baseline '+density(a).toFixed(2)+' · Comparison '+density(b).toFixed(2)))
      const area=r=>r.largestArea??(Array.isArray(r.regions)&&r.regions.length&&r.regions.every(x=>Number.isFinite(x.area))
        ?r.regions.reduce((max,x)=>Math.max(max,x.area),0):null)
      const largest=[a,b].map(area)
      const label=v=>v===null?'Unavailable':v+' px²'
      $('delta').append(el('p','Largest retained region · Baseline '+label(largest[0])+' · Comparison '+label(largest[1])))
      const share=[a,b].map((r,i)=>largest[i]===null?null:Number((100*largest[i]/(r.size[0]*r.size[1])).toFixed(4)))
      const percentLabel=v=>v===null?'Unavailable':v+'%'
      $('delta').append(el('p','Largest region as share of image · Baseline '+percentLabel(share[0])+' · Comparison '+percentLabel(share[1])))
      const shareChange=share.includes(null)?null:Number((share[1]-share[0]).toFixed(4))
      $('delta').append(el('p','Change in image share · '+(shareChange===null?'Unavailable':
        (shareChange>0?'+':'')+shareChange+' percentage points')))
      const difference=density(b)-density(a)
      $('delta').append(el('p','Density change · '+(difference>0?'+':'')+difference.toFixed(2)+' regions per megapixel'))
      const relative=density(a)>0?Number((100*difference/density(a)).toFixed(2)):null
      $('delta').append(el('p','Relative density change · '+(relative===null?'Unavailable with zero baseline':(relative>0?'+':'')+relative+'%')))
      const csv=['report,width,height,threshold,regions',...rows.map(row=>Object.values(row).map(Number).join(','))].join('\r\n')
      $('delta').append(el('br'),button('Export comparison CSV',async()=>save('comparison.csv',csv,'text/csv')))
      $('delta').append(button('Save comparison JSON',async()=>{
        const report=(row,r)=>({...row,regionsPerMegapixel:Number(density(r).toFixed(2))})
        const summary={largestRegionPercent:{baseline:share[0],comparison:share[1]},largestRetainedPixels:{baseline:largest[0],comparison:largest[1]},baseline:report(rows[0],a),comparison:report(rows[1],b),
          change:{sharePercentagePoints:shareChange,densityPercent:relative,regions:delta,threshold:b.threshold-a.threshold,regionsPerMegapixel:Number(difference.toFixed(2))}}
        save('comparison.json',JSON.stringify(summary,null,2),'application/json')
      }))
    }
    selects.forEach((s,i)=>{
      state.history.forEach(r=>option(s,'Report '+r.id,r.id));s.selectedIndex=i;
      s.onchange=()=>compare().catch(e=>feedback(e.message));
    });
    const baseline=state.history.findIndex(r=>location.hash==='#baseline-'+r.id)
    if(baseline>=0){
      selects[0].selectedIndex=baseline
      selects[1].selectedIndex=baseline===0?1:0
    }
    const pair=/^#pair-(\d+)-(\d+)$/.exec(location.hash)
    if(pair&&pair[1]!==pair[2]&&pair.slice(1).every(id=>state.history.some(r=>String(r.id)===id))){
      selects[0].value=pair[1]
      selects[1].value=pair[2]
    }
    $('swap').disabled=false
    bind($('swap'),async()=>{
      const [left,right]=selects
      const previous=left.value
      left.value=right.value
      right.value=previous
      await compare()
    })
    await compare();
  }

}
start().catch(e=>feedback(e.message));


