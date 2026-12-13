// Run with "node tools/check-wa.cjs". No network, package install or checkout required.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root,name),'utf8');
const mem = new Map();
const ctx = vm.createContext({
  navigator: { language:'ja-JP' }, document:{documentElement:{}},
  localStorage:{getItem:k=>mem.get(k)??null, setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)},
  fetch:async name=>({ok:true,json:()=>JSON.parse(read(name))}),
});
ctx.window=ctx;
for(const lib of ['data','i18n','commerce'])vm.runInContext(read('js/'+lib+'.js'),ctx);
const {Catalog,I18N,Commerce:{Cart,Coupon}}=ctx;
const selected=[1,2,3,4,9,11,12,13,14,15,19,20];
const box=[2,4,11,13,15,20];
const styles=['hoodie','sweat','tee','long'];
const check = f=>assert.ok(fs.statSync(path.join(root,f)).size>0,'Missing '+f);
(async()=>{
 const {products,byId,shop,geo}=await Catalog.load();
 assert.equal(shop.mode,'test');
 assert.equal(shop.commerce.provider,'test');
 assert.equal(new Set(products.map(p=>p.id)).size,products.length);
 assert.equal(products.filter(p=>p.waNo).length,96);
 const seen=new Set();let prev;
 for(const [i,p] of products.entries()) {
   assert.equal(p.index,i);
   if(prev!==p.design){assert.ok(!seen.has(p.design),'Scattered group '+p.design);seen.add(p.design);prev=p.design;}
   for(const face of ['front','back']) {check(p[face]);check(Catalog.tex(p.id,face));}
   assert.ok(geo[p.geometryTemplate||p.id],p.id);
   assert.ok(Catalog.resolve(p.id).length,p.id);
   for (const image of Catalog.resolve(p.id)) check(image.src);
   if(!p.waNo) continue;
   const n=selected[Math.floor(i/8)], s=styles[Math.floor((i%8)/2)], c=i%2?'white':'black';
   assert.equal(p.waNo,n);assert.equal(p.style,s);assert.equal(p.color,c);
   assert.equal(p.id,'wa-'+String(n).padStart(2,'0')+'-'+s+'-'+c);
   assert.equal(p.frontPrint,box.includes(n)?'box':'script');
   assert.equal(p.rackView,'back');assert.equal('catalog/'+p.collectionImage,p.back);
   assert.equal(Catalog.resolve(p.id)[0].src,'catalog/display/pair-'+p.id+'.webp');
   assert.equal(Catalog.resolve(p.id)[0].kind,'cg');
   assert.equal(Catalog.resolve(p.id)[0].view,'back');
   assert.equal(p.price,({hoodie:17200,sweat:null,tee:10500,long:null})[s]);
   for(const size of Catalog.sizesOf(p)) assert.ok(Catalog.measurements(p,size).sleeve>0);
   for(const lang of ['en','ja']) {I18N.set(lang);assert.notEqual(I18N.t(s),s);assert.ok(!I18N.yen(p.price).includes('NaN'));if(!p.price)assert.ok(!I18N.yen(p.price).includes('¥0'));}
 }
 Cart.load(byId);
 assert.equal(Cart.add(byId['wa-01-sweat-black'],'S'),null);
 assert.equal(Cart.add(byId['wa-15-long-white'],'L'),null);
 assert.equal(Cart.lines.length,0);
 Cart.add(byId['wa-03-tee-white'],'L'); Cart.add(byId['wa-19-hoodie-black'],'M');
 assert.equal(Cart.subtotal(),27700);
 assert.equal(Coupon.evaluate('GRJD10',Cart.subtotal(),'JP',Date.UTC(2026,11,13)).amount,2770);
 console.log('OK:',products.length,'items in',seen.size,'ordered groups. 96 WA options. Front/back files, CG, sizing, JPY, unpriced cart guard, coupon and test mode verified.');
})().catch(e=>{console.error(e);process.exitCode=1;});
