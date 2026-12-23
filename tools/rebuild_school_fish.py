#!/usr/bin/env python3
"""Rebuild the texture of a scanned school fish so it has no ragged patches.

Decimating a scan breaks its texture into hundreds of islands a few texels wide. Mipmaps and
JPEG then blend each island with its neighbours, and the fish shows wrong-coloured triangles.
This projects the well-covered texels onto one side view per flank, fills the gaps from the
other flank and from nearby colour, and welds the old seams.

Run it on the decimated scans, not on files it already wrote:
  uv run --with numpy --with scipy --with pillow python tools/rebuild_school_fish.py \
    <scan folder> <output folder> angelfish wrasse grouper parrotfish
"""
import sys,json,struct,io
import numpy as np
from PIL import Image
from scipy import ndimage as nd
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
CT={5121:np.uint8,5123:np.uint16,5125:np.uint32,5126:np.float32}; NC={'SCALAR':1,'VEC2':2,'VEC3':3}
def load(path):
    d=open(path,'rb').read(); l=struct.unpack('<I',d[12:16])[0]; return json.loads(d[20:20+l]), d[28+l:]
def acc(j,b,i):
    a=j['accessors'][i]; v=j['bufferViews'][a['bufferView']]; o=v.get('byteOffset',0)+a.get('byteOffset',0)
    return np.frombuffer(b,CT[a['componentType']],a['count']*NC[a['type']],o).reshape(a['count'],-1)
def islands(idx,n):
    e=np.concatenate([idx[:,[0,1]],idx[:,[1,2]]]); return connected_components(coo_matrix((np.ones(len(e)),(e[:,0],e[:,1])),(n,n)),directed=False)[1]
W=1024
def raster(tri,h,w):
    """yield (ys,xs,bary) for a triangle given in pixel coordinates"""
    x0,y0=np.floor(tri.min(0)).astype(int);x1,y1=np.ceil(tri.max(0)).astype(int)
    x0,y0=max(x0,0),max(y0,0);x1,y1=min(x1,w-1),min(y1,h-1)
    if x1<x0 or y1<y0:return None
    a,b,c=tri;den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1])
    if abs(den)<1e-9:return None
    ys,xs=np.mgrid[y0:y1+1,x0:x1+1]
    l0=((b[1]-c[1])*(xs-c[0])+(c[0]-b[0])*(ys-c[1]))/den;l1=((c[1]-a[1])*(xs-c[0])+(a[0]-c[0])*(ys-c[1]))/den;l2=1-l0-l1
    m=(l0>=-1e-4)&(l1>=-1e-4)&(l2>=-1e-4)
    return ys[m],xs[m],np.stack([l0[m],l1[m],l2[m]],1)
def samp(img,u,v):
    h,w=img.shape[:2];c=np.stack([v*h-.5,u*w-.5])
    return np.stack([nd.map_coordinates(img[...,k],c,order=1,mode='nearest') for k in range(img.shape[2])],1)
def inpaint(rgb,wt):
    """push-pull fill: coarse levels fill what fine levels lack"""
    if min(wt.shape)<=2:
        return np.broadcast_to((rgb*wt[...,None]).sum((0,1))/max(wt.sum(),1e-6),rgb.shape).copy()
    h,w=wt.shape;H,Wd=(h+1)//2,(w+1)//2
    pw=np.zeros((H*2,Wd*2));pc=np.zeros((H*2,Wd*2,3));pw[:h,:w]=wt;pc[:h,:w]=rgb*wt[...,None]
    sw=pw.reshape(H,2,Wd,2).sum((1,3));sc=pc.reshape(H,2,Wd,2,3).sum((1,3))
    low=inpaint(sc/np.maximum(sw,1e-6)[...,None],np.minimum(sw,1))
    up=np.stack([nd.zoom(low[...,k],2,order=1)[:h,:w] for k in range(3)],2)
    return rgb*wt[...,None]+up*(1-wt[...,None])
