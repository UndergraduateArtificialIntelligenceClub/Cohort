// The First Love theme's water (FirstLoveSky.tsx), as WebGL shaders. They're plain strings in their own file so
// frontend/scripts/make-first-love-cards.py can read them too and draw the shop cards from the same picture.
//
// The scene is a camera a little above the shore at the last light, looking down at the water with the low sun
// ahead: sixteen-odd ripples reflect a sunset sky, so the sun breaks into gold across the water, a thin sheet of
// foam washes in and out over wet sand, and the far water melts into a lens blur where the sparkles open into round
// bokeh. Then bloom, a faded-film grade, slow light leaks and grain. uD is 0 for golden hour (light mode) and 1 for
// dusk, after the sun has gone (dark mode).
//
// Every pass stores colour as c/(1+c) in ordinary 8-bit textures, so highlights brighter than white survive for the
// bloom and bokeh without needing float textures (which some phones lack).

export const VS = "attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}";

export const HEAD = `precision highp float;varying vec2 v;
vec3 dec(vec3 c){return c/max(1.-c,.004);}
vec3 enc(vec3 c){return c/(1.+c);}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
// How out of focus each part of the screen is, 0 to 1: the far water at the top most, the sand at the bottom a
// little, sharp in between. Both ramps are long, so there's no line where the blur starts.
float coc(vec2 u){float a=smoothstep(.3,1.05,u.y),b=smoothstep(.36,-.08,u.y);return clamp(a*a*(3.-2.*a)+b*b*.7,0.,1.);}
`;

export const SCENE = `uniform vec2 uRes;uniform float uT,uD;
vec3 sunDir(){return normalize(vec3(.22,mix(.16,.035,uD),1.));}
vec3 sunCol(){return mix(vec3(1.,.8,.52),vec3(1.,.44,.18),uD);}
vec3 sky(vec3 r){
  float e=clamp(r.y,0.,1.),s=max(dot(r,sunDir()),0.);
  vec3 hor=mix(vec3(1.2,.74,.38),vec3(.66,.2,.09),uD);
  vec3 mid=mix(vec3(.9,.55,.42),vec3(.2,.07,.07),uD);
  vec3 zen=mix(vec3(.58,.38,.4),vec3(.045,.03,.045),uD);
  vec3 c=mix(hor,mid,smoothstep(0.,.2,e));c=mix(c,zen,smoothstep(.16,.65,e));
  return c+sunCol()*(pow(s,6.)*.6+pow(s,48.)*1.6);
}
// The water's slope: twenty-two ripples and swells rolling toward the shore, each fading out before it gets smaller
// than a pixel (foot is how much water one pixel covers), so the far water never sparkles into noise
vec2 slope(vec2 q,float t,float foot){
  vec2 g=vec2(0.);
  for(int i=0;i<22;i++){
    float f=float(i),a=-1.5708+sin(f*3.71+.4)*1.15;
    vec2 d=vec2(cos(a),sin(a));
    float k=6.*pow(1.17,f),w=sqrt(9.8*k)*.26,s=.135*pow(.975,f)*(.45+.55*smoothstep(0.,5.,f));
    s*=clamp(1.6-k*foot*1.4,0.,1.);
    g+=d*s*cos(k*dot(d,q)-w*t+f*1.7+sin(f*12.3)*3.);
  }
  return g;
}
void main(){
  vec2 sc=(v-.5)*vec2(uRes.x/uRes.y,1.)*1.1547;
  vec3 rd=normalize(vec3(sc,1.));
  float cp=cos(.74),sp=sin(.74);
  rd=vec3(rd.x,rd.y*cp-rd.z*sp,rd.y*sp+rd.z*cp);
  float graze=max(-rd.y,.03),dist=1./graze;
  vec2 q=rd.xz*dist;
  float foot=dist*(1.1547/uRes.y)/graze,t=uT;
  // The shoreline, washing in and out
  float lap=.04*sin(t*.4)+.018*sin(t*.93+1.3);
  float e=q.y-(.66+.1*q.x+.035*sin(q.x*2.3+.6)+.02*sin(q.x*5.1+t*.05)+lap);
  vec2 g=slope(q,t,foot);
  g*=.35+.65*smoothstep(0.,.25,e);
  vec3 n=normalize(vec3(-g.x,1.,-g.y));
  vec3 r=reflect(rd,n);r.y=abs(r.y);
  float F=.035+.965*pow(1.-max(dot(n,-rd),0.),4.);
  vec3 col=mix(mix(vec3(.09,.05,.028),vec3(.018,.01,.008),uD),sky(r),F);
  float sd=max(dot(r,sunDir()),0.);
  col+=sunCol()*(pow(sd,mix(28.,40.,uD))*mix(.8,.7,uD)+pow(sd,mix(500.,700.,uD))*mix(14.,9.,uD));
  // Haze over the far water
  col=mix(col,mix(vec3(1.05,.72,.46),vec3(.42,.15,.09),uD),(1.-exp(-dist*.09))*.5);
  // Sand: dry, then wet and glossy where the last wave pulled back, then a thin sheet of water
  vec3 sand=mix(vec3(.5,.33,.21),vec3(.075,.045,.035),uD);
  sand*=.82+.22*noise(q*5.)+.1*(noise(q*240.)-.5);
  float wet=smoothstep(-.16,-.005,e);
  vec3 sn=normalize(vec3((noise(q*30.)-.5)*.06,1.,(noise(q*30.+7.)-.5)*.06));
  vec3 wr=reflect(rd,sn);
  vec3 ground=mix(sand,sand*.5+sky(wr)*.22+sunCol()*pow(max(dot(wr,sunDir()),0.),90.)*1.2,wet);
  float sheet=smoothstep(0.,.07,e);
  col=e<0.?ground:mix(mix(ground,col,.55),col,sheet);
  // Foam lace at the water's edge
  float lace=noise(q*vec2(26.,6.)+vec2(t*.15,0.))*noise(q*vec2(60.,14.)-vec2(t*.1,0.));
  col+=mix(vec3(1.,.9,.78),vec3(.9,.5,.32),uD)*smoothstep(.02,0.,abs(e-.006))*(.35+lace*1.4)*mix(.5,.25,uD);
  gl_FragColor=vec4(enc(col),1.);
}`;

