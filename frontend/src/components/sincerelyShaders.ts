// The Sincerely theme's water (SincerelySky.tsx), as WebGL shaders. They're plain strings in their own file so
// frontend/scripts/make-sincerely-card.py can read them too and draw the shop card from the same picture.
//
// The picture is clear, shallow water seen from above on a bright day, painted the way an anime background is: flat
// tones with crisp, lumpy edges rather than smooth gradients. From the bottom up:
// - the bed: rounded pebbles, mint in the shallows through aqua and turquoise to sapphire pools, where the water
//   carries dark wavelets instead;
// - the sun's net of light on the bed (caustics), worked out from the same ripples that bend the picture;
// - the sky lying on the water: heaped white clouds with periwinkle creases, drifting;
// - thin white ripple arcs, glints, cherry petals floating by with their shadows on the bed, a few more blowing
//   past close to the eye, and a sealed letter resting on the water.
// A tick sends rings out from the checkmark (uS), which bend everything they pass.
//
// Everything that moves with time uses uT, which wraps every hour (WRAP in SincerelySky.tsx): each speed below is a
// whole number of turns an hour (the W(n) ones), or a whole number of tiles (petals), so nothing jumps at the wrap.
// The clouds' drift is uDrift, counted by the app, and scrolling pushes the water along (uFlow).
//
// Under the page's column (uCol, in CSS pixels) the light is held no darker than uFloor, so the theme's text keeps
// 4.5:1 on it (public/skins/sincerely.css): dark water is lifted, keeping its hue, so a sapphire pool turns bright
// cyan under text rather than grey. uHold is 0 for the shop card, which has no text on it.

export const VS = "attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}";

