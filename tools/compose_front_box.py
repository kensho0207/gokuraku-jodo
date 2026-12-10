import json, numpy as np
from PIL import Image
from scipy import ndimage as ndi
C='/home/claude/gokuraku-jodo/catalog/'; import sys
IN=sys.argv[1]+'/'; OUT=sys.argv[2]+'/'   # 使い方: python3 tools/compose_front_box.py <デザインデータのフォルダ> <出力先>
P={p['id']:p for p in json.load(open(C+'products.json'))}
G=json.load(open(C+'geo.json'))
WAVE=Image.open(IN+'box-wave.png').convert('RGBA'); LAND=Image.open(IN+'box-landscape.jpg').convert('RGBA')

def garment_mask(im):
    a=np.asarray(im.convert('RGBA')); return a[...,3]>200
def put_print(base, art, cx, top, width, fabric):
    """布の陰影を残してプリントを載せる（服の範囲だけ）"""
    W,H=base.size
    w=int(width*W); h=int(art.size[1]*w/art.size[0])
    art=art.resize((w,h),Image.LANCZOS)
    x=int(cx*W-w/2); y=int(top*H)
    b=np.asarray(base).astype(np.float32); A=np.asarray(art).astype(np.float32)
    reg=b[y:y+h, x:x+w]
    lum=reg[...,:3].mean(-1,keepdims=True); flum=max(1.0,float(np.mean(fabric)))
    shade=np.clip(lum/flum,0.72,1.08)
    alpha=(A[...,3:4]/255.0)*(reg[...,3:4]/255.0)
    rgb=np.clip(A[...,:3]*shade,0,255)
    reg[...,:3]=rgb*alpha+reg[...,:3]*(1-alpha)
    b[y:y+h,x:x+w]=reg
    return Image.fromarray(b.astype(np.uint8),'RGBA'), (x,y,w,h)

def front_box(src_id, face, art, kind):
    base=Image.open(C+P[src_id][face]).convert('RGBA')
    g=G[src_id]; hook=P[src_id][face+'Hook']
    fabric=g[face+'Fabric']
    collar=g[face+'CollarY']; bw=g[face+'BodyW']*(0.72 if kind=='hoodie' else 1)
    bb=g['bbox']; gw=bb[2]-bb[0]; gh=bb[3]-bb[1]
    if kind=='hoodie':
        width=0.235*gw; top=bb[1]+0.33*gh           # 着用写真：袖まで含めた幅の約24%、紐の先より下
    else:
        width=0.24*gw; top=bb[1]+0.20*gh            # 白T商品画像：袖まで含めた幅の24%、上から20%
    return put_print(base, art, hook[0], top, width, fabric)

def extract_back_art(src_id):
    """パーカー背面の絵柄（布色との差）を切り出す。顔や白い花など布色に近い部分は穴埋めで残す"""
    im=Image.open(C+P[src_id]['back']).convert('RGBA'); a=np.asarray(im).astype(np.float32)
    fab=np.array(G[src_id]['backFabric'],np.float32)
    rgb=a[...,:3]; lum=rgb.mean(-1); sat=(rgb.max(-1)-rgb.min(-1))/np.maximum(rgb.max(-1),1)
    diff=np.abs(rgb-fab).sum(-1)
    if fab.mean()>128:   # 白地：灰色の陰影（フードの線）は除き、色のある部分と黒い文字だけ
        m=((diff>60)&(sat>0.14))|(lum<100)
    else:                # 黒地
        m=(diff>90)
    m&=a[...,3]>200
    H=a.shape[0]; m[:int(H*0.20)]=False
    yy,xx=np.mgrid[-2:3,-2:3]; dk=(xx**2+yy**2)<=4
    core=ndi.binary_opening(m,structure=dk)
    lab,n=ndi.label(ndi.binary_dilation(core,iterations=8))
    W=a.shape[1]; cxs=ndi.center_of_mass(core,lab,range(1,n+1)); sizes=ndi.sum(core,lab,range(1,n+1))
    keep=[i+1 for i,(sz,c) in enumerate(zip(sizes,cxs)) if sz>300 and abs(c[1]/W-P[src_id]['backHook'][0])<0.22]
    mm=np.isin(lab,keep)&m
    yy,xx=np.mgrid[-6:7,-6:7]; dk6=(xx**2+yy**2)<=36
    ys,xs=np.where(mm); y0=ys.min(); y1=ys.max()
    kb=y0+int((y1-y0)*0.15)                      # 文字の帯：穴埋めしない
    closed=ndi.binary_closing(mm,structure=dk6,iterations=1)
    holes=ndi.binary_fill_holes(closed)&~closed
    hl,hn=ndi.label(holes); hs=ndi.sum(holes,hl,range(1,hn+1))
    small=np.isin(hl,[i+1 for i,v in enumerate(hs) if v<3000])   # 顔・白い花びら程度の小さい穴だけ埋める
    body=closed|small
    mm=np.where(np.arange(a.shape[0])[:,None]<kb, mm, body)
    ys,xs=np.where(mm); x0,x1,y0,y1=xs.min(),xs.max(),ys.min(),ys.max()
    soft=ndi.gaussian_filter(mm.astype(np.float32),0.8)
    out=a.copy(); out[...,3]=np.clip(soft*255,0,255)*(a[...,3]/255)
    art=Image.fromarray(out.astype(np.uint8),'RGBA').crop((x0,y0,x1+1,y1+1))
    g=G[src_id]; bw=g['backBodyW']*0.72
    rel_w=(x1-x0)/im.size[0]/bw; rel_top=(y0/im.size[1]-g['backCollarY'])/bw
    cx=((x0+x1)/2/im.size[0]-P[src_id]['backHook'][0])/bw
    return art, rel_w, rel_top, cx

