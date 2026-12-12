/**
 * Draws a model's textures on the GPU. Runs in the headless render page.
 *  1. From many directions, measure how open each spot is (crevices) and how close it is to an outer edge (wear).
 *  2. Draw every part flattened into the texture, working out its pattern in 3D.
 *  3. Spread the colours a few pixels past each piece so seams never show.
 */
import * as THREE from 'three';

export const NOISE = /* glsl */ `
uint pcg(uint v){ uint s=v*747796405u+2891336453u; uint w=((s>>((s>>28u)+4u))^s)*277803737u; return (w>>22u)^w; }
float h1(ivec3 p){ uvec3 u=uvec3(p+ivec3(100000)); return float(pcg(u.x+pcg(u.y+pcg(u.z))))/4294967295.0; }
vec3 h3(ivec3 p){ uvec3 u=uvec3(p+ivec3(100000)); uint a=pcg(u.x+pcg(u.y+pcg(u.z))),b=pcg(a),c=pcg(b); return vec3(a,b,c)/4294967295.0; }
float vn(vec3 p){ vec3 f=floor(p); ivec3 i=ivec3(f); f=p-f; f=f*f*f*(f*(f*6.0-15.0)+10.0);
  return mix(mix(mix(h1(i),h1(i+ivec3(1,0,0)),f.x),mix(h1(i+ivec3(0,1,0)),h1(i+ivec3(1,1,0)),f.x),f.y),mix(mix(h1(i+ivec3(0,0,1)),h1(i+ivec3(1,0,1)),f.x),mix(h1(i+ivec3(0,1,1)),h1(i+ivec3(1,1,1)),f.x),f.y),f.z); }
float fbm(vec3 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*vn(p); p=p*2.03+vec3(17.1,9.2,3.7); a*=0.5; } return s/0.96875; }
float ridge(vec3 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*(1.0-abs(2.0*vn(p)-1.0)); p=p*2.1+vec3(5.3,1.7,8.1); a*=0.5; } return s/0.96875; }
// nearest cell distance, second nearest, and the cell's own random numbers
vec2 cells(vec3 p,out vec3 id){ vec3 f=floor(p); ivec3 b=ivec3(f); f=p-f; float d1=9.0,d2=9.0; id=vec3(0.0); for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ ivec3 g=ivec3(x,y,z); vec3 r=h3(b+g); vec3 v=vec3(g)+r-f; float d=dot(v,v); if(d<d1){d2=d1;d1=d;id=h3(b+g+ivec3(31,7,13));}else if(d<d2)d2=d; } return sqrt(vec2(d1,d2)); }
`;

const VERT = /* glsl */ `
in vec3 aU; in vec3 aV; in vec3 aRest;
out vec3 vP,vN,vQ,vU,vV; void main(){ vP=position; vN=normal; vQ=aRest; vU=aU; vV=aV; vec2 q=vec2(uv.x,1.0-uv.y)*2.0-1.0; gl_Position=vec4(q,0.0,1.0); }`;

