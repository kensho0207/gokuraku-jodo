'use strict';
const $ = id => document.getElementById(id);
const repo = 'kensho0207/gokuraku-jodo';
const apiRoot = 'https://api.github.com/repos/' + repo;
let head, products, media, launch, dirty = false, busy = false;
const preview = location.hostname !== 'kensho0207.github.io' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1';
const faces = ['front','back','pair'];
const captions = { front:'表', back:'裏', pair:'男女の着用CG' };
async function json(url, options) {
  const res = await fetch(url, {cache:'no-store', ...options});
  if (!res.ok) throw new Error('通信エラー ' + res.status + '。権限・ネット接続・更新競合を確認してください。');
  return res.json();
}
function api(path, method = 'GET', body) {
  const headers = {'Accept':'application/vnd.github+json'};
  if ($('key').value) headers.Authorization = 'Bearer ' + $('key').value.trim();
  if (body) headers['Content-Type'] = 'application/json';
  return json(apiRoot + path, {method,headers,body:body ? JSON.stringify(body) : undefined});
}
function option(value,label) {return new Option(label,value);}
const chosen = () => products.find(p => p.id === $('pick').value);
const template = () => products.find(p => p.id === $('base').value);
function garment(p) {
  const spec = launch.products.find(x => x.id === p.id) || {};
  return {style:p.style || spec.style, color:p.color || spec.color};
}
function fill() {
  const p = chosen(), source = p || template();
  $('baseLabel').hidden = !!p;
  $('titleJa').value = p?.name || '';
  $('titleEn').value = p?.nameEn || '';
  $('price').value = source.price;
  $('face').value = source.rackView;
  for (const side of faces) {
    const input = $(side), preview = $(side+'Preview');
    input.value = ''; input.required = !p;
    const src = side === 'pair' ? media.products.find(x=>x.productId===source.id)?.items.find(x=>x.kind==='cg')?.src : source[side];
    if (src && (p || side !== 'pair')) {
      preview.src = '../catalog/'+src; preview.hidden = false;
    } else {preview.removeAttribute('src'); preview.hidden = true;}
  }
  dirty = false;
}
for (const side of faces) {
  const label = document.createElement('label'), img = new Image(), input = document.createElement('input');
  img.id = side+'Preview'; img.alt = captions[side]+'の見本';
  input.type = 'file'; input.id = side; input.accept = 'image/png,image/webp,image/jpeg';
  label.append(captions[side], img, input); $('pictures').append(label);
  input.onchange = () => {
    if (!input.files[0]) return;
    const url = URL.createObjectURL(input.files[0]); img.onload = () => URL.revokeObjectURL(url);
    img.src = url; img.hidden = false;
  };
}
async function start() {
  $('save').disabled = true;
  let data;
  try {
    if (preview) throw new Error('preview');
    const ref = await api('/git/ref/heads/main'); head = ref.object.sha;
    data = await Promise.all(['products.json','media.json','launch-inputs.template.json'].map(async file => {
      const result = await api('/contents/catalog/'+file+'?ref='+head);
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(result.content), c=>c.charCodeAt(0))));
    }));
  } catch {
    head = null;
    data = await Promise.all(['products.json','media.json','launch-inputs.template.json'].map(file=>json('../catalog/'+file)));
    $('status').textContent = '公開版の商品を表示しています。GitHubへ接続できた状態で再読み込みすると保存できます。';
  }
  [products,media,launch] = data;
  if (preview) {
    $('key').closest('details').hidden = true;
    $('status').textContent = '確認用のカタログです。ここでの編集は公開サイトには保存されません。';
  }
  const label = p => p.waNo ? [String(p.waNo).padStart(2,'0'),p.name,({hoodie:'パーカー',sweat:'トレーナー',tee:'半袖T',long:'ロンT'})[p.style],p.color==='black'?'黒':'白'].join('  ') : p.name;
  const models = new Set();
  $('pick').replaceChildren(...products.map(p=>option(p.id,label(p))),option('', '＋ 新しい商品を追加'));
  $('base').replaceChildren(...products.filter(p=>{const k=p.geometryTemplate||p.id;if(models.has(k))return false;models.add(k);return true;}).map(p=>option(p.id,label(p))));
  fill(); $('save').disabled = !head;
}
let currentPick;
$('pick').onfocus = () => {currentPick = $('pick').value;};
$('pick').onchange = () => {
  if (dirty && !confirm('入力中の変更を破棄して商品を切り替えますか？')) {$('pick').value=currentPick;return;}
  currentPick=$('pick').value; fill();
};
$('base').onchange = () => {const p=template(); $('price').value=p.price; for(const f of ['front','back']) if(!$(f).files.length) $(f+'Preview').src='../catalog/'+p[f];};
$('fields').oninput = e => {if(e.target.id!=='key')dirty=true;};
window.onbeforeunload = e => {if(dirty){e.preventDefault();e.returnValue='';}};
async function raster(file, limit, square) {
  const img = await createImageBitmap(file);
  const ratio = Math.min(limit/img.width,limit/img.height,square ? Infinity : 1);
  const w=Math.max(1,Math.round(img.width*ratio)), h=Math.max(1,Math.round(img.height*ratio));
  const c=document.createElement('canvas'); c.width=square?limit:w; c.height=square?limit:h;
  c.getContext('2d').drawImage(img,(c.width-w)/2,(c.height-h)/2,w,h); img.close();
  const url=c.toDataURL('image/webp',.93);
  if(!url.startsWith('data:image/webp;')) throw new Error('WebP書き出しに対応したブラウザで開いてください。');
  return url.split(',')[1];
}
async function publish() {
  const original=chosen(), model=original || template();
  const id=original?.id || 'item-'+crypto.randomUUID();
  const p=original ? {...original} : {id,...garment(model),geometryTemplate:model.geometryTemplate||model.id,frontHook:model.frontHook,backHook:model.backHook,purchaseUrl:null};
  p.name=$('titleJa').value.trim(); p.nameEn=$('titleEn').value.trim();
  p.price=Number($('price').value); p.rackView=$('face').value;
  if(!p.name)throw new Error('商品名を入力してください。');
  const latest = await api('/git/ref/heads/main');
  if(latest.object.sha!==head)throw new Error('ほかの更新があります。ページを再読み込みして変更を確認してください。');
  const commit=await api('/git/commits/'+head), tree=[];
  function entry(path,fields){tree.push({path:'catalog/'+path,mode:'100644',type:'blob',...fields});}
  async function imageEntry(path,content){
    const blob=await api('/git/blobs','POST',{encoding:'base64',content}); entry(path,{sha:blob.sha});
  }
  for(const side of ['front','back']){
    const file=$(side).files[0]; if(!file)continue;
    p[side]='assets/'+id+'-'+side+'.webp';
    await imageEntry(p[side],await raster(file,1200,false));
    await imageEntry('tex/'+id+'-'+side+'.webp',await raster(file,512,true));
  }
  // Use the actual selected product face in the collection when its artwork changes.
  if(!original || $(p.rackView).files[0] || original.rackView!==p.rackView)p.collectionImage=p[p.rackView];
  const updated=products.filter(x=>x.id!==id);
  if(original)updated.splice(products.indexOf(original),0,p); else updated.push(p);
  entry('products.json',{content:JSON.stringify(updated,null,2)+'\n'});
  if($('pair').files[0]){
    const src='display/pair-'+id+'.webp';
    await imageEntry(src,await raster($('pair').files[0],1600,false));
    const items=[{kind:'cg',view:p.rackView,src,labelJa:'男女の着用イメージ（CG）',labelEn:'Two-model styling preview (CG)'}];
    const changes={...media,products:[...media.products.filter(x=>x.productId!==id),{productId:id,items}]};
    entry('media.json',{content:JSON.stringify(changes,null,2)+'\n'});
  }
  const nextTree=await api('/git/trees','POST',{base_tree:commit.tree.sha,tree});
  const next=await api('/git/commits','POST',{message:'商品更新 '+p.name,tree:nextTree.sha,parents:[head]});
  await api('/git/refs/heads/main','PATCH',{sha:next.sha,force:false});
  return id;
}
$('editor').onsubmit = async e => {
  e.preventDefault(); if(busy || !head)return;
  if(!$('key').value.trim()){document.querySelector('details').open=true;$('key').focus();$('status').textContent='更新用トークンを入力してください。';return;}
  if(!confirm('「'+$('titleJa').value+'」をGitHubに保存し、公開サイトを更新しますか？'))return;
  busy=true;$('fields').disabled=true;$('pick').disabled=true;$('status').textContent='公開用の変更を保存中…';
  try{
    const id=await publish();dirty=false;
    await start();$('pick').value=id;fill();$('status').textContent='GitHubに保存しました。Pagesの公開処理後にショップへ反映されます。';
  }catch(err){$('status').textContent=err.message;}
  finally{busy=false;$('fields').disabled=false;$('pick').disabled=false;}
};
start().catch(err=>{$('status').textContent=err.message;});