def recolor_kanji(art, dark_kanji, color):
    """上部の『極楽浄土』の文字色を地に合わせて変える（黒地に黒字／白地に生成り字を避ける）"""
    a=np.asarray(art).astype(np.float32).copy(); H=a.shape[0]
    band=np.zeros(a.shape[:2],bool); band[:int(H*0.11)]=True
    rgb=a[...,:3]; lum=rgb.mean(-1); sat=(rgb.max(-1)-rgb.min(-1))/np.maximum(rgb.max(-1),1)
    k=((lum<110)&(sat<0.25)) if dark_kanji else ((lum>165)&(sat<0.4))
    k&=band
    k=ndi.binary_dilation(k,iterations=1)&band&(a[...,3]>10)
    a[k,0],a[k,1],a[k,2]=color
    return Image.fromarray(a.astype(np.uint8),'RGBA')

def back_art(base_id, art_info):
    art, rel_w, rel_top, cx = art_info
    base=Image.open(C+P[base_id]['back']).convert('RGBA'); g=G[base_id]
    bw=g['backBodyW']; hook=P[base_id]['backHook']
    width=min(rel_w*bw*0.96, 0.62*bw)
    return put_print(base, art, hook[0]+cx*bw, g['backCollarY']+rel_top*bw*0.85+0.02, width, g['backFabric'])

res={}
im,box=front_box('oiran','front',WAVE,'hoodie'); im.save(OUT+'oiran-front.png'); res['oiran-front']=box
im,box=front_box('musha','front',LAND,'hoodie'); im.save(OUT+'musha-front.png'); res['musha-front']=box
oiran_art=extract_back_art('oiran'); momo_art=extract_back_art('musha')
oiran_art[0].save(OUT+'_art-oiran.png'); momo_art[0].save(OUT+'_art-momotaro.png')
for design,art,boxart in [('oiran',oiran_art,WAVE),('momotaro',momo_art,LAND)]:
    for color in ['white','black']:
        base='grjd-tee-'+color      # 無地の裏面を土台にする
        # 表：無地の裏面画像を土台に胸のボックス
        b=Image.open(C+P[base]['back']).convert('RGBA'); g=G[base]; hook=P[base]['backHook']
        bb=g['bbox']; gw=bb[2]-bb[0]; gh=bb[3]-bb[1]
        im,box=put_print(b, boxart, hook[0], bb[1]+0.20*gh, 0.24*gw, g['backFabric'])
        im.save(OUT+f'{design}-tee-{color}-front.png'); res[f'{design}-tee-{color}-front']=box
        info=art
        if design=='oiran' and color=='black': info=(recolor_kanji(art[0],True,(236,226,204)),)+art[1:]
        if design=='momotaro' and color=='white': info=(recolor_kanji(art[0],False,(24,22,22)),)+art[1:]
        im,box=back_art(base, info); im.save(OUT+f'{design}-tee-{color}-back.png'); res[f'{design}-tee-{color}-back']=box
print(json.dumps(res))