// A quarter-size copy (four taps between texels, so it's a 4x4 average)
export const DOWN = `uniform sampler2D uTex;uniform vec2 uPx;
void main(){vec3 c=dec(texture2D(uTex,v+uPx*vec2(-1.,-1.)).rgb)+dec(texture2D(uTex,v+uPx*vec2(1.,-1.)).rgb)+dec(texture2D(uTex,v+uPx*vec2(-1.,1.)).rgb)+dec(texture2D(uTex,v+uPx).rgb);
gl_FragColor=vec4(enc(c*.25),1.);}`;

// Lens blur: gather over a disc as big as coc() says, weighting bright points so they open into round bokeh
export const BOKEH = `uniform sampler2D uTex;uniform float uR,uAsp;
void main(){
  float R=coc(v)*uR;vec3 acc=vec3(0.);float ws=0.;
  for(int i=0;i<48;i++){
    float f=float(i)+.5,a=f*2.39996,rr=sqrt(f/48.)*R;
    vec3 c=dec(texture2D(uTex,v+vec2(cos(a)/uAsp,sin(a))*rr).rgb);
    float w=1.+smoothstep(.7,3.,dot(c,vec3(.3,.59,.11)))*6.;
    acc+=c*w;ws+=w;
  }
  gl_FragColor=vec4(enc(acc/ws),1.);
}`;

// One direction of a 9-tap Gaussian (5 taps, using the texture filter for the in-betweens)
export const BLUR = `uniform sampler2D uTex;uniform vec2 uDir;
void main(){vec3 c=dec(texture2D(uTex,v).rgb)*.2270;
c+=(dec(texture2D(uTex,v+uDir*1.385).rgb)+dec(texture2D(uTex,v-uDir*1.385).rgb))*.3162;
c+=(dec(texture2D(uTex,v+uDir*3.231).rgb)+dec(texture2D(uTex,v-uDir*3.231).rgb))*.0703;
gl_FragColor=vec4(enc(c),1.);}`;

