const $=s=>document.querySelector(s);
const {labels:sectionLabels,sectionOf}=window.ProjectSections;
$('#f-section').replaceChildren(...Object.entries(sectionLabels).map(([key,label])=>new Option(label,key)));
let experience=[];
let token='',savedProjectsSha='',cats=[],list=[],removed=[],pending=[],edit=null,dirty=false;
let draftBase='',draftWrite=Promise.resolve(),draftSaved=true,draftConflict=false;
const esc=v=>String(v??'').replace(/[&<>"]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[m]);

const githubRepo='/repos/qwekurasa/qwekurasa.github.io';
const projectsPath='site/projects.js';
const mediaPath=/^img\/[a-z0-9_-]+\/[a-z0-9_.-]+\.(webp|jpe?g|png|gif|mp4)$/i;
const maxUploadSize=20_000_000;
function checkUploadSize(file){
  if(file.size>maxUploadSize)throw new Error('«'+file.name+'» превышает лимит 20 МБ.');
}
const isVideo=item=>item.blob?.type==='video/mp4'||/\.mp4$/i.test(item.src||'');

async function github(endpoint,{method='GET',body,credential=token}={}){
  const options={
    method,cache:'no-store',credentials:'omit',redirect:'error',
    headers:{Authorization:'Bearer '+credential,Accept:'application/vnd.github+json','Content-Type':'application/json','X-GitHub-Api-Version':'2022-11-28'},
    body:body===undefined?undefined:JSON.stringify(body)
  };
  let response;
  for(let attempt=0;attempt<2;attempt++){
    try{response=await fetch('https://api.github.com'+endpoint,options);}
    catch(error){
      if(method==='GET'&&attempt===0)continue;
      throw Object.assign(new Error('Связь с GitHub прервалась.'),{connectionLost:true,cause:error});
    }
    if(method==='GET'&&attempt===0&&[502,503,504].includes(response.status))continue;
    break;
  }
  const result=await response.json().catch(error=>{
    if(response.ok)throw Object.assign(new Error('Ответ GitHub прервался.'),{connectionLost:true,cause:error});
    return {};
  });
  if(!response.ok){
    if(response.status===401)throw new Error('Токен GitHub недействителен или истёк.');
    const message=response.status===403?'GitHub отклонил '+method+' '+endpoint.split('?')[0]+'. '+(result.message||'Проверьте доступ к qwekurasa.github.io и право Contents → Read and write.'):result.message||'Ошибка GitHub '+response.status;
    throw Object.assign(new Error(message),{status:response.status});
  }
  return result;
}

async function checkAccount(credential){
  const user=await github('/user',{credential});
  if(user.login!=='qwekurasa')throw new Error('Нужен токен аккаунта qwekurasa.');
}

async function loadData(){
  const file=await github(githubRepo+'/contents/'+projectsPath);
  const source=new TextDecoder().decode(Uint8Array.from(atob(file.content),char=>char.charCodeAt(0)));
  const fields=/^\s*window\.CUSTOM\s*=\s*([\s\S]*?);\s*(?:window\.CATS\s*=\s*([\s\S]*?);\s*)?(?:window\.EXPERIENCE\s*=\s*([\s\S]*?);\s*)?$/.exec(source);
  if(!fields)throw new Error('Не удалось прочитать проекты из GitHub.');
  const projects=JSON.parse(fields[1]),categories=fields[2]?JSON.parse(fields[2]):[];
  if(!Array.isArray(projects)||!Array.isArray(categories))throw new Error('Некорректные данные проектов.');
  experience=fields[3]?JSON.parse(fields[3]):window.cvDefaults;
  if(!Array.isArray(experience))throw new Error('Не удалось прочитать опыт работы.');
  savedProjectsSha=file.sha;
  list=projects;
  cats=categories;
}

async function login(savedToken=''){
  if($('#enter').disabled)return;
  token=savedToken||$('#pw').value.trim();
  if(!token){$('#pw').focus();return;}
  $('#enter').disabled=true;
  $('#lmsg').textContent='';
  try{
    await checkAccount(token);
    await loadData();
    draftBase=savedProjectsSha;
    await restoreDraft();
    render();renderCats();
    if(!savedToken){
      try{await window.AdminDevice.save(token);}
      catch{
        $('#device-status').textContent='Этот браузер не сохранил токен. При следующем входе введите его снова.';
        $('#device-status').hidden=false;
      }
    }
    $('#pw').value='';
    $('#login').hidden=true;
    $('#app').hidden=false;
  }catch(error){
    token='';
    $('#lmsg').textContent=error.message;
  }finally{
    $('#enter').disabled=false;
  }
}
$('#enter').onclick=()=>login();
$('#pw').onkeydown=e=>{if(e.key==='Enter')$('#enter').click()};
$('#replace-token').onclick=()=>{
  const editor=$('#token-editor');
  editor.hidden=!editor.hidden;
  $('#replace-token').setAttribute('aria-expanded',String(!editor.hidden));
  if(!editor.hidden)$('#new-token').focus();
  else $('#new-token').value='';
};
$('#save-token').onclick=async()=>{
  if(busy||$('#save-token').disabled)return;
  const replacement=$('#new-token').value.trim();
  if(!replacement){$('#new-token').focus();return;}
  $('#save-token').disabled=true;
  const status=$('#device-status');
  status.hidden=true;
  try{
    await checkAccount(replacement);
    await github(githubRepo+'/contents/'+projectsPath,{credential:replacement});
    await window.AdminDevice.save(replacement);
    token=replacement;
    if(!$('#token-editor').hidden)$('#replace-token').click();
    status.textContent='Токен заменён.';
  }catch(error){
    status.textContent='Не удалось заменить токен. '+error.message;
  }finally{
    $('#save-token').disabled=false;
    status.hidden=false;
  }
};
$('#new-token').onkeydown=e=>{if(e.key==='Enter')$('#save-token').click()};
$('#logout').onclick=async()=>{
  if(!draftSaved&&!confirm('Черновик не сохранён в браузере. Выйти без него?'))return;
  try{
    await window.AdminDevice.forget();
    token='';
    dirty=false;draftSaved=true;
    location.reload();
  }catch{
    $('#device-status').textContent='Не удалось удалить токен. Очистите данные этого сайта в браузере.';
    $('#device-status').hidden=false;
  }
};

function showDraftStatus(){
  $('#bar').hidden=false;
  $('#publish').hidden=false;
  $('#discard-draft').hidden=false;
  $('#publish').disabled=draftConflict;
  $('#bmsg').textContent=draftConflict?'Проекты на GitHub обновились. Сбрось устаревший черновик, чтобы загрузить последние версии.':'Черновик сохранён на этом устройстве. Правки ещё не опубликованы.';
}

async function restoreDraft(){
  let draft;
  try{draft=await window.AdminDevice.loadDraft();}
  catch{return;}
  if(!draft)return;
  ({list,cats,removed,pending}=draft);
  experience=draft.experience??experience;
  draftBase=draft.base;
  draftConflict=draftBase!==savedProjectsSha;
  for(const project of list){
    for(const media of projectMedia(project)){
      if(media.blob)media.preview=URL.createObjectURL(media.blob);
    }
  }
  dirty=true;
  showDraftStatus();
}

function mark(){
  dirty=true;
  draftSaved=false;
  showDraftStatus();
  $('#bmsg').textContent='Сохраняю черновик…';
  const withoutPreview=({preview,...media})=>media;
  const snapshot=structuredClone({base:draftBase,experience,cats,removed,pending,list:list.map(project=>({
    ...project,shots:(project.shots||[]).map(withoutPreview),gallery:(project.gallery||[]).map(withoutPreview),
    logo:typeof project.logo==='object'&&project.logo?withoutPreview(project.logo):project.logo,
    landingMedia:project.landingMedia?withoutPreview(project.landingMedia):undefined
  }))});
  const write=draftWrite.catch(()=>{}).then(()=>window.AdminDevice.saveDraft(snapshot));
  draftWrite=write;
  write.then(()=>{
    if(draftWrite!==write)return;
    draftSaved=true;
    if(!busy)showDraftStatus();
  },()=>{
    if(draftWrite===write&&!busy)$('#bmsg').textContent='Браузер не сохранил черновик. Опубликуй его перед закрытием вкладки.';
  });
}
function render(){
  $('#list').innerHTML=Object.entries(sectionLabels).map(([key,label])=>{
    const projects=list.map((p,i)=>({p,i})).filter(({p})=>sectionOf(p)===key);
    if(!projects.length)return '';
    return `<h3 class="admin-group-title">${label}</h3>${projects.map(({p,i},row)=>`<div class="pr"><span class="c">P${String(i+1).padStart(3,'0')}</span><span>${esc(p.name)}${key==='design'&&p.designLayout==='landing'?' <small class="note">· Лендинги</small>':''}</span><div>
      <button class="ghost" data-a="move" data-i="${i}" data-to="${projects[row-1]?.i??''}" aria-label="Выше" ${row?'':'disabled'}>↑</button><button class="ghost" data-a="move" data-i="${i}" data-to="${projects[row+1]?.i??''}" aria-label="Ниже" ${row<projects.length-1?'':'disabled'}>↓</button><button class="ghost" data-a="edit" data-i="${i}">Изменить</button>${p.id?`<a class="btn ghost" href="https://qwekurasa.github.io/#p-c${esc(p.id)}" target="_blank" rel="noopener">Открыть ↗</a>`:''}</div></div>`).join('')}`;
  }).join('')||'<p class="pr note" style="display:block">Пока нет проектов.</p>';
}
$('#list').onclick=e=>{const b=e.target.closest('button');if(!b)return;const i=+b.dataset.i;
  if(b.dataset.a==='edit')open(i);
  else if(b.dataset.to!==''){const j=+b.dataset.to;[list[i],list[j]]=[list[j],list[i]];mark();render()}};

const BASE=['Сайт','Приложение','Бот','Дизайн','Инструмент'];
const used=()=>list.map(p=>p.type).filter(Boolean);
const allCats=()=>[...new Set([...BASE,...cats,...used()])];
function fillTypes(v){$('#f-type').innerHTML='<option value="">— без категории —</option>'+allCats().map(c=>`<option>${esc(c)}</option>`).join('')+'<option value="+">+ Своя категория…</option>';$('#f-type').value=v||'';$('#newcat').hidden=true}
function addCat(v){const c=v.trim().slice(0,40);if(!c)return;if(!allCats().includes(c)){cats.push(c);mark()}renderCats();return c}
function renderCats(){const u=used();$('#cats').innerHTML=allCats().map(c=>`<span class="btn ghost" style="cursor:default">${esc(c)}${cats.includes(c)&&!u.includes(c)?` <a href="#" data-c="${esc(c)}" title="Удалить" style="text-decoration:none">×</a>`:''}</span>`).join('')}
$('#cats').onclick=e=>{const a=e.target.closest('[data-c]');if(!a)return;e.preventDefault();cats=cats.filter(c=>c!==a.dataset.c);renderCats();mark()};
$('#c-add').onclick=()=>{if(addCat($('#c-new').value))$('#c-new').value=''};
$('#c-new').onkeydown=e=>{if(e.key==='Enter')$('#c-add').click()};
$('#f-type').onchange=()=>{const n=$('#f-type').value==='+';$('#newcat').hidden=!n;if(n){$('#f-cat').value='';$('#f-cat').focus()}};
$('#addCat').onclick=()=>{const c=addCat($('#f-cat').value);if(c)fillTypes(c)};
$('#f-cat').onkeydown=e=>{if(e.key==='Enter')$('#addCat').click()};
const F=['name','type','created','stack','platforms','link','pwa','device','folder','description','descriptionHeading','section','designLayout','landingLeft','landingRight'];
function syncSection(){
  const design=$('#f-section').value==='design';
  const landing=design&&$('#f-designLayout').value==='landing';
  $('#design-template').hidden=!design;
  $('#design-link').hidden=design;
  $('#landing-editor').hidden=!landing;
  $(landing?'#landing-link-field':'#project-link-field').append($('#site-link-label'));
  $('#gallery-editor').hidden=landing;
  $('#project-details').hidden=design;
  $('#logo-picker').hidden=!design;
  $('#gallery-title').textContent=design?'Карусель проекта':'Галерея проекта';
  $('#gallery-label').textContent=design?'+ Добавить фото / GIF / MP4':'+ Добавить фото / GIF';
  $('#galleryFiles').accept='image/png,image/jpeg,image/webp,image/gif'+(design?',video/mp4,.mp4':'');
  $('#gallery-note').textContent=(design?'PNG, JPG, WebP, GIF и MP4. ':'PNG, JPG, WebP и GIF. До пяти файлов в ряд. ')+'До 60 файлов, каждый до 20 МБ.';
}
const colorFields=[
  {key:'backgroundColor',label:'Фон проекта',fallback:'#000000'},
  {key:'textColor',label:'Весь текст',fallback:'#e5e5ea'},
  {key:'titleColor',label:'Название проекта',fallback:'#dddde2'},
  {key:'descriptionColor',label:'Описание',fallback:'#94949a'},
].map(({key,label,fallback})=>{
  const field=document.createElement('div'),row=document.createElement('label');
  field.className='project-color-field';
  const enabled=document.createElement('input');
  enabled.type='checkbox';
  enabled.setAttribute('aria-label','Задать цвет: '+label);
  const picker=document.createElement('input');
  picker.type='color';
  picker.setAttribute('aria-label','Цвет: '+label);
  const hex=document.createElement('input');
  hex.type='text';
  hex.className='hex-color';
  hex.autocomplete='off';
  hex.spellcheck=false;
  hex.placeholder='#112233';
  hex.setAttribute('aria-label','HEX-код: '+label);
  enabled.onchange=()=>{picker.disabled=hex.disabled=!enabled.checked;};
  picker.oninput=()=>{
    hex.value=picker.value;
    hex.setCustomValidity('');
  };
  hex.oninput=()=>{
    const value=hex.value.trim().replace(/^#/,'').toLowerCase();
    const color=/^[0-9a-f]{6}$/.test(value)?value:/^[0-9a-f]{3}$/.test(value)?value.replace(/./g,char=>char+char):'';
    hex.setCustomValidity(color?'':'Введите HEX-код, например #123ABC или #ABC.');
    if(color)picker.value='#'+color;
  };
  hex.onblur=()=>{if(hex.validity.valid)hex.value=picker.value;};
  row.append(enabled,label);
  field.append(row,picker,hex);
  $('#project-colors').append(field);
  return {key,fallback,enabled,picker,hex};
});
function loadProjectColors(project){
  for(const {key,fallback,enabled,picker,hex} of colorFields){
    enabled.checked=/^#[0-9a-f]{6}$/i.test(project[key]||'');
    picker.value=enabled.checked?project[key]:fallback;
    picker.disabled=hex.disabled=!enabled.checked;
    hex.value=picker.value;
    hex.setCustomValidity('');
  }
}
$('#f-section').onchange=syncSection;
$('#f-designLayout').onchange=syncSection;
$('#f-device').onchange=()=>{$('#pwaLbl').textContent=$('#f-device').value==='ipad'?'Адрес сайта — откроется в iPad (с https://)':'Адрес web-приложения — запустится в iPhone (с https://)'};
function open(i){edit={i,shots:(i==null?[]:list[i].shots||[]).map(s=>({...s})),feats:(i==null?[]:list[i].features||[]).map(f=>({h:f.h||'',p:f.p||'',ul:(f.ul||[]).join('\n')}))};
  const p=i==null?{}:list[i];fillTypes(p.type);F.forEach(k=>k!=='type'&&($('#f-'+k).value=p[k]||(k==='device'?'phone':k==='folder'?'1':'')));$('#f-device').onchange();
  const designLink=$('#f-designProjectId');
  designLink.replaceChildren(new Option('Без кнопки', ''));
  for(const candidate of list){
    if(candidate!==p&&candidate.id&&sectionOf(candidate)==='design')designLink.add(new Option(candidate.name,candidate.id));
  }
  designLink.value=p.designProjectId||'';
  if(designLink.selectedIndex<0)designLink.selectedIndex=0;
  edit.landingMedia=p.landingMedia?{...p.landingMedia}:null;
  $('#landing-file').value='';
  showLandingPreview();
  loadProjectColors(p);
  $('#f-section').value=sectionOf(p);$('#project-details').open=false;syncSection();
  $('#galleryStatus').textContent='';
  $('#shotsStatus').textContent='';
  edit.logo=typeof p.logo==='string'?{src:p.logo}:p.logo||null;
  $('#logo-file').value='';setLogoStatus('');drawLogo();
  $('#ftitle').textContent=i==null?'Project Editor · новый':'Project Editor · '+p.name;$('#del').hidden=i==null;
  edit.gallery=(p.gallery||[]).map(s=>({...s}));
  $('#form').hidden=false;drawShots();drawGallery();drawFeats();$('#form').scrollIntoView({behavior:'smooth'})}
$('#add').onclick=()=>open(null);
$('#cancel').onclick=()=>{if(edit.logo?.preview&&!edit.logo.saved)URL.revokeObjectURL(edit.logo.preview);if(edit.landingMedia?.preview&&!edit.landingMedia.saved)URL.revokeObjectURL(edit.landingMedia.preview);edit=null;$('#form').hidden=true};

let logoLoading=false,shotsLoading=false,landingLoading=false;
const mediaLoading=()=>logoLoading||galleryLoading||shotsLoading||landingLoading;

function showLandingPreview(message=''){
  const media=edit.landingMedia,preview=$('#landing-preview'),src=media?.preview||media?.src;
  preview.hidden=$('#landing-remove').hidden=!src;
  if(src)preview.src=src;
  else preview.removeAttribute('src');
  $('#landing-status').textContent=message;
}

function replaceLandingMedia(media){
  if(edit.landingMedia?.preview&&!edit.landingMedia.saved)URL.revokeObjectURL(edit.landingMedia.preview);
  edit.landingMedia=media;
  showLandingPreview();
}

$('#landing-remove').onclick=()=>replaceLandingMedia(null);
$('#landing-file').onchange=async event=>{
  const input=event.target,file=input.files[0],current=edit;
  input.value='';
  if(!file||!current||landingLoading)return;
  landingLoading=true;
  $('#done').disabled=true;
  $('#landing-status').textContent='Подготовка файла…';
  let url;
  try{
    checkUploadSize(file);
    const type={'svg':'image/svg+xml','png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp'}[file.name.split('.').pop().toLowerCase()];
    if(!type)throw new Error('Выбери SVG, PNG, JPG или WebP.');
    let blob=file.slice(0,file.size,type);
    url=URL.createObjectURL(blob);
    const image=new Image();
    image.src=url;
    await image.decode();
    const width=image.naturalWidth,height=image.naturalHeight;
    if(type==='image/svg+xml'){
      // Publish pixels at the original dimensions to keep SVG scripts off the site origin.
      const canvas=document.createElement('canvas');
      canvas.width=width;
      canvas.height=height;
      canvas.getContext('2d').drawImage(image,0,0);
      blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw new Error('Не удалось подготовить SVG.');
      checkUploadSize({name:file.name,size:blob.size});
    }
    if(edit!==current)return;
    replaceLandingMedia({blob,width,height,preview:URL.createObjectURL(blob)});
    showLandingPreview(width+' × '+height+' · готов к сохранению');
  }catch(error){if(edit===current)showLandingPreview('Ошибка: '+error.message);}
  finally{if(url)URL.revokeObjectURL(url);landingLoading=false;$('#done').disabled=mediaLoading();}
};
const logoSource=logo=>typeof logo==='string'?logo:logo?.src||'';
function setLogoStatus(message){
  const status=$('#logo-status');
  status.textContent=message;
  status.hidden=!message;
}
function drawLogo(){
  const preview=$('#logo-preview');
  const src=edit.logo?.preview||logoSource(edit.logo);
  preview.hidden=!src;
  $('#logo-remove').hidden=!src;
  if(src)preview.src=src;
  else preview.removeAttribute('src');
}
function replaceLogo(logo){
  if(edit.logo?.preview&&!edit.logo.saved)URL.revokeObjectURL(edit.logo.preview);
  edit.logo=logo;
  drawLogo();
}
$('#logo-remove').onclick=()=>{replaceLogo(null);setLogoStatus('');};
$('#logo-file').onchange=async event=>{
  const file=event.target.files[0],current=edit;
  event.target.value='';
  if(!file||!current||logoLoading)return;
  logoLoading=true;
  $('#done').disabled=true;
  const type=file.type||(/\.svg$/i.test(file.name)?'image/svg+xml':/\.png$/i.test(file.name)?'image/png':/\.jpe?g$/i.test(file.name)?'image/jpeg':'');
  let url;
  try{
    checkUploadSize(file);
    if(!['image/svg+xml','image/png','image/jpeg'].includes(type))throw new Error('Выберите SVG, PNG или JPG.');
    // Decode as an image, then store a small, transparent PNG on the site.
    url=URL.createObjectURL(file.slice(0,file.size,type));
    const image=new Image();image.src=url;
    await image.decode();
    const scale=Math.min(1,512/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if(!blob)throw new Error('Логотип не удалось обработать.');
    if(edit!==current)return;
    replaceLogo({blob,preview:URL.createObjectURL(blob)});
    setLogoStatus('Логотип готов к сохранению.');
  }catch(error){if(edit===current)setLogoStatus(error.message);}
  finally{if(url)URL.revokeObjectURL(url);logoLoading=false;$('#done').disabled=mediaLoading();}
};

function drawShots(){$('#shots').innerHTML=edit.shots.map((s,k)=>`<div class="item"><img src="${s.preview||'/'+esc(s.src)}" alt="">
  <div><input data-k="${k}" data-f="h" placeholder="Заголовок фото" value="${esc(s.h)}" style="margin-bottom:6px">
  <textarea data-k="${k}" data-f="p" placeholder="Описание фото" style="min-height:60px">${esc(s.p)}</textarea>
  <div class="tools"><button class="ghost" data-k="${k}" data-a="up" ${k?'':'disabled'}>↑</button><button class="ghost" data-k="${k}" data-a="down" ${k<edit.shots.length-1?'':'disabled'}>↓</button><button class="ghost" data-k="${k}" data-a="rm">Убрать</button></div></div></div>`).join('')}
$('#shots').oninput=e=>{const t=e.target;if(t.dataset.f)edit.shots[t.dataset.k][t.dataset.f]=t.value};
$('#shots').onclick=e=>{const b=e.target.closest('button');if(!b)return;const k=+b.dataset.k,S=edit.shots;
  if(b.dataset.a==='rm')S.splice(k,1);else{const j=b.dataset.a==='up'?k-1:k+1;[S[k],S[j]]=[S[j],S[k]]}drawShots()};
function drawGallery(){$('#gallery').innerHTML=edit.gallery.map((s,k)=>{
  const src=s.preview||'/'+esc(s.src),video=isVideo(s);
  return `<div class="item">${video?`<video src="${src}" controls playsinline preload="metadata"></video>`:`<img src="${src}" alt="">`}
  <div><p class="note">${video?'Видео':'Изображение'} ${k+1}${s.width&&s.height?' · '+s.width+' × '+s.height:''}</p><input data-k="${k}" placeholder="Описание для доступности" value="${esc(s.alt)}">
  <div class="tools"><button class="ghost" data-k="${k}" data-a="up" aria-label="Переместить выше" ${k?'':'disabled'}>↑</button><button class="ghost" data-k="${k}" data-a="down" aria-label="Переместить ниже" ${k<edit.gallery.length-1?'':'disabled'}>↓</button><button class="ghost" data-k="${k}" data-a="rm">Убрать</button></div></div></div>`;
}).join('')}
$('#gallery').oninput=e=>{if(e.target.matches('input'))edit.gallery[+e.target.dataset.k].alt=e.target.value};
$('#gallery').onclick=e=>{const b=e.target.closest('button');if(!b)return;const k=+b.dataset.k,S=edit.gallery;
  if(b.dataset.a==='rm'){const [s]=S.splice(k,1);if(s.preview)URL.revokeObjectURL(s.preview)}else{const j=b.dataset.a==='up'?k-1:k+1;if(j<0||j>=S.length)return;[S[k],S[j]]=[S[j],S[k]]}drawGallery()};
async function prepareGalleryFile(file,allowVideo){
  if(/\.mp4$/i.test(file.name)||file.type==='video/mp4'){
    if(!allowVideo)throw new Error('MP4 можно добавить в разделе «Графический дизайн».');
    checkUploadSize(file);
    const blob=file.type==='video/mp4'?file:new Blob([file],{type:'video/mp4'});
    const preview=URL.createObjectURL(blob),video=document.createElement('video');
    try{
      const dimensions=await new Promise((resolve,reject)=>{
        video.preload='metadata';
        video.onloadedmetadata=()=>video.videoWidth&&video.videoHeight
          ? resolve({width:video.videoWidth,height:video.videoHeight})
          : reject(new Error('В MP4 нет видеодорожки.'));
        video.onerror=()=>reject(new Error('Не удалось прочитать MP4.'));
        video.src=preview;
      });
      return {blob,preview,...dimensions};
    }catch(error){URL.revokeObjectURL(preview);throw error;}
    finally{video.removeAttribute('src');video.load();}
  }
  if(!/^image\/(jpeg|png|webp|gif)$/.test(file.type))throw new Error('Поддерживаются PNG, JPG, WebP и GIF.');
  const blob=await shrink(file),image=await createImageBitmap(blob);
  const dimensions={width:image.width,height:image.height};
  image.close();
  return {blob,preview:URL.createObjectURL(blob),...dimensions};
}
let galleryLoading=false;
$('#galleryFiles').onchange=async e=>{const current=edit,files=[...e.target.files];e.target.value='';if(galleryLoading)return;if(current.gallery.length+files.length>60){$('#galleryStatus').textContent='Можно добавить до 60 изображений. Удалите лишние или выберите меньше файлов.';return;}galleryLoading=true;$('#done').disabled=true;
  try{for(const f of files){
    $('#galleryStatus').textContent='Подготовка: '+f.name;
    const item=await prepareGalleryFile(f,$('#f-section').value==='design');
    if(edit!==current){URL.revokeObjectURL(item.preview);break;}
    current.gallery.push({...item,alt:'',file:0});drawGallery()}
    $('#galleryStatus').textContent='Файлы добавлены. Сохрани проект в черновик.';
  }catch(err){$('#galleryStatus').textContent='Ошибка: '+err.message}finally{galleryLoading=false;$('#done').disabled=mediaLoading()}};
function drawFeats(){$('#feats').innerHTML=edit.feats.map((f,k)=>`<div class="item f"><div><input data-k="${k}" data-f="h" placeholder="Название, например «Импорт выписки»" value="${esc(f.h)}">
  <textarea data-k="${k}" data-f="p" placeholder="Короткое описание" style="min-height:52px;margin-bottom:6px">${esc(f.p)}</textarea>
  <textarea data-k="${k}" data-f="ul" placeholder="Пункты списка — каждый с новой строки (необязательно)" style="min-height:52px">${esc(f.ul)}</textarea>
  <div class="tools"><button class="ghost" data-k="${k}" data-a="up" ${k?'':'disabled'}>↑</button><button class="ghost" data-k="${k}" data-a="down" ${k<edit.feats.length-1?'':'disabled'}>↓</button><button class="ghost" data-k="${k}" data-a="rm">Убрать</button></div></div></div>`).join('')}
$('#feats').oninput=e=>{const t=e.target;if(t.dataset.f)edit.feats[t.dataset.k][t.dataset.f]=t.value};
$('#feats').onclick=e=>{const b=e.target.closest('button');if(!b)return;const k=+b.dataset.k,S=edit.feats;
  if(b.dataset.a==='rm')S.splice(k,1);else{const j=b.dataset.a==='up'?k-1:k+1;[S[k],S[j]]=[S[j],S[k]]}drawFeats()};
$('#addF').onclick=()=>{edit.feats.push({h:'',p:'',ul:''});drawFeats()};
$('#files').onchange=async e=>{
  const current=edit,files=[...e.target.files],status=$('#shotsStatus');
  e.target.value='';
  if(!current||shotsLoading)return;
  shotsLoading=true;
  $('#done').disabled=true;
  status.textContent='';
  try{
    for(const file of files){
      const blob=await shrink(file);
      if(edit!==current)return;
      current.shots.push({blob,preview:URL.createObjectURL(blob),h:'',p:''});
      drawShots();
    }
  }catch(error){if(edit===current)status.textContent=error.message;}
  finally{shotsLoading=false;$('#done').disabled=mediaLoading();}
};

async function shrink(file){
  checkUploadSize(file);
  if(file.type==='image/gif')return window.GalleryMedia.loopGif(file);
  if(/^image\/(jpeg|png|webp)$/.test(file.type))return file;
  const image=await createImageBitmap(file),canvas=document.createElement('canvas');
  canvas.width=image.width;
  canvas.height=image.height;
  canvas.getContext('2d').drawImage(image,0,0);
  image.close();
  for(const quality of [.95,.9,.85,.75,.7]){
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
    if(blob&&blob.size<=maxUploadSize)return blob;
  }
  throw new Error('Не удалось подготовить «'+file.name+'» размером до 20 МБ.');
}

$('#done').onclick=()=>{if(mediaLoading())return;const name=$('#f-name').value.trim();if(!name){$('#f-name').focus();return}
  const old=edit.i==null?null:list[edit.i],p={id:old?.id||Date.now().toString(36)};F.forEach(k=>p[k]=$('#f-'+k).value.trim());if(p.type==='+')p.type='';
  if(p.section==='design'&&p.designLayout==='landing'&&p.link){
    const url=URL.canParse(p.link)?new URL(p.link):null;
    if(!/^https?:\/\//i.test(p.link)||!url||url.username||url.password){
      const input=$('#f-link');
      input.setCustomValidity('Введи полный адрес сайта, например https://example.com.');
      input.reportValidity();
      input.setCustomValidity('');
      return;
    }
    p.link=url.href;
  }
  if(p.section==='llm')p.designProjectId=$('#f-designProjectId').value;
  if(old?.landingMedia?.src&&old.landingMedia.src!==edit.landingMedia?.src)removed.push(old.landingMedia.src);
  if(edit.landingMedia)p.landingMedia={...edit.landingMedia,saved:true};
  for(const {key,enabled,picker,hex} of colorFields){
    if(!enabled.checked)continue;
    if(!hex.reportValidity())return;
    p[key]=picker.value;
  }
  (old?.shots||[]).forEach(s=>{if(!edit.shots.some(n=>n.src===s.src))removed.push(s.src)});
  (old?.gallery||[]).forEach(s=>{if(!edit.gallery.some(n=>n.src===s.src))removed.push(s.src)});p.gallery=edit.gallery;
  const previousLogo=logoSource(old?.logo);
  if(previousLogo&&previousLogo!==logoSource(edit.logo))removed.push(previousLogo);
  if(edit.logo){p.logo=edit.logo;p.logo.saved=true;}
  p.shots=edit.shots;p.features=edit.feats.filter(f=>f.h.trim()).map(f=>({h:f.h.trim(),p:f.p.trim(),ul:f.ul.split('\n').map(x=>x.trim()).filter(Boolean)}));if(old)list[edit.i]=p;else list.push(p);
  edit=null;$('#form').hidden=true;mark();render();renderCats()};
$('#del').onclick=()=>{const p=list[edit.i];if(!confirm('Удалить «'+p.name+'»?'))return;
  projectMedia(p).forEach(s=>s.src&&removed.push(s.src));if(logoSource(p.logo))removed.push(logoSource(p.logo));list.splice(edit.i,1);edit=null;$('#form').hidden=true;mark();render();renderCats()};

const b64=blob=>new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(reader.result.split(',')[1]);
  reader.onerror=()=>reject(reader.error);
  reader.readAsDataURL(blob);
});
let busy=false;
const projectMedia=p=>[...(p.shots||[]),...(p.gallery||[]),...(p.logo?.blob?[p.logo]:[]),...(p.landingMedia?[p.landingMedia]:[])];

async function gitBlobSha(blob){
  const object=new Blob(['blob '+blob.size+'\0',blob]);
  const digest=await crypto.subtle.digest('SHA-1',await object.arrayBuffer());
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}

const transientWriteError=error=>error.connectionLost||[502,503,504].includes(error.status);

async function remoteFile(endpoint){
  try{return await github(endpoint);}
  catch(error){if(error.status!==404)throw error;return null;}
}

async function writeContents(endpoint,body,expectedSha){
  const write=()=>github(endpoint,{method:'PUT',body});
  try{return (await write()).content.sha;}
  catch(error){
    if(!transientWriteError(error))throw error;
    const existing=await remoteFile(endpoint);
    if(existing?.sha===expectedSha)return expectedSha;
    if(existing?.sha!==body.sha)throw new Error('Файл в GitHub изменился во время публикации.');
    return (await write()).content.sha;
  }
}

async function saveWithContentsApi(projectFile,projectSha,media){
  const contentsApi=githubRepo+'/contents/';
  for(const [index,file] of media.entries()){
    if(file.uploaded)continue;
    $('#bmsg').textContent=`Загрузка файла ${index+1} из ${media.length}…`;
    const endpoint=contentsApi+'site/'+file.path;
    const existing=await remoteFile(endpoint);
    if(existing){
      if(existing.sha!==file.sha)throw new Error('Файл уже существует: '+file.path);
    }else{
      await writeContents(endpoint,{branch:'main',message:'Админка: загрузка файла',content:file.contents},file.sha);
    }
    file.uploaded=true;
  }
  $('#bmsg').textContent='Сохранение проектов в GitHub…';
  savedProjectsSha=await writeContents(contentsApi+projectsPath,{
    branch:'main',message:'Админка: обновление проектов',sha:savedProjectsSha,content:projectFile
  },projectSha);
}

async function commitProjects(projects,files){
  const content='window.CUSTOM='+JSON.stringify(projects,null,1)+';\nwindow.CATS='+JSON.stringify(cats)+';\nwindow.EXPERIENCE='+JSON.stringify(experience)+';\n';
  const contentBlob=new Blob([content]);
  const newProjectsSha=await gitBlobSha(contentBlob);
  const ref=await github(githubRepo+'/git/ref/heads/main');
  const head=ref.object.sha;
  const currentFile=await github(githubRepo+'/contents/'+projectsPath+'?ref='+head);
  if(currentFile.sha!==savedProjectsSha){
    if(currentFile.sha===newProjectsSha){savedProjectsSha=newProjectsSha;return;}
    draftConflict=true;
    throw new Error('Проекты обновились в GitHub. Сбрось устаревший черновик, чтобы загрузить последние версии.');
  }

  const pathsInUse=new Set(projects.flatMap(project=>[project.logo,project.landingMedia?.src,...project.shots.map(shot=>shot.src),...project.gallery.map(item=>item.src)]));
  const deletions=[...new Set(removed)].filter(path=>mediaPath.test(path)&&!pathsInUse.has(path)&&!files.some(file=>file.path===path));
  const media=files.filter(file=>pathsInUse.has(file.path));
  const projectFile=await b64(contentBlob);
  if((!media.length&&!deletions.length)||media.reduce((size,file)=>size+file.contents.length,0)>8_000_000){
    await saveWithContentsApi(projectFile,newProjectsSha,media);
    return;
  }
  let result;
  try{
    result=await github('/graphql',{method:'POST',body:{
      query:`mutation SaveProjects($input: CreateCommitOnBranchInput!) {
        createCommitOnBranch(input: $input) { commit { oid } }
      }`,
      variables:{input:{
        branch:{repositoryNameWithOwner:'qwekurasa/qwekurasa.github.io',branchName:'main'},
        expectedHeadOid:head,
        message:{headline:'Админка: обновление проектов'},
        fileChanges:{
          additions:[{path:projectsPath,contents:projectFile},...media.map(file=>({path:'site/'+file.path,contents:file.contents}))],
          deletions:deletions.map(path=>({path:'site/'+path}))
        }
      }}
    }});
  }catch(error){
    if(error.status!==403&&error.status!==413&&!transientWriteError(error))throw error;
    if(transientWriteError(error)){
      const latest=await github(githubRepo+'/contents/'+projectsPath);
      if(latest.sha===newProjectsSha){savedProjectsSha=newProjectsSha;return;}
      if(latest.sha!==savedProjectsSha)throw new Error('Проекты в GitHub изменились во время публикации.');
    }
  }
  if(!result||result.errors?.some(error=>error.type==='FORBIDDEN'||error.type==='INSUFFICIENT_SCOPES')){
    // Publish the data last so the live portfolio always references uploaded files.
    await saveWithContentsApi(projectFile,newProjectsSha,media);
    return;
  }
  if(!result.data?.createCommitOnBranch?.commit?.oid)throw new Error(result.errors?.[0]?.message||'GitHub не сохранил изменения.');
  savedProjectsSha=newProjectsSha;
}

async function publish(){if(busy||!dirty||draftConflict||$('#save-token').disabled)return;busy=true;$('#app').inert=true;$('#publish').hidden=true;$('#discard-draft').hidden=true;const files=pending;
  try{
    await draftWrite.catch(()=>{});
    let n=0,total=list.reduce((a,p)=>a+projectMedia(p).filter(s=>s.blob&&!files.some(file=>file.path===s.src)).length,0);
    for(const p of list)for(const s of projectMedia(p))if(s.blob&&!files.some(file=>file.path===s.src)){$('#bmsg').textContent=`Подготовка фото ${++n}/${total}…`;
      const path=`img/${p.id}/${crypto.randomUUID()}.${{'image/jpeg':'jpg','image/png':'png','image/gif':'gif','video/mp4':'mp4'}[s.blob.type]||'webp'}`;
      if(!mediaPath.test(path))throw new Error('Некорректный путь изображения.');
      files.push({path,contents:await b64(s.blob),sha:await gitBlobSha(s.blob)});s.src=path}
    $('#bmsg').textContent='Публикация…';
    const clean=list.map(p=>({...p,logo:logoSource(p.logo)||undefined,features:p.features||[],shots:(p.shots||[]).map(s=>({src:s.src,h:s.h||'',p:s.p||''})),gallery:(p.gallery||[]).map(s=>({src:s.src,alt:s.alt||'',file:Math.max(0,Math.min(2,Math.floor(Number(s.file)||0))),width:s.width||0,height:s.height||0}))}));
    clean.forEach(p=>{
      if(!p.landingMedia)return;
      const {src,width,height}=p.landingMedia;
      p.landingMedia={src,width,height};
    });
    await commitProjects(clean,files);
    for(const project of list)for(const media of projectMedia(project))delete media.blob;
    removed=[];pending=[];dirty=false;draftBase=savedProjectsSha;draftSaved=true;
    await window.AdminDevice.forgetDraft().catch(()=>{});
    $('#bmsg').textContent='Сохранено. GitHub Pages публикует обновление.';setTimeout(()=>{if(!dirty)$('#bar').hidden=true},6000);render()}
  catch(e){
    const step=$('#bmsg').textContent.replace(/…$/,'');
    showDraftStatus();
    $('#bmsg').textContent=e.connectionLost?step+' — связь с GitHub прервалась. '+(draftSaved?'Черновик сохранён. ':'')+'Можно нажать «Опубликовать» ещё раз.':'Ошибка: '+e.message;
  }
  finally{$('#app').inert=false;busy=false}}
$('#publish').onclick=publish;
$('#discard-draft').onclick=async()=>{
  if(busy||!confirm('Удалить неопубликованные правки на этом устройстве?'))return;
  busy=true;
  $('#app').inert=true;
  $('#discard-draft').disabled=true;
  $('#publish').disabled=true;
  try{
    await draftWrite.catch(()=>{});
    await window.AdminDevice.forgetDraft();
    dirty=false;draftSaved=true;busy=false;
    location.reload();
  }catch(error){showDraftStatus();$('#bmsg').textContent='Не удалось сбросить черновик. '+error.message}
  finally{busy=false;$('#app').inert=false;$('#discard-draft').disabled=false;}
};
addEventListener('beforeunload',e=>{if(busy||!draftSaved)e.preventDefault()});
window.AdminDevice.load().then(savedToken=>{
  if(savedToken&&!token&&!$('#pw').value)login(savedToken);
}).catch(()=>{});

const experienceEditor = $('#experience-editor');
const jobList = $('#jobs');

function jobRow(job = {}) {
  const row = $('#job-template').content.firstElementChild.cloneNode(true);
  for (const field of row.querySelectorAll('[name]')) field.value = job[field.name] || '';
  return row;
}

$('#open-experience').onclick = () => {
  jobList.replaceChildren(...experience.map(jobRow));
  experienceEditor.showModal();
  experienceEditor.scrollTop = 0;
};
$('#close-experience').onclick = () => experienceEditor.close();
$('#add-job').onclick = () => {
  const row = jobRow();
  jobList.prepend(row);
  row.querySelector('input').focus();
  experienceEditor.scrollTop = 0;
};
jobList.onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  const row = button.closest('section');
  const action = button.dataset.action;
  if (action === 'remove') row.remove();
  if (action === 'up' && row.previousElementSibling) row.previousElementSibling.before(row);
  if (action === 'down' && row.nextElementSibling) row.nextElementSibling.after(row);
};
$('#experience-form').onsubmit = event => {
  event.preventDefault();
  experience = [...jobList.children].map(row => ({
    title: row.querySelector('[name=title]').value.trim(),
    period: row.querySelector('[name=period]').value.trim(),
    description: row.querySelector('[name=description]').value.trim()
  }));
  mark();
  experienceEditor.close();
};