export const SURF = /* glsl */ `
precision highp float; precision highp int; precision highp sampler2D;
in vec3 vP,vN,vQ,vU,vV;
layout(location=0) out vec4 oCol; layout(location=1) out vec4 oNrm; layout(location=2) out vec4 oOrm;
uniform int uKind,uBit; uniform vec3 uC1,uC2,uUnder,uDirtC,uTopC; uniform float uSize,uDepth,uRough,uMetal,uUnderMetal,uWear,uDirt,uTop,uSeed,uVary,uEps,uPainted,uY0,uY1,uTint,uRelief,uTileX,uTileZ,uFine,uBands,uWander;
uniform sampler2D tAO; uniform vec2 uTex; uniform int uAxis;
uniform int uLayers; uniform sampler2D tDraw[6]; uniform sampler2D tDrawH[6]; uniform vec3 uDrawN[6],uDrawU[6],uDrawV[6]; uniform vec4 uDrawR[6]; uniform int uDrawOn[6]; uniform vec3 uDrawD[6];
${NOISE}
struct S{ vec3 c; float h; float r; float m; };
vec2 flat2(vec3 q,vec3 n){ if(abs(n.y)>0.78) return q.xz; vec3 t=normalize(vec3(n.z,0.0,-n.x)); return vec2(dot(q,t),q.y/max(0.25,sqrt(1.0-n.y*n.y))); }
// One spot of the pattern. h is relief from -1 (deep) to 0 (surface); q is in metres.
S surf(vec3 q,vec3 fnr){
  if(uTileX>0.0){ float ta=6.28318531*q.x/uTileX, tr=uTileX/6.28318531; q=vec3(tr*cos(ta),q.y+0.08*q.z,tr*sin(ta)); }
  if(uTileZ>0.0){ float tb=6.28318531*q.z/uTileZ, tq=uTileZ/6.28318531; q=vec3(tq*cos(tb),q.y+0.3*q.x,tq*sin(tb)); }
  vec3 q0=q+uSeed*3.7; if(uAxis==1) q0=q0.yxz; else if(uAxis==2) q0=q0.xzy;
  vec3 p=q0/uSize; S s; s.c=uC1; s.h=0.0; s.r=uRough; s.m=uMetal; vec3 id; float a=fbm(p*0.6),b=fbm(p*3.0);
  if(uKind==0){ s.c=mix(uC1,uC2,smoothstep(0.55,0.95,a)*0.35*uVary); s.h=-b; s.r+=0.18*(b-0.5); }
  else if(uKind==1){ s.c=uC1*(1.0+0.14*uVary*(a-0.5)); s.h=-fbm(q0*260.0)*0.6; s.r+=0.2*(a-0.45); }
  else if(uKind==2){ float st=fbm(vec3(q0.x*9.0,q0.y*400.0,q0.z*9.0)/ (uSize*6.0)*0.6); s.c=mix(uC1*(0.82+0.3*st),uC2,0.0); s.h=-b*0.6-st*0.4; s.r+=0.28*(a-0.5)+0.16*(st-0.5); }
  else if(uKind==3){ vec2 d=cells(p*2.0,id); s.c=mix(uC1,uC2,smoothstep(0.3,0.75,b)); s.c*=0.75+0.5*id.x*0.5+0.2*a; s.h=-b-0.5*smoothstep(0.3,0.0,d.y-d.x); }
  else if(uKind==4||uKind==5){
    vec3 w=q0; float gap=0.0; vec3 bid=vec3(0.5);
    if(uKind==5){ vec2 u=flat2(q,fnr); if(uAxis==0) u=u.yx; float row=floor(u.y/uSize); bid=h3(ivec3(int(row),7,int(uSeed))); float L=uSize*(9.0+7.0*bid.x),x=u.x+bid.y*L; float n2=floor(x/L); bid=h3(ivec3(int(row),int(n2),int(uSeed)+3));
      float ey=min(fract(u.y/uSize),1.0-fract(u.y/uSize))*uSize,ex=min(fract(x/L),1.0-fract(x/L))*L; gap=1.0-smoothstep(0.002,0.006,min(ey,ex)); w=vec3(u.y,u.x,bid.z*9.0)+bid*5.0; }
    float sz=uKind==5?0.05:uSize; vec3 g=vec3(w.x,w.y*0.07,w.z)/sz; float warp=fbm(g*0.7)*2.6; float ring=abs(fract(length(g.xz*0.55+vec2(0.31,0.17))*1.7+warp)*2.0-1.0); float pore=vn(vec3(w.x*900.0,w.y*26.0,w.z*900.0)*0.6);
    float knot=0.0; { vec3 kid; vec2 k=cells(vec3(w.x,w.y*0.35,w.z)/ (sz*7.0),kid); knot=smoothstep(0.13,0.02,k.x)*step(0.6,kid.x); }
    s.c=mix(uC2,uC1,smoothstep(0.05,0.8,ring)*0.75+0.25*b); s.c*=0.86+0.22*pore; s.c=mix(s.c,uC2*0.5,knot); s.c*=1.0+uVary*(bid.x-0.5)*0.6; s.h=uKind==5?-gap-0.06*(1.0-ring)-0.04*pore:-(1.0-ring)*0.6-pore*0.5; s.c*=1.0-0.8*gap; s.r+=0.15*(1.0-ring); }
  else if(uKind==6){ vec3 g=vec3(p.x,p.y*0.28,p.z)+0.35*(vec3(fbm(p*1.3),fbm(p*1.3+9.0),fbm(p*1.3+21.0))-0.5); vec2 d=cells(g,id); float crack=smoothstep(0.0,0.42,d.y-d.x); float fl=fbm(vec3(p.x*3.0,p.y*1.1,p.z*3.0)); s.h=-(1.0-crack)-0.35*(1.0-fl)+0.1; s.c=mix(uC2,uC1,clamp(crack*0.85+0.3*(fl-0.35),0.0,1.0)); s.c*=0.8+0.4*id.x*uVary+0.15*b; }
  else if(uKind==7){ vec2 d=cells(p*0.7,id); float big=fbm(q0*1.1); s.c=mix(uC2,uC1,clamp(id.x*0.6+big*0.75-0.15,0.0,1.0)); s.c=mix(s.c,s.c*vec3(1.35,1.12,0.55),step(0.86,id.y)*uVary); float v=smoothstep(0.06,0.0,abs(fract(p.x*2.2+p.y*1.4)-0.5)); s.h=-0.5*v; s.c*=1.0+0.12*v+0.15*(b-0.5); }
  else if(uKind==8){ vec2 d=cells(p*1.4+0.4*a,id); float chip=smoothstep(0.0,0.12,d.y-d.x); s.h=-ridge(p*1.1)*0.6-(1.0-chip)*0.5*step(0.45,id.y)-0.2*b; s.c=mix(uC2,uC1,a*0.6+0.4*b+0.1); s.c*=0.9+0.2*step(0.5,vn(q0*420.0))*uVary; }
  else if(uKind==9){ float lay=q0.y/uSize*(uBands>0.0?uBands:2.2)+(uWander>0.0?uWander:1.6)*fbm(q0/uSize*0.35)+0.3*a; float band=h1(ivec3(int(floor(lay)),3,int(uSeed))); float e=fract(lay); float led=smoothstep(0.0,0.16,e)*smoothstep(1.0,0.8,e); vec2 d=cells(vec3(p.x,p.y*0.45,p.z)*1.2+0.3*a,id); float crack=smoothstep(0.0,0.06,d.y-d.x); s.h=-(1.0-led)*0.45*band-(1.0-crack)*0.55-ridge(p*1.5)*0.35; s.c=mix(uC2,uC1,clamp(band*0.8+0.35*b,0.0,1.0)); s.c*=(0.55+0.45*crack)*(0.88+0.24*id.x*uVary);
    if(uFine>0.0){ vec3 pf=vec3(q0.x*0.6,q0.y*2.4,q0.z*0.6)/uFine; float f1=ridge(pf), f2=fbm(pf*2.9+4.0); vec2 d2=cells(q0/(uFine*3.0),id); float chip=smoothstep(0.0,0.08,d2.y-d2.x); s.h+=-0.6*f1-0.4*f2-0.12*(1.0-chip); s.c*=0.8+0.3*f2+0.12*chip; s.c=mix(s.c,uC1*1.15,0.25*smoothstep(0.62,0.9,f1)*step(0.3,uVary)); } }
  else if(uKind==10){ float v=ridge(p*0.8+1.8*fbm(p)); s.c=mix(uC1,uC2,smoothstep(0.78,0.95,v)*0.8+0.12*a); s.h=0.0; }
  else if(uKind==11||uKind==12||uKind==15){
    vec2 u=flat2(q,fnr); float bw=uSize,bh=uKind==11?uSize*0.35:uKind==12?uSize*0.52:uSize*0.85; float row=floor(u.y/bh); float rr=h1(ivec3(int(row),11,int(uSeed))); if(uKind==12) bw*=0.75+0.7*rr; float x=u.x/bw+(uKind==12?rr*3.0:0.5*mod(row,2.0)); float col=floor(x); id=h3(ivec3(int(col),int(row),int(uSeed)+5)); vec2 f=vec2(fract(x),fract(u.y/bh));
    if(uKind==15){ float lip=f.y; float side=min(f.x,1.0-f.x)*bw; float g=1.0-smoothstep(0.002,0.007,side); s.h=-lip*0.7-g*0.8-0.15*(1.0-sin(f.x*3.14159))-0.1*b; s.c=mix(uC2,uC1,id.x*0.7+0.4*b)*(0.65+0.35*smoothstep(0.0,0.2,1.0-lip))*(1.0-0.6*g); }
    else { vec2 e=min(f,1.0-f)*vec2(bw,bh); float m=uKind==11?0.006:0.012; float wob=(fbm(q0*34.0)-0.5)*m*1.6; float ed=min(e.x,e.y)+wob; float g=1.0-smoothstep(m*0.7,m*1.5,ed); s.c=mix(uC1*(0.72+0.55*id.x*uVary+0.28*b),uC2*(0.75+0.4*b),g); s.h=mix(-0.28*b-0.2*id.y-(uKind==12?0.4*ridge(q0*9.0):0.0),-1.0-0.1*b,g); s.r=mix(s.r,0.97,g); } }
  else if(uKind==13){ float t=fbm(vec3(p.x,p.y*0.6,p.z)*1.6+2.0*a); vec2 d=cells(p*0.7+0.9*b,id); float cr=(1.0-smoothstep(0.0,0.012,d.y-d.x))*step(0.55,id.x); s.h=-0.7*t-0.2*b-0.8*cr; s.c=mix(uC1,uC2,clamp(0.55*smoothstep(0.45,0.85,a)+0.2*(1.0-t),0.0,1.0))*(1.0-0.45*cr); }
  else if(uKind==14){ vec2 d=cells(q0*28.0,id); float pit=smoothstep(0.2,0.05,d.x)*step(0.72,id.x); s.h=-0.35*b-pit; s.c=mix(uC2,uC1,a*0.7+b*0.45)*(1.0-0.45*pit); }
  else if(uKind==16){ vec2 u=flat2(q,fnr)/uSize; float o=mod(floor(u.x)+floor(u.y),2.0); vec2 f=fract(u)-0.5; float k=o>0.5?cos(f.x*3.0):cos(f.y*3.0); s.h=k-1.0; s.c=mix(uC2,uC1,k*0.8+0.2*a)*(0.85+0.3*a); }
  else if(uKind==17){ vec2 d=cells(p,id); float g=smoothstep(0.0,0.3,d.y-d.x); s.h=g-1.0; s.c=mix(uC2,uC1,g*0.55+0.5*fbm(q0*14.0)); s.r+=0.2*(0.5-g); }
  else if(uKind==18){ vec2 d=cells(p,id); float g=smoothstep(0.0,0.35,d.y-d.x); s.h=(1.0-d.x)*g-1.0; s.c=mix(uC2,uC1,g*(0.55+0.45*id.x))*(0.8+0.35*fbm(q0*4.0)); }
  else if(uKind==19){ vec2 d=cells(q0*420.0,id); s.h=-smoothstep(0.35,0.1,d.x)-0.3*b; s.c=mix(uC1,uC2,0.45*smoothstep(0.45,0.8,a)); s.c*=0.97+0.06*b; }
  else if(uKind==20){ float t=ridge(vec3(q0.x,q0.y*0.12+0.02*a,q0.z)/uSize); s.h=t-1.0; s.c=mix(uC2,uC1,t*0.9+0.5*(fbm(q0*5.0)-0.4)); }
  else { vec2 d=cells(p*1.5,id); s.h=-0.5*(1.0-b)-0.3*smoothstep(0.0,0.5,d.x); s.c=mix(uC2,uC1,clamp(a*0.7+b*0.5,0.0,1.0)); }
  return s;
}
// Drawn detail: lines, panels and lettering projected from one side. Returns relief in metres.
float drawnH(vec3 p,vec3 n){ float h=0.0; for(int i=0;i<6;i++){ if(i>=uLayers) break; if((uDrawOn[i]&uBit)==0||dot(n,uDrawN[i])<uDrawD[i].z) continue; float dd=dot(p,uDrawN[i]); if(dd<uDrawD[i].x||dd>uDrawD[i].y) continue; vec2 u=(vec2(dot(p,uDrawU[i]),dot(p,uDrawV[i]))-uDrawR[i].xy)/uDrawR[i].zw; if(any(lessThan(u,vec2(0.0)))||any(greaterThan(u,vec2(1.0)))) continue; vec4 t=i==0?texture(tDrawH[0],u):i==1?texture(tDrawH[1],u):i==2?texture(tDrawH[2],u):i==3?texture(tDrawH[3],u):i==4?texture(tDrawH[4],u):texture(tDrawH[5],u); h+=(t.r-t.g)*0.05; } return h; }
vec4 drawnC(vec3 p,vec3 n,out vec2 rm){ vec4 c=vec4(0.0); rm=vec2(0.5,0.0); for(int i=0;i<6;i++){ if(i>=uLayers) break; if((uDrawOn[i]&uBit)==0||dot(n,uDrawN[i])<uDrawD[i].z) continue; float dd=dot(p,uDrawN[i]); if(dd<uDrawD[i].x||dd>uDrawD[i].y) continue; vec2 u=(vec2(dot(p,uDrawU[i]),dot(p,uDrawV[i]))-uDrawR[i].xy)/uDrawR[i].zw; if(any(lessThan(u,vec2(0.0)))||any(greaterThan(u,vec2(1.0)))) continue; vec4 t=i==0?texture(tDraw[0],u):i==1?texture(tDraw[1],u):i==2?texture(tDraw[2],u):i==3?texture(tDraw[3],u):i==4?texture(tDraw[4],u):texture(tDraw[5],u); if(t.a>0.003){ c.rgb=mix(c.rgb,t.rgb/max(t.a,0.003),c.a>0.0?t.a:1.0); c.a=max(c.a,t.a); } } return c; }
vec3 lin(vec3 c){ return mix(pow((c+0.055)/1.055,vec3(2.4)),c/12.92,vec3(lessThanEqual(c,vec3(0.04045)))); }
vec3 srgb(vec3 c){ c=clamp(c,0.0,1.0); return mix(pow(c,vec3(1.0/2.4))*1.055-0.055,c*12.92,vec3(lessThanEqual(c,vec3(0.0031308)))); }
void main(){
  vec3 N=normalize(vN),F=normalize(cross(vU,vV)); if(dot(F,N)<-0.2) N=F;
  vec4 m=texture(tAO,gl_FragCoord.xy/uTex); float ao=m.r,edge=m.g;
  // A step across the surface, in the model and in its unrolled space (they differ on bent things such as branches).
  vec3 dPx=dFdx(vP),dPy=dFdy(vP),dQx=dFdx(vQ),dQy=dFdy(vQ); float lx=max(length(dPx),1e-7),ly=max(length(dPy),1e-7),e=max(uEps,(lx+ly)*0.5);
  S s=surf(vQ,F); float k=e/lx,k2=e/ly; S sx=surf(vQ+dQx*k,F),sy=surf(vQ+dQy*k2,F);
  float dh=drawnH(vP,N); float h0=s.h*uDepth*uRelief+dh; float hx=sx.h*uDepth*uRelief+drawnH(vP+dPx*k,N),hy=sy.h*uDepth*uRelief+drawnH(vP+dPy*k2,N);
  vec3 tx=dPx/lx,ty=dPy/ly; float gx=clamp((hx-h0)/e,-2.2,2.2),gy=clamp((hy-h0)/e,-2.2,2.2);
  vec3 n=normalize(N-(tx*gx+ty*gy));
  vec3 T=normalize(vU-N*dot(vU,N)),B=normalize(vV-N*dot(vV,N)-T*dot(vV,T));
  vec3 nt=normalize(vec3(dot(n,T),dot(n,B),max(0.05,dot(n,N))));
  vec3 c=s.c; float r=s.r,mt=s.m;
  vec2 rm; vec4 d=drawnC(vP,N,rm); float nz=fbm(vP*(14.0/max(0.15,uY1-uY0))+uSeed),nf=fbm(vP*(70.0/max(0.15,uY1-uY0))+uSeed*2.0);
  if(uTint>0.5) c/=max(max(uC1.r,uC1.g),max(uC1.b,0.02));
  c=mix(c,lin(d.rgb),d.a); mt=mix(mt,0.0,d.a*(uMetal>0.5?0.7:1.0));
  float chip=smoothstep(0.5,0.62,edge*(0.35+uWear)+(nz-0.5)*0.55+(nf-0.5)*0.6)*step(0.01,uWear); c=mix(c,uUnder,chip*0.9); mt=mix(mt,uUnderMetal,chip); r=mix(r,uUnderMetal>0.5?0.4:r,chip);
  float cav=clamp(-s.h*0.6,0.0,0.6)*step(0.002,uDepth)+clamp(-dh*60.0,0.0,0.8); float low=1.0-smoothstep(0.0,0.35,(vP.y-uY0)/max(0.01,uY1-uY0));
  float dirt=smoothstep(0.45,0.85,(1.0-ao)*0.95+cav*0.45+low*0.35*(0.4+nz)+(nf-0.5)*0.5)*uDirt; c=mix(c,uDirtC*(0.8+0.4*nf),dirt*0.85); mt*=1.0-dirt*0.85; r=mix(r,0.95,dirt);
  float top=smoothstep(0.35,0.7,n.y*0.75+(nz-0.5)*0.9+(1.0-ao)*0.25)*uTop; c=mix(c,uTopC*(0.65+0.7*nf),top); mt*=1.0-top; r=mix(r,0.97,top);
  float occ=ao*(1.0-0.55*cav);
  // Hand-painted look: shade crevices into the colour, lift the edges, light the top.
  if(uPainted>0.001){ vec3 sh=c*mix(vec3(0.42,0.36,0.5),vec3(1.0),smoothstep(0.1,0.85,occ)); sh*=0.86+0.26*smoothstep(0.0,1.0,(vP.y-uY0)/max(0.01,uY1-uY0)); sh=mix(sh,min(vec3(1.0),sh*1.55+0.035),smoothstep(0.35,0.8,edge)*0.75); sh*=1.0+0.16*(n.y); c=mix(c,sh,uPainted); }
  oCol=vec4(srgb(c),1.0); oNrm=vec4(nt*0.5+0.5,1.0); oOrm=vec4(occ,clamp(r,0.04,1.0),clamp(mt,0.0,1.0),1.0);
}`;