// Putting it together, then the mist where the app's text sits. uCss is the canvas's size in CSS pixels; uMist is
// 0 in the shop card (no mist) and 1 in the app. Under the mist the light from the scene is held to a range the
// theme's text colors keep 4.5:1 against (public/skins/firstlove.css): never darker than uFloor at golden hour,
// never brighter than uCeil at dusk, whatever the water is doing. At golden hour the dark parts are lifted toward
// warm gold rather than white, and the mist is thin, so the water keeps its amber and sepia (a floor near white, as
// first shipped, bleached it to beige). uDark is the mode on now (0 or 1), not uD, which
// glides from one to the other when the light/dark switch is flipped; the text colors switch at once, so the limits
// do too.
export const FINAL = `uniform sampler2D uS,uB,uG;uniform vec2 uRes,uCss;uniform float uT,uD,uDark,uMist,uFloor,uCeil;uniform vec3 uBg;uniform vec4 uM[10];
vec3 aces(vec3 x){return clamp(x*(2.51*x+.03)/(x*(2.43*x+.59)+.14),0.,1.);}
vec3 lin(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
vec3 srgb(vec3 l){return mix(l*12.92,1.055*pow(l,vec3(1./2.4))-.055,step(.0031308,l));}
void main(){
  vec2 asp=vec2(uRes.x/uRes.y,1.);
  vec3 s=dec(texture2D(uS,v).rgb),b=dec(texture2D(uB,v).rgb),g=dec(texture2D(uG,v).rgb);
  vec3 c=mix(s,b,coc(v));
  c+=g*mix(.3,.42,uD)+g*vec3(.6,.14,.04)*.22;
  // Specks of light floating close to the lens, far out of focus
  vec3 mc=mix(vec3(1.,.84,.6),vec3(1.,.55,.3),uD);
  for(int i=0;i<10;i++){vec4 m=uM[i];float d=length((v-m.xy)*asp)/m.z;float disc=smoothstep(1.,.88,d);
    c+=mc*m.w*(disc*.3+smoothstep(.78,.97,d)*disc*.35);}
  c*=mix(1.3,1.05,uD);
  c=aces(c);
  float lk=.5+.5*sin(uT*.31);
  c+=vec3(1.,.45,.2)*mix(.14,.1,uD)*(.55+.45*lk)*smoothstep(1.1,0.,length((v-vec2(1.04,1.03))*asp));
  c+=vec3(1.,.32,.42)*.06*(1.-lk*.5)*smoothstep(1.,0.,length((v-vec2(-.06,.04))*asp)*1.2);
  // Faded film: warm lifted blacks, softened whites, a vignette and grain
  c=c*mix(vec3(.93,.9,.85),vec3(.92,.86,.83),uD)+mix(vec3(.06,.04,.025),vec3(.028,.016,.014),uD);
  vec2 vv=(v-.5)*asp;c*=1.-dot(vv,vv)*mix(.3,.62,uD);
  float l=dot(c,vec3(.3,.59,.11));
  c+=(hash(floor(v*uRes)+floor(uT*24.)*vec2(17.,31.))-.5)*mix(.04,.055,uD)*(.35+.65*(1.-abs(l-.5)*2.));
  c=clamp(c,0.,1.);
  // The mist: clear behind the nav, full by the time the page title starts (like Heavenly's), and on a screen wide
  // enough for margins, only over the page's column
  vec2 px=vec2(v.x*uCss.x,(1.-v.y)*uCss.y);
  float m=uCss.x>=1280.?smoothstep(790.,610.,abs(px.x-uCss.x*.5)):smoothstep(44.,104.,px.y);
  m*=uMist;
  c=mix(c,uBg,m*mix(.12,.3,uDark));
  vec3 lc=lin(c);float y=dot(lc,vec3(.2126,.7152,.0722));
  vec3 gold=lin(vec3(1.,.87,.68));float yg=dot(gold,vec3(.2126,.7152,.0722));
  vec3 lifted=y<uFloor?mix(lc,gold,(uFloor-y)/max(yg-y,.001)):lc;
  vec3 dimmed=lc*min(1.,uCeil/max(y,.0001));
  vec3 held=srgb(mix(lifted,dimmed,uDark));
  c=mix(c,held,smoothstep(.2,.6,m));
  gl_FragColor=vec4(c,1.);
}`;
