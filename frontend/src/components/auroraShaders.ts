// The Aurora theme's sky (AuroraSky.tsx), as WebGL shaders. They're plain strings in their own file so
// frontend/scripts/make-aurora-card.py can read them too and draw the shop card from the same picture.
//
// A clear winter night: stars, curtains of northern lights in green fading to violet at their tops, a black spruce
// treeline along the bottom and a still lake that mirrors it all. One pass, no textures.
//
// The curtains are three bands, each a wavy line with a sharp bright lower edge and a long fade upward, streaked
// with vertical rays. uT moves them; AuroraSky.tsx only moves it while the page is scrolling or settling, so a page
// left alone is a still picture. uR holds up to four ripples (a tick): a wave of light that runs along the curtains
// both ways from where it started. uF brightens the whole sky for a moment (a big tick).
//
// uMist 1 holds the light where text sits, as First Love's does (firstLoveShaders.ts): clear behind the nav and, on
// a screen wide enough for margins, beside the page's column; elsewhere no brighter than uCeil, so the theme's text
// colors keep 4.5:1 (public/skins/aurora.css). The card leaves it at 0.

export const VS = "attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}";

export const FS = `precision highp float;varying vec2 v;
uniform vec2 uRes,uCss;uniform float uT,uF,uMist,uCeil;uniform vec3 uBg;uniform vec4 uR[4];
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float h1(float x){return hash(vec2(x,x*.37+11.));}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
float n1(float x){return noise(vec2(x,.5));}
vec3 srgb(vec3 l){return mix(l*12.92,1.055*pow(l,vec3(1./2.4))-.055,step(.0031308,l));}
// How much brighter the curtains are at screen x (0..1), from the ripples running along them
float ripple(float x){float b=0.;
  for(int i=0;i<4;i++){vec4 r=uR[i];if(r.z<=0.)continue;float f=r.y*.55;
    float d=min(abs(x-(r.x+f)),abs(x-(r.x-f)));b+=r.z*exp(-d*d*90.)*exp(-r.y*1.1);
    b+=r.z*.5*exp(-length(vec2(x-r.x,0.))*6.)*exp(-r.y*3.);}
  return b;}
// The northern lights at a point of the sky, in units of the screen's short side, y up from the horizon
vec3 aurora(vec2 q,float sx){
  vec3 c=vec3(0.);float boost=1.+ripple(sx)*1.6+uF*1.4;
  for(int i=0;i<3;i++){float fi=float(i);
    float x=q.x*(.8+fi*.3)+uT*(.05+fi*.025)+fi*13.7;
    // Each curtain bunches up in places and thins to nothing in others, and folds as it waves
    float yc=(.38+fi*.2)+.16*(n1(x*.7+uT*.05+fi*4.)-.5)+.05*sin(x*1.7+uT*.2+fi)+.018*sin(x*5.3-uT*.4);
    float d=q.y-yc;
    float edge=smoothstep(-.055,.01,d);edge*=edge;
    float hgt=.14+fi*.07;
    float fall=exp(-max(d,0.)/hgt);
    float rays=.25+.75*pow(noise(vec2(x*34.,uT*.35+fi*5.)),2.2)*(.5+.5*n1(x*4.+uT*.1));
    float strong=smoothstep(.22,.78,n1(x*.45+fi*3.1+uT*.03));
    float k=edge*fall*rays*(.15+.85*strong)*(1.-fi*.25);
    vec3 green=vec3(.12,1.,.5),teal=vec3(.04,.62,.72),violet=vec3(.42,.2,1.);
    vec3 col=mix(green,teal,smoothstep(0.,hgt*.8,d));col=mix(col,violet,smoothstep(hgt*.5,hgt*2.2,d));
    c+=col*k*.6;}
  return c*boost;}
// Black spruce along the horizon: two rows, a far one hazier and a near one taller, each tree a narrow spire with
// ragged tiers, the heights rolling in clumps the way a real forest edge does. Returns 0 sky, 1 tree; px is in CSS
// pixels above the lake's edge.
float trees(vec2 px,float sp,float tall,float seed){
  float cx=floor(px.x/sp),lx=fract(px.x/sp)-.5;
  float clump=.45+.75*n1(cx*.13+seed);
  float hh=tall*clump*(.35+.65*h1(cx+seed))*step(.18,h1(cx*1.7+seed));
  float y=px.y/max(hh,1.);
  float w=pow(max(1.-y,0.),1.15)*.5*(.5+.5*fract(y*8.+h1(cx)*.7));
  float base=step(px.y,tall*.12);
  return max(step(abs(lx+(h1(cx+3.)-.5)*.4),w)*step(0.,y)*step(y,1.)*step(2.,hh),base);}
void main(){
  vec2 px=v*uCss;float S=min(uCss.x,uCss.y);
  float lake=max(22.,uCss.y*.035),hz=lake+max(18.,uCss.y*.03);
  bool below=px.y<lake;
  // In the lake, look at the sky mirrored in it, shivering a little
  vec2 sp=below?vec2(px.x+sin(px.y*.9+uT*1.5)*1.5,2.*lake-px.y):px;
  vec2 q=vec2(sp.x,sp.y-hz)/S;
  float top=(uCss.y-hz)/S;
  vec3 sky=mix(vec3(.0025,.008,.018),vec3(.0008,.0018,.006),smoothstep(0.,top*.6,q.y));
  // Stars, fewer near the horizon, faint behind the lights
  vec2 cell=floor(sp/38.);vec2 sc=fract(sp/38.)-.5;float hs=hash(cell);
  vec2 off=vec2(hash(cell+7.),hash(cell+3.))-.5;
  float star=step(.55,hs)*exp(-dot(sc-off*.7,sc-off*.7)*900.)*(.25+.75*hash(cell+1.));
  vec3 a=aurora(q,sp.x/uCss.x);
  vec3 c=sky+vec3(.85,.9,1.)*star*.5*smoothstep(0.,.25,q.y)+a;
  // The treeline (and its dark reflection) in front of everything
  vec2 tp=vec2(sp.x,sp.y-lake);
  float far=trees(tp,8.,hz-lake+46.,1.),near=trees(tp+vec2(17.,0.),14.,hz-lake+112.,9.);
  c=mix(c,c*.3+vec3(.0015,.004,.008),far);
  c=mix(c,vec3(.0008,.0016,.003),near);
  if(below){c*=.3;c+=vec3(.002,.008,.012)*smoothstep(lake-3.,lake,px.y);}
  // Hold the light where text sits, as public/skins/aurora.css relies on
  vec2 pt=vec2(px.x,uCss.y-px.y);
  float m=uCss.x>=1280.?smoothstep(790.,610.,abs(pt.x-uCss.x*.5)):smoothstep(44.,104.,pt.y);
  m*=uMist;
  float y=dot(c,vec3(.2126,.7152,.0722));
  vec3 held=c*min(1.,uCeil/max(y,.00001));
  c=mix(c,held,smoothstep(.15,.6,m));
  c=srgb(clamp(c,0.,1.));
  c=mix(c,uBg,m*.08);
  c+=(hash(floor(v*uRes)+fract(uT)*vec2(17.,31.))-.5)*.012;
  gl_FragColor=vec4(c,1.);
}`;