export const FS = `precision highp float;varying vec2 v;
uniform vec2 uRes,uCss,uCol,uFlow,uDrift;uniform float uT,uFloor,uHold,uZoom;uniform vec4 uS[4];
#define W(n) (float(n)*.0017453293)
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 hash2(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<3;i++){s+=a*noise(p);p=p*2.03+vec2(17.3,9.1);a*=.5;}return s/.875;}
// Nearest and second-nearest point of a scattered grid, and a random number for the nearest's cell
vec3 cells(vec2 p){vec2 i=floor(p),f=fract(p);float a=8.,b=8.;vec2 id=i;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));vec2 r=g+hash2(i+g)-f;float d=dot(r,r);
    if(d<a){b=a;a=d;id=i+g;}else if(d<b)b=d;}
  return vec3(sqrt(a),sqrt(b),hash(id+.5));}
// Heaped lumps, two sizes
float heap(vec2 p){return noise(p*6.5)*.55+noise(p*14.+3.7)*.45;}
vec3 lin(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
vec3 srgb(vec3 l){return mix(l*12.92,1.055*pow(l,vec3(1./2.4))-.055,step(.0031308,l));}

// The bed's color by depth: mint shallows through aqua, turquoise and teal, then the pools, cerulean to navy
vec3 ramp(float d){
  vec3 c=mix(vec3(.80,.94,.90),vec3(.60,.86,.86),smoothstep(0.,.16,d));
  c=mix(c,vec3(.47,.75,.83),smoothstep(.12,.36,d));
  c=mix(c,vec3(.35,.62,.74),smoothstep(.32,.56,d));
  c=mix(c,vec3(.13,.53,.76),smoothstep(.54,.72,d));
  c=mix(c,vec3(.035,.33,.60),smoothstep(.7,.88,d));
  return mix(c,vec3(.02,.17,.37),smoothstep(.86,1.,d));}
// The water's surface: its slope from five slow swells, which bends what's under and on it
vec2 swell(vec2 q,float t){vec2 g=vec2(0.);
  for(int i=0;i<5;i++){float f=float(i),a=f*2.4+.5;vec2 d=vec2(cos(a),sin(a));
    float k=3.2+f*1.9,w=W(floor(240.+f*83.));
    g+=d*cos(k*dot(d,q)-w*t+f*1.7)*(.5-f*.06);}
  return g;}
// The sun's net of light on the bed: how much the ripples above focus it. Seven ripples, each bending the light
// by the same amount, so where their bending cancels the light piles up into bright lines.
float caustic(vec2 q,float t){float xx=0.,yy=0.,xy=0.;
  for(int i=0;i<7;i++){float f=float(i),a=f*2.399+.6+sin(f*5.3)*.4;vec2 d=vec2(cos(a),sin(a));
    float k=15.+f*4.6,w=W(floor(300.+f*71.));
    float s=sin(k*dot(d,q)-w*t+f*1.9)*.6;
    xx-=d.x*d.x*s;yy-=d.y*d.y*s;xy-=d.x*d.y*s;}
  float det=(1.+xx)*(1.+yy)-xy*xy;
  return 1./(abs(det)+.07);}
// A cherry petal: an egg, wider at the top, with a notch in its tip. u is in petal lengths; e is how soft the edge is.
float petal(vec2 u,float e){
  float y=clamp(u.y,-1.,1.),wd=.66*sqrt(1.-y*y)*(1.+.32*y);
  float a=smoothstep(0.,e,wd-abs(u.x))*step(abs(u.y),1.);
  return a*smoothstep(0.,e,abs(u.x)-(u.y-.62)*.55);}

void main(){
  vec2 px=vec2(v.x*uCss.x,(1.-v.y)*uCss.y);
  float t=uT,one=1./450./uZoom;
  vec2 q=px*one;
  // The page's column: 1 where text sits
  float colm=uHold*smoothstep(-90.,0.,px.x-uCol.x)*smoothstep(-90.,0.,uCol.y-px.x);

  // Rings from ticks: each a few ripples spreading from the checkmark and dying away
  vec2 ring=vec2(0.);float crest=0.;
  for(int i=0;i<4;i++){vec4 s=uS[i];if(s.w<=0.)continue;
    vec2 d=px-s.xy;float r=length(d)+.001,R=24.+s.z*210.,ph=(r-R)/6.5;
    float env=exp(-ph*ph*.012)*step(ph,3.2)*s.w*pow(max(0.,1.-s.z/3.6),1.3)*smoothstep(0.,26.,r);
    ring+=d/r*cos(ph)*env;
    crest+=smoothstep(2.6,.9,abs(mod(ph+3.1416,6.2832)-3.1416)*6.5)*env;}

  vec2 g=swell(q,t)+ring*4.;
  vec2 flow=uFlow;

  // ---- Petals on the water: one to a cell of a grid that drifts with the current (7 tiles an hour across, 1 down),
  // most cells empty. Worked out here, drawn twice below: its shadow on the bed, then the petal. ----
  vec2 pcs=vec2(.52,.5),pn=vec2(8.,6.);
  vec2 pg=(q+g*.002-flow*.8-vec2(7.,1.)*pn*pcs/3600.*t)/pcs,pid=mod(floor(pg),pn);
  vec2 ph1=hash2(pid+vec2(3.,11.)),ph2=hash2(pid+vec2(27.,5.));
  float pon=step(ph2.y,.6),psz=(8.+ph2.x*7.)*one;
  vec2 pd=(fract(pg)-.3-.4*ph1-.05*vec2(sin(t*W(floor(140.+ph1.x*200.))+ph1.y*9.),cos(t*W(floor(110.+ph1.y*200.))+ph1.x*9.)))*pcs;
  float pan=ph1.x*6.283+sin(t*W(floor(90.+ph1.y*150.))+ph2.x*20.)*.7;
  mat2 prot=mat2(cos(pan),-sin(pan),sin(pan),cos(pan));

  // ---- The sky on the water: where the clouds lie ----
  vec2 qc=q*.8+g*.016+uDrift+flow*.35;
  // Bent out of shape first, so no edge is ever a clean curve
  vec2 wq=qc+(noise(qc*2.3)-.5)*vec2(.3,-.22);
  float cov=fbm(wq*1.2+vec2(0.,5.));
  float puff=heap(wq);
  float dens=cov-.575+(puff-.5)*.3;
  // One scatter of soft round dabs does two jobs. On the bed they're the pebbles. On the surface they're how small
  // ripples break up a reflection: each dab shows a little more or less cloud than its neighbours, so a cloud's edge
  // is a scatter of dabs, and inside it's mottled white, pale blue and lavender.
  vec2 qb=q+g*.006+flow;
  vec3 pb=cells(qb*27.);
  float own=fract(pb.z*7.);
  float dr=.5+.3*fract(pb.z*5.3),disc=smoothstep(dr,dr-.3,pb.x)*smoothstep(0.,.22,pb.y-pb.x);
  float dd=dens+(pb.z-.5)*.13*disc+(noise(q*8.+3.)-.5)*.09;
  float cl=smoothstep(0.,.05,dd);

  vec3 col=vec3(1.);
  // ---- The bed, wherever a cloud isn't hiding it ----
  if(cl<.995){
    // How deep: shallows, then pools. A wide, slow shape with a finer one on it.
    float dn=fbm(qb*.55+vec2(3.1,8.7));
    float depth=smoothstep(.34,.86,dn+.2*(noise(qb*2.6+vec2(11.,2.))-.5));
    float green=noise(qb*1.5+vec2(40.,17.))*.65+noise(qb*3.3+vec2(4.,31.))*.35;
    // Pebbles: each a shade of its own from a little up or down the bed's colors, lighter or darker than the gaps
    // between them. They fade as the water deepens.
    float clear=1.-smoothstep(.3,.8,depth);
    float rad=.3+.34*pb.z,stone=smoothstep(rad,rad-.2,pb.x)*smoothstep(0.,.14,pb.y-pb.x);
    vec3 bed=ramp(clamp(depth+(own-.5)*.3*stone*clear,0.,1.));
    // Sea green where weed grows in the shallows
    bed=mix(bed,vec3(.56,.82,.70),smoothstep(.45,.7,green+(own-.5)*.2*stone)*(1.-smoothstep(.3,.6,depth))*.8);
    bed*=1.+clear*(stone*(own*.24-.05)*(.5+.5*smoothstep(0.,.3,depth))-.03);
    // One stone in a dozen catches the sun through the water
    bed=mix(bed,vec3(.9,.98,.97),stone*step(.92,own)*clear*.5);
    bed*=1.+clear*(noise(qb*5.+7.)-.5)*.14;
    // The net of light
    float ca=caustic(qb+g*.004,t);
    bed+=vec3(.8,.97,.92)*smoothstep(2.6,7.5,ca)*mix(.16,.1,depth)*(.5+.5*smoothstep(0.,.25,depth));
    bed+=vec3(.5,.8,.8)*smoothstep(.8,2.6,ca)*.04;
    // Deep water shows its surface instead: dark, slanting wavelets and thin bright ones between them
    // (they slide to and fro rather than on and on, so they're back where they started when the clock wraps)
    float deep=smoothstep(.56,.85,depth);
    if(deep>0.){
      vec2 qw=q+g*.02+flow*.6;
      float wl=noise(vec2(dot(qw,vec2(.82,.57))*4.2,dot(qw,vec2(-.57,.82))*15.)+vec2(sin(t*W(46.))*1.5,cos(t*W(31.))*.4));
      float wl2=noise(vec2(dot(qw,vec2(.82,.57))*8.,dot(qw,vec2(-.57,.82))*31.)-vec2(sin(t*W(58.)+1.)*1.8,3.+cos(t*W(37.))*.5));
      bed=mix(bed,bed*vec3(.45,.6,.75),deep*smoothstep(.56,.62,wl)*.8);
      bed+=vec3(.3,.75,.95)*deep*smoothstep(.7,.74,wl2)*.5;}
    // The petal's shadow, down and to the right of it
    bed*=1.-pon*petal(prot*(pd-vec2(7.,10.)*one)/psz,.5)*vec3(.27,.18,.13);
    // Where there's open sky above, deeper water takes a little of its blue
    col=mix(bed,vec3(.50,.70,.92),.16*smoothstep(.1,.5,depth));
  }
  // ---- The clouds: broad lavender where one is thin or turned from the sun ----
  float tone=dd*3.2+(puff-.5)*.8-(noise(wq*1.7+vec2(9.,3.))-.45)*1.1+(fract(pb.z*9.1)-.5)*.55*disc;
  vec3 cloud=mix(vec3(.72,.82,.97),vec3(.83,.90,.985),smoothstep(-.35,-.05,tone));
  cloud=mix(cloud,vec3(.975,.99,1.),smoothstep(0.,.35,tone));
  col=mix(col,cloud,cl*.93);
  // A soft bloom around them
  col+=vec3(.9,.97,1.)*smoothstep(-.12,.05,dens)*(1.-cl)*.1;

  // ---- Ripple arcs: thin, broken white lines circling two far-off points ----
  float arcs=0.;
  for(int i=0;i<2;i++){float f=float(i);
    vec2 c=i==0?vec2(uCss.x*one*.93,uCss.y*one*1.25):vec2(-.35,-.3);
    vec2 d=q+g*.004-c;float r=length(d),an=atan(d.y,d.x);
    float ph=r*15.-t*W(floor(150.+f*40.));
    // Which ring this is, counted in tens: each turns a multiple of ten times an hour, so the count comes round
    float id=mod(floor((ph+3.1416)/6.2832),10.);
    float off=abs(mod(ph+3.1416,6.2832)-3.1416)/15./one;
    if(off<2.4){
      float brk=smoothstep(.48,.6,noise(vec2(an*r*4.+id*17.,id*3.1+f*9.)))*smoothstep(.3,.5,hash(vec2(id,f)));
      arcs+=smoothstep(2.4,.7,off)*brk*smoothstep(2.8,.6,r)*smoothstep(.15,.5,r);}}
  col=mix(col,vec3(1.),min(1.,arcs*.85+crest*1.15));

  // ---- Glints: four-point stars that come and go ----
  vec2 sg=q*4.6+vec2(.3,.7);vec2 si=floor(sg);float sh=hash(si);
  if(sh>.5){
    vec2 sd=(fract(sg)-.5-(hash2(si+3.)-.5)*.6)/4.6/one;
    float tw=pow(max(0.,sin(t*W(floor(260.+sh*380.))+sh*40.)),14.);
    float star=exp(-abs(sd.x)*.22-abs(sd.y)*1.6)+exp(-abs(sd.y)*.22-abs(sd.x)*1.6)+exp(-dot(sd,sd)*.07)*1.4;
    col+=vec3(1.)*tw*min(star,1.6)*.75;}

  // ---- A sealed letter and a written page, drifting by on the water ----
  // Each crosses a wide tile a few times an hour, so there's about one of each on a computer's screen, and on a
  // phone one floats through now and then.
  {
    vec2 tl=vec2(4.2,2.7);
    vec2 d=mod(q+g*.0015-vec2(.9,1.75)-vec2(7.*tl.x,2.*tl.y)/3600.*t-flow*.8+tl*.5,tl)-tl*.5;
    if(dot(d,d)<.09){
    float an=-.42+sin(t*W(55.))*.1;
    vec2 e=mat2(cos(an),-sin(an),sin(an),cos(an))*d/one/1.45;
    vec2 hs=vec2(52.,34.);
    float box=max(abs(e.x)-hs.x,abs(e.y)-hs.y);
    vec2 es=e-vec2(8.,12.);
    col*=1.-smoothstep(9.,-7.,max(abs(es.x)-hs.x,abs(es.y)-hs.y))*vec3(.3,.2,.14);
    // The back of the envelope: the flap folded down to the seal, and the two seams running up to it
    float ax=abs(e.x)/hs.x,fl=4.-ax*(hs.y+4.)-e.y,sm=e.y-4.-ax*(hs.y-4.);
    vec3 pc=mix(vec3(.985,.99,1.),vec3(.90,.935,.985),smoothstep(-.8,.8,fl));
    pc=mix(pc,vec3(.955,.97,.995),smoothstep(-.8,.8,sm));
    float ln=max(smoothstep(1.5,.5,abs(fl)*.84),smoothstep(1.4,.4,abs(sm)*.9)*step(4.,e.y));
    ln=max(ln,smoothstep(2.2,1.,-box)*step(box,0.));
    pc=mix(pc,vec3(.55,.63,.78),ln*.8);
    // The wax seal: pressed a little off-round, a darker ring where the stamp bit, a highlight on its shoulder
    vec2 w=e-vec2(0.,4.);float wr=length(w),wa=atan(w.y,w.x);
    float edge=9.5+sin(wa*5.+1.)*.9+sin(wa*3.+4.)*.6;
    vec3 wax=mix(vec3(.66,.13,.28),vec3(.50,.07,.19),smoothstep(4.2,5.,wr)*smoothstep(6.6,5.8,wr));
    wax=mix(wax,vec3(.88,.42,.52),smoothstep(3.4,1.,length(w-vec2(-3.4,-3.8)))*.75);
    pc=mix(pc,wax,smoothstep(edge+.7,edge-.7,wr));
    col=mix(col,pc,smoothstep(.8,-.8,box));}
  }
  {
    vec2 tl=vec2(3.6,3.1);
    vec2 d=mod(q+g*.0015-vec2(2.7,.2)-vec2(5.*tl.x,-3.*tl.y)/3600.*t-flow*.8+tl*.5,tl)-tl*.5;
    if(dot(d,d)<.09){
    float an=.34+sin(t*W(47.)+2.)*.1;
    vec2 e=mat2(cos(an),-sin(an),sin(an),cos(an))*d/one/1.3;
    vec2 hs=vec2(44.,60.);
    float box=max(abs(e.x)-hs.x,abs(e.y)-hs.y);
    vec2 es=e-vec2(8.,12.);
    col*=1.-smoothstep(9.,-7.,max(abs(es.x)-hs.x,abs(es.y)-hs.y))*vec3(.3,.2,.14);
    vec3 pc=mix(vec3(1.,.975,.945),vec3(.975,.955,.95),smoothstep(-hs.y,hs.y,e.y+e.x*.4));
    // Handwriting: lines of joined-up loops, broken into words, each line ending where it ends
    float row=floor((e.y+52.)/9.5),ry=mod(e.y+52.,9.5)-4.75+sin(e.x*1.15+row*2.3)*1.5+sin(e.x*.41+row)*.8;
    float ink=smoothstep(1.3,.4,abs(ry))*step(0.,row)*step(row,9.5);
    ink*=step(abs(e.x+2.-(hash(vec2(row,3.))-.5)*4.),34.-hash(vec2(row,8.))*hash(vec2(row,8.))*30.);
    ink*=smoothstep(.2,.3,noise(vec2(e.x*.2+row*9.,row)));
    pc=mix(pc,vec3(.36,.38,.56),ink*.6);
    pc=mix(pc,vec3(.62,.66,.78),smoothstep(2.,1.,-box)*step(box,0.)*.7);
    col=mix(col,pc,smoothstep(.8,-.8,box));}
  }

  // ---- The petal ----
  {
    vec2 u=prot*pd/psz;
    vec3 pc=mix(vec3(.965,.66,.775),vec3(1.,.955,.97),smoothstep(-.9,.7,u.y));
    pc=mix(pc,vec3(.93,.52,.68),smoothstep(.12,0.,abs(u.x))*smoothstep(.2,-.9,u.y)*.5);
    col=mix(col,pc,pon*petal(u,.22));
  }
  // ---- And a few blowing past, close to the eye and out of focus ----
  for(int i=0;i<3;i++){float f=float(i);vec2 h=hash2(vec2(f,43.7)),h2=hash2(vec2(f,61.9));
    vec2 tl=vec2(3.4,2.2);
    vec2 vel=vec2(floor(38.+h2.x*30.)*tl.x,floor(10.+h2.y*14.)*tl.y)/3600.;
    vec2 d=mod(q-h*tl-vel*t-flow*1.6+tl*.5,tl)-tl*.5;
    d.y+=sin(t*W(floor(200.+h.x*200.))+f*2.)*.03;
    float sz=(20.+h2.y*22.)*one;
    if(dot(d,d)<sz*sz*9.){
      float an=h.y*6.283+t*W(floor(120.+h.x*240.))*(h.x>.5?1.:-1.);
      vec2 u=mat2(cos(an),-sin(an),sin(an),cos(an))*d/sz;
      // Tumbling: it turns edge-on and back
      u.x/=.35+.65*abs(cos(t*W(floor(330.+h2.x*300.))+f));
      vec3 pc=mix(vec3(.98,.72,.82),vec3(1.,.95,.965),smoothstep(-.9,.7,u.y));
      col=mix(col,pc,petal(u,.5)*(.62-.3*colm));}}

  col=clamp(col,0.,1.);
  // ---- Under text: never darker than the floor ----
  if(colm>0.){
    vec3 lc=lin(col);float y=dot(lc,vec3(.2126,.7152,.0722));
    float lo=uFloor+.3*y,yy=.5*(y+lo+sqrt((y-lo)*(y-lo)+.0012));
    vec3 up=lc*(yy/max(y,.0001));
    // Whatever went past white comes back as white light, so the brightness asked for is the brightness shown
    float over=max(0.,dot(max(up-1.,0.),vec3(.2126,.7152,.0722)));
    up=min(up,1.);up+=(1.-up)*min(1.,over/max(1.-dot(up,vec3(.2126,.7152,.0722)),.001));
    col=mix(col,srgb(up),colm);}
  // A breath of dither so the flat tones never band
  col+=(hash(floor(v*uRes)+floor(t*24.)*vec2(17.,31.))-.5)*.008;
  gl_FragColor=vec4(col,1.);
}`;