def rebuild(n,src,out):
    j,b=load(f'{src}/{n}.glb')
    assert not any(k in nd_ for nd_ in j['nodes'] for k in('rotation','scale','translation','matrix')),j['nodes']
    Ps,Ns,Is,Us,Ws,Tx=[],[],[],[],[],[];off=0
    for m in j['meshes']:
      for p in m['primitives']:
        P=acc(j,b,p['attributes']['POSITION']);N=acc(j,b,p['attributes']['NORMAL']);U=acc(j,b,p['attributes']['TEXCOORD_0'])%1.0000001;I=acc(j,b,p['indices']).reshape(-1,3).astype(int)
        mt=j['materials'][p['material']];im=j['images'][j['textures'][mt['pbrMetallicRoughness']['baseColorTexture']['index']]['source']];v=j['bufferViews'][im['bufferView']]
        img=np.asarray(Image.open(io.BytesIO(b[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']])).convert('RGB')).astype(float)
        h,w=img.shape[:2];lab=islands(I,len(P))[I[:,0]]+1;K=4;L=np.zeros((h*K,w*K),int)
        for t in range(len(I)):
            r=raster(U[I[t]]*[w*K,h*K]-.5,h*K,w*K)
            if r:L[r[0],r[1]]=lab[t]
        edge=(nd.maximum_filter(L,3)!=L)|(nd.minimum_filter(L,3)!=L)
        dist=nd.distance_transform_edt(~edge)/K*(L>0)
        Ps.append(P);Ns.append(N);Is.append(I+off);off+=len(P)
        Us+=[U[t] for t in I];Tx+=[(img,dist[...,None])]*len(I)
    P,N,I=np.concatenate(Ps),np.concatenate(Ns),np.concatenate(Is)
    y0,y1=P[:,1].min(),P[:,1].max();x0,x1=P[:,0].min(),P[:,0].max();pad=8
    sc=min((W-2*pad)/(x1-x0),(W/2-2*pad)/(y1-y0))
    px=np.stack([(P[:,0]-x0)*sc+pad,(y1-P[:,1])*sc+pad],1);H=W//2
    side=(N[I][:,:,2].sum(1)<0).astype(int)
    col=np.zeros((2,H,W,3));best=np.zeros((2,H,W));dep=np.full((2,H,W),-9.)
    # nearest surface first, then the best-covered source texel within a small depth of it
    for ps in(0,1):
      for t in range(len(I)):
        r=raster(px[I[t]],H,W)
        if not r:continue
        ys,xs,ba=r;s=side[t];z=ba@P[I[t],2]*(1-2*s)
        if ps==0: dep[s,ys,xs]=np.maximum(dep[s,ys,xs],z);continue
        uv=ba@Us[t];q=samp(Tx[t][1],uv[:,0],uv[:,1])[:,0]
        ok=(z>dep[s,ys,xs]-.012)&(q>best[s,ys,xs])&(q>.8)
        if ok.any():
            best[s,ys[ok],xs[ok]]=q[ok];col[s,ys[ok],xs[ok]]=samp(Tx[t][0],uv[ok,0],uv[ok,1])
    w=np.clip((best-.8)/2.5,0,1);sil=(dep>-9).any(0)
    cov=[(w[s]>.3)[dep[s]>-9].mean() for s in(0,1)]
    res=[]
    for s in(0,1):
        o=1-s;a=nd.gaussian_filter(w[s],1.2)*(w[s]>0);bb=w[o]*(1-a)*.9
        tot=a+bb;c=(col[s]*a[...,None]+col[o]*bb[...,None])/np.maximum(tot,1e-6)[...,None]
        res.append(inpaint(c,np.clip(tot,0,1)))
    tex=np.clip(np.concatenate(res),0,255).astype(np.uint8)
    # weld on position and side: the old seams are gone
    key=np.concatenate([np.round(P[I.ravel()],5),np.repeat(side,3)[:,None]],1)
    uq,inv=np.unique(key,axis=0,return_inverse=True);inv=inv.ravel()
    nn=np.zeros((len(uq),3));np.add.at(nn,inv,N[I.ravel()]);nn/=np.maximum(np.linalg.norm(nn,axis=1),1e-9)[:,None]
    pp=uq[:,:3];uu=np.stack([((pp[:,0]-x0)*sc+pad+.5)/W,((y1-pp[:,1])*sc+pad+.5+uq[:,3]*H)/W],1)
    ii=inv.reshape(-1,3);ii=ii[(ii[:,0]!=ii[:,1])&(ii[:,1]!=ii[:,2])&(ii[:,0]!=ii[:,2])]
    bio=io.BytesIO();Image.fromarray(tex).save(bio,'JPEG',quality=86)
    parts=[pp.astype('<f4').tobytes(),nn.astype('<f4').tobytes(),uu.astype('<f4').tobytes(),ii.astype('<u2').tobytes(),bio.getvalue()]
    bv=[];blob=b''
    for q in parts:
        blob+=b'\0'*(-len(blob)%4);bv.append({'buffer':0,'byteOffset':len(blob),'byteLength':len(q)});blob+=q
    blob+=b'\0'*(-len(blob)%4)
    g={'asset':{'version':'2.0','generator':'rebuild_school_fish.py'},'extensionsUsed':['KHR_materials_unlit'],'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'mesh':0,'name':n}],
     'meshes':[{'primitives':[{'attributes':{'POSITION':0,'NORMAL':1,'TEXCOORD_0':2},'indices':3,'material':0}]}],
     'materials':[{'name':n,'doubleSided':True,'extensions':{'KHR_materials_unlit':{}},'pbrMetallicRoughness':{'baseColorTexture':{'index':0},'metallicFactor':0,'roughnessFactor':.9}}],
     'textures':[{'source':0,'sampler':0}],'samplers':[{'magFilter':9729,'minFilter':9987,'wrapS':33071,'wrapT':33071}],'images':[{'bufferView':4,'mimeType':'image/jpeg'}],
     'accessors':[{'bufferView':0,'componentType':5126,'count':len(pp),'type':'VEC3','min':pp.min(0).tolist(),'max':pp.max(0).tolist()},{'bufferView':1,'componentType':5126,'count':len(pp),'type':'VEC3'},{'bufferView':2,'componentType':5126,'count':len(pp),'type':'VEC2'},{'bufferView':3,'componentType':5123,'count':ii.size,'type':'SCALAR'}],
     'bufferViews':bv,'buffers':[{'byteLength':len(blob)}]}
    js=json.dumps(g,separators=(',',':')).encode();js+=b' '*(-len(js)%4)
    f=struct.pack('<4sII',b'glTF',2,28+len(js)+len(blob))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(blob),b'BIN\0')+blob
    open(f'{out}/{n}.glb','wb').write(f)
    print(n,'coverage %.2f %.2f'%tuple(cov),'verts',len(P),'->',len(pp),'tris',len(I),'->',len(ii),'bytes',len(f))
if __name__=='__main__':
    for n in sys.argv[3:]:rebuild(n,sys.argv[1],sys.argv[2])