const FULL = `out vec2 vUv; void main(){ vUv=position.xy*0.5+0.5; gl_Position=vec4(position.xy,0.0,1.0); }`;
const COLOR = (hex) => new THREE.Color(hex);          // three converts #rrggbb to linear

const GROW = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { t: { value: null } }, vertexShader: FULL, fragmentShader: `precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D t; void main(){ ivec2 p=ivec2(gl_FragCoord.xy),s=textureSize(t,0)-1; o=texelFetch(t,p,0); if(o.a<0.5){ vec4 a=vec4(0.0); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec4 c=texelFetch(t,clamp(p+ivec2(x,y),ivec2(0),s),0); if(c.a>0.5) a+=vec4(c.rgb,1.0); } if(a.a>0.0) o=vec4(a.rgb/a.a,1.0); } }` });

function drawLayer(L, res) {
  const w = L.rect[2], h = L.rect[3], S = Math.min(res, 4096), k = S / Math.max(w, h), W = Math.max(8, Math.round(w * k)), H = Math.max(8, Math.round(h * k));
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.setTransform(k, 0, 0, -k, -L.rect[0] * k, H + L.rect[1] * k); x.lineCap = x.lineJoin = 'round'; return [c, x]; };
  const [cc, col] = mk(), [hc, hgt] = mk(); hgt.save(); hgt.setTransform(1, 0, 0, 1, 0, 0); hgt.fillStyle = '#000'; hgt.fillRect(0, 0, W, H); hgt.restore(); hgt.globalCompositeOperation = 'lighten';
  const trace = (x, o) => {
    x.beginPath();
    if (o.line || o.poly) { const p = o.line || o.poly; if (o.curve && p.length > 2) { x.moveTo(...p[0]); for (let i = 1; i < p.length - 1; i++) { const m = i === p.length - 2 ? p[i + 1] : [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2]; x.quadraticCurveTo(...p[i], ...m); } } else p.forEach((q, i) => (i ? x.lineTo(...q) : x.moveTo(...q))); if (o.poly) x.closePath(); }
    else if (o.rect) { const [cx, cy, rw, rh, rr = 0] = o.rect; x.roundRect(cx - rw / 2, cy - rh / 2, rw, rh, rr); }
    else if (o.circle) x.arc(o.circle[0], o.circle[1], o.circle[2], 0, Math.PI * 2);
  };
  const paint = (x, o, style, width) => {
    x.fillStyle = x.strokeStyle = style; x.lineWidth = width ?? 0.004;
    if (o.text !== undefined) { const size = o.size || 0.1; x.save(); x.translate(...o.at); if (o.turn) x.rotate((o.turn * Math.PI) / 180); if (L.flip) x.scale(-1, 1); x.scale(size / 100, -size / 100); x.font = `${o.italic ? 'italic ' : ''}${o.weight || 800} 100px ${o.font || 'Helvetica, Arial, sans-serif'}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(o.text), 0, 0); x.restore(); return; }
    trace(x, o); if (o.line || o.outline) x.stroke(); else x.fill();
  };
  for (const o of L.ops) {
    const hMm = o.raise ? o.raise : o.groove ? -o.groove : o.line && o.color === undefined ? -0.004 : 0;
    if (hMm) { const v = Math.round(Math.min(1, Math.abs(hMm) / 0.05) * 255); paint(hgt, o, hMm > 0 ? `rgb(${v},0,0)` : `rgb(0,${v},0)`, o.width); }
    const c = o.color ?? (hMm < 0 ? '#14100e' : null); if (c) paint(col, o, c, o.width);
  }
  const tex = (c, srgbless) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.premultiplyAlpha = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8; return t; };
  return [tex(cc), tex(hc)];
}

/** job: { size, parts: [{ start, count, surf }], painted, relief, layers, bin }  ->  { color, normal, orm } as data URLs */
export async function bake(renderer, job) {
  const t0 = performance.now();
  const buf = new Float32Array(await (await fetch(job.bin)).arrayBuffer()), S = job.size, gl = renderer.getContext();
  const n = job.verts, at = (o, c) => buf.subarray(o * n, o * n + c * n);
  const base = { position: at(0, 3), normal: at(3, 3), uv: at(6, 2), aU: at(8, 3), aV: at(11, 3), aRest: at(14, 3) };
  const geo = (s, c, withAll = true) => { const g = new THREE.BufferGeometry(); for (const [k, a] of Object.entries(base)) { const w = k === 'uv' ? 2 : 3; if (withAll || k === 'position') g.setAttribute(k, new THREE.BufferAttribute(a.slice(s * w, (s + c) * w), w)); } return g; };
  const whole = geo(0, n), bb = new THREE.Box3().setFromBufferAttribute(whole.attributes.position), c = bb.getCenter(new THREE.Vector3()), R = bb.getSize(new THREE.Vector3()).length() / 2 * 1.01;
  const prev = { target: renderer.getRenderTarget(), auto: renderer.autoClear, tm: renderer.toneMapping, sh: renderer.shadowMap.enabled }; renderer.autoClear = false; renderer.toneMapping = THREE.NoToneMapping; renderer.shadowMap.enabled = false;
  const ortho = new THREE.OrthographicCamera(-R, R, R, -R, 0, R * 2), blank = new THREE.Camera(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); quad.frustumCulled = false;

  // ---- 1. openness and edges, from many directions. They depend on shape only, so a repaint passes them back in (job.wearBin).
  const L = Math.min(S, 2048); let aoRT = null, kept = null, wear = null;
  if (job.wearBin) { const got = await fetch(job.wearBin), px = got.ok ? new Uint16Array(await got.arrayBuffer()) : null; if (px?.length === L * L * 4) { kept = new THREE.DataTexture(px, L, L, THREE.RGBAFormat, THREE.HalfFloatType); kept.minFilter = kept.magFilter = THREE.NearestFilter; kept.needsUpdate = true; } }
  const reused = !!kept;
  if (!kept) {
  const D = S >= 2048 ? 3072 : 2048, depthRT = new THREE.WebGLRenderTarget(D, D, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const depthMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: { uO: { value: new THREE.Vector3() }, uD: { value: new THREE.Vector3() } }, vertexShader: 'uniform vec3 uO,uD; out float d; void main(){ d=dot(position-uO,uD); gl_Position=projectionMatrix*viewMatrix*vec4(position,1.0); }', fragmentShader: 'precision highp float; in float d; out vec4 o; void main(){ o=vec4(d,0.0,0.0,1.0); }' });
  const acc = new THREE.WebGLRenderTarget(L, L, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const edgeR = job.edge || R * 0.016;
  const accMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { tD: { value: depthRT.texture }, uM: { value: new THREE.Matrix4() }, uO: depthMat.uniforms.uO, uD: depthMat.uniforms.uD, uBias: { value: R * 0.0022 }, uER: { value: edgeR } }, vertexShader: VERT,
    fragmentShader: `precision highp float; precision highp sampler2D; in vec3 vP,vN,vQ,vU,vV; out vec4 o; uniform sampler2D tD; uniform mat4 uM; uniform vec3 uO,uD; uniform float uBias,uER;
      void main(){ vec3 N=normalize(vN),F=normalize(cross(vU,vV)); if(dot(F,N)<-0.2) N=F; float nd=-dot(F,uD),ns=-dot(N,uD); o=vec4(0.0);
        if(nd>0.04&&ns>0.0){ vec3 p=vP+F*uBias; vec4 q=uM*vec4(p,1.0); float d=texture(tD,q.xy*0.5+0.5).r; float m=dot(p-uO,uD); o.r=d<m-uBias?0.0:ns; o.b=ns; }
        else if(nd<-0.06&&nd>-0.72){ vec4 q=uM*vec4(vP-F*uBias*0.3,1.0); float d=texture(tD,q.xy*0.5+0.5).r; float t=dot(vP-uO,uD)-d; o.g=t<uER*2.4&&t>=-uBias?clamp(1.0-t/(uER*2.4),0.0,1.0):0.0; o.a=1.0; } }` });
  const total = job.parts.reduce((k, p) => k + p.count, 0), uniq = new THREE.BufferGeometry();       // scattered copies share texture space: only the first ones are drawn into it
  for (const [k, a] of Object.entries(base)) { const w = k === 'uv' ? 2 : 3, o = new Float32Array(total * w); let q = 0; for (const p of job.parts) { o.set(a.subarray(p.start * w, (p.start + p.count) * w), q); q += p.count * w; } uniq.setAttribute(k, new THREE.BufferAttribute(o, w)); }
  gl.getExtension('EXT_float_blend'); gl.getExtension('EXT_color_buffer_float');
  const partsMesh = new THREE.Mesh(uniq, accMat); partsMesh.frustumCulled = false; const caster = new THREE.Mesh(whole, depthMat); caster.frustumCulled = false;
  renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(acc); renderer.clear();
  const dirs = 128;
  for (let i = 0; i < dirs; i++) {
    const y = 1 - (2 * (i + 0.5)) / dirs, r = Math.sqrt(1 - y * y), a = i * 2.39996323, d = new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);       // toward the light
    ortho.position.copy(c).addScaledVector(d, R); ortho.up.set(Math.abs(d.y) > 0.95 ? 1 : 0, Math.abs(d.y) > 0.95 ? 0 : 1, 0); ortho.lookAt(c); ortho.updateMatrixWorld(true);
    depthMat.uniforms.uO.value.copy(ortho.position); depthMat.uniforms.uD.value.copy(d).negate();
    renderer.setRenderTarget(depthRT); gl.clearBufferfv(gl.COLOR, 0, [1e9, 0, 0, 0]); renderer.clearDepth(); renderer.render(caster, ortho);
    accMat.uniforms.uM.value.multiplyMatrices(ortho.projectionMatrix, ortho.matrixWorldInverse);
    renderer.setRenderTarget(acc); renderer.render(partsMesh, blank);
  }
  aoRT = new THREE.WebGLRenderTarget(L, L, { depthBuffer: false, type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  quad.material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms: { t: { value: acc.texture } }, vertexShader: FULL, fragmentShader: `precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D t; void main(){ vec4 a=texelFetch(t,ivec2(gl_FragCoord.xy),0); o=vec4(a.b>0.0?a.r/a.b:1.0,a.a>0.0?clamp(a.g/a.a*2.6-0.12,0.0,1.0):0.0,0.0,a.b>0.0?1.0:0.0); }` });
  renderer.setRenderTarget(aoRT); renderer.clear(); renderer.render(quad, blank); acc.dispose(); depthRT.dispose();
  { let b = aoRT.clone(); quad.material = GROW; for (let k = 0; k < 4; k++) { GROW.uniforms.t.value = aoRT.texture; renderer.setRenderTarget(b); renderer.clear(); renderer.render(quad, blank); [aoRT, b] = [b, aoRT]; } b.dispose(); }
  if (job.keepWear !== false) { const px = new Uint16Array(L * L * 4); renderer.readRenderTargetPixels(aoRT, 0, 0, L, L, px); const b = new Uint8Array(px.buffer); let t = ''; for (let i = 0; i < b.length; i += 32768) t += String.fromCharCode.apply(null, b.subarray(i, i + 32768)); if (px.some((v) => v)) { if (job.keepWear) wear = btoa(t); kept = new THREE.DataTexture(px, L, L, THREE.RGBAFormat, THREE.HalfFloatType); kept.minFilter = kept.magFilter = THREE.NearestFilter; kept.needsUpdate = true; } }       // drawn from the saved values even the first time, so a reused map cannot differ from a fresh one
  }

  // ---- 2. the surfaces
  const out = new THREE.WebGLRenderTarget(S, S, { count: 3, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const layers = (job.layers || []).slice(0, 6), tex = layers.map((L) => drawLayer(L, S)), none = new THREE.DataTexture(new Uint8Array(4), 1, 1); none.needsUpdate = true;
  const four = (f, d) => [0, 1, 2, 3, 4, 5].map((i) => (layers[i] ? f(layers[i], i) : d()));
  renderer.setRenderTarget(out); renderer.clear();
  for (const p of job.parts) {
    const s = p.surf, U = (v) => ({ value: v });
    const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthTest: false, depthWrite: false, vertexShader: VERT, fragmentShader: SURF, uniforms: {
      uKind: U(s.kind), uBit: U(p.bit ?? 1), uC1: U(COLOR(s.color)), uC2: U(COLOR(s.color2)), uUnder: U(COLOR(s.under)), uDirtC: U(COLOR(s.dirtColor)), uTopC: U(COLOR(s.topColor)), uSize: U(s.size), uDepth: U(s.depth), uRough: U(s.rough), uMetal: U(s.metal), uUnderMetal: U(s.underMetal), uWear: U(s.wear), uDirt: U(s.dirt), uTop: U(s.top), uSeed: U(s.seed), uVary: U(s.vary), uTint: U(s.tint ? 1 : 0), uTileX: U(s.tileX || 0), uTileZ: U(s.tileZ || 0), uFine: U(s.fine || 0), uBands: U(s.bands || 0), uWander: U(s.wander || 0),
      uEps: U(Math.min(s.depth * 0.5, 0.004) + 0.5 / job.ppm), uPainted: U(job.painted), uRelief: U(job.relief), uY0: U(bb.min.y), uY1: U(bb.max.y), tAO: U(kept || aoRT.texture), uTex: U(new THREE.Vector2(S, S)), uAxis: U({ y: 0, x: 1, z: 2 }[s.axis] ?? 0), uLayers: U(layers.length), tDraw: U(four((L, i) => tex[i][0], () => none)), tDrawH: U(four((L, i) => tex[i][1], () => none)),
      uDrawN: U(four((L) => new THREE.Vector3(...L.n), () => new THREE.Vector3())), uDrawU: U(four((L) => new THREE.Vector3(...L.u), () => new THREE.Vector3())), uDrawV: U(four((L) => new THREE.Vector3(...L.v), () => new THREE.Vector3())), uDrawR: U(four((L) => new THREE.Vector4(...L.rect), () => new THREE.Vector4(0, 0, 1, 1))), uDrawOn: U(four((L) => L.mask, () => 0)), uDrawD: U(four((L) => new THREE.Vector3(...L.range), () => new THREE.Vector3())) } });
    const g = geo(p.start, p.count), m = new THREE.Mesh(g, mat); m.frustumCulled = false; renderer.render(m, blank); g.dispose(); mat.dispose();
  }
  // ---- 3. spread past the seams, then read back
  const flip = document.createElement('canvas'); flip.width = flip.height = S; const cx = flip.getContext('2d'), res = {};
  const A = new THREE.WebGLRenderTarget(S, S, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), B = A.clone();
  quad.material = GROW;
  ['color', 'normal', 'orm'].forEach((name, i) => {
    let src = out.textures[i], dst = A; for (let k = 0; k < 8; k++) { GROW.uniforms.t.value = src; renderer.setRenderTarget(dst); renderer.clear(); renderer.render(quad, blank); src = dst.texture; dst = dst === A ? B : A; }
    const last = dst === A ? B : A, px = new Uint8Array(S * S * 4); renderer.readRenderTargetPixels(last, 0, 0, S, S, px);
    const img = cx.createImageData(S, S), fill = { color: [128, 128, 128], normal: [128, 128, 255], orm: [255, 200, 0] }[name];
    for (let y = 0; y < S; y++) { const o = (S - 1 - y) * S * 4; for (let x = 0; x < S * 4; x += 4) { const q = o + x, w = y * S * 4 + x, on = px[q + 3] > 0; img.data[w] = on ? px[q] : fill[0]; img.data[w + 1] = on ? px[q + 1] : fill[1]; img.data[w + 2] = on ? px[q + 2] : fill[2]; img.data[w + 3] = 255; } }
    cx.putImageData(img, 0, 0); res[name] = flip.toDataURL('image/jpeg', name === 'normal' ? 0.96 : 0.92);
  });
  for (const t of [A, B, out, aoRT, kept]) t?.dispose(); tex.flat().forEach((t) => t.dispose());
  renderer.setRenderTarget(prev.target); renderer.autoClear = prev.auto; renderer.toneMapping = prev.tm; renderer.shadowMap.enabled = prev.sh;
  console.log('bake: ' + Math.round(performance.now() - t0) + ' ms');
  if (wear) res.wear = wear; res.reused = reused;
  return res;
}
