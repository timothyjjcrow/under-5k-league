import { type Air, litFiles, SMALL_CARVING, type CarvingName, carvings } from "./carvings";
import type { Rect } from "./geometry";
import { camera, flicker, pieces, VERTEX, wander } from "./pieces";
import { fireflies, lightning, sunlight, wind } from "./weather";

// Firelight over a photograph-like carving. The picture is never warped: the
// flame only changes how much light falls on each part, how deep the shadows
// are and which side of each edge catches it. Opal is found by its colour,
// and its flashes run down the river by the distance stored in the river map.
// What passes over (SUN, FLIES, MIST, STARS, BOLT) is compiled in only for the
// pages that have it, so no page pays for another's.
const COVER = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
const WOOD = `precision highp float;
uniform sampler2D wood,river,depth;
uniform vec2 size,texels,across;
uniform vec4 rect,fire[2],flame[2];
uniform vec3 cam;
uniform float unit,turn,time,pace,sky,ember,pale,night;
#ifdef SUN
uniform vec4 sun;
#endif
#ifdef FLIES
uniform vec3 fly[FLIES];
#endif
#ifdef MIST
uniform float mist;
#endif
#ifdef STARS
uniform float stars;
#endif
#ifdef BOLT
uniform vec3 bolt;
#endif
float hash(vec2 p){p=fract(p*vec2(.1031,.1130));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x*7.);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);}
float grey(vec3 c){return dot(c,vec3(.3,.6,.1));}
// How far down the river this spot is, in river widths: 16 bits in two channels.
float down(vec2 u){
  vec2 z=vec2(800.,400.),p=u*z-.5,i=floor(p),f=p-i;vec2 k=vec2(65280.,255.)/65535.*80.;
  float a=dot(texture2D(river,(i+.5)/z).rg,k),b=dot(texture2D(river,(i+vec2(1.5,.5))/z).rg,k);
  float c=dot(texture2D(river,(i+vec2(.5,1.5))/z).rg,k),d=dot(texture2D(river,(i+1.5)/z).rg,k);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
// The grain in the sky slides sideways, two copies taking turns so it never
// jumps. Every pass takes its own path, so the same half minute never plays
// twice. No pass reaches past the soft edge kept round the moon and the hills.
vec2 slide(float lap,float p){
  float h=hash(vec2(lap*2.,3.)),j=hash(vec2(lap*2.,11.)),w=hash(vec2(lap*2.,23.));
  return vec2(.018+.01*h,(j-.5)*.014)*(p-.5)+vec2((w-.5)*.006,(h-.5)*.004);
}
vec3 grain(vec2 u,float k){
  if(k<.01)return texture2D(wood,u).rgb;
  float x=time/30.+noise(u*vec2(5.,6.)+time*.007)*.8,a=fract(x),b=fract(x+.5);
  return mix(texture2D(wood,u-k*slide(floor(x),a)).rgb,texture2D(wood,u-k*slide(floor(x+.5)+.5,b)).rgb,abs(1.-2.*a));
}
#ifdef STARS
// One pearl to a square of the sky at most, cut in like the opal: a dark seam
// round a small stone that wakes and rests in its own time.
vec3 pearls(vec2 g,float glow,float most,float size,vec3 wood){
  vec2 i=floor(g);float h=hash(i+7.);
  if(h<most)return vec3(0.);
  vec2 d=g-i-vec2(hash(i+31.),hash(i+57.))*.6-.2;
  // Four points with hollow sides, the way a star is cut into a lid.
  float r=size*(.6+.8*hash(i+83.)),m=pow(sqrt(abs(d.x))+sqrt(abs(d.y)),2.),stone=1.-smoothstep(r*.75,r*1.25,m);
  float awake=smoothstep(.5,.95,noise(vec2(time*.11+h*90.,h*400.)));
  vec3 tint=mix(vec3(.95,.86,.76),vec3(.66,.88,1.),hash(i+19.));
  float q=dot(d,d)/(r*r);
  return stone*tint*(.02+.10*glow+1.1*awake)+awake*(tint*exp(-q*9.)*.22+wood*exp(-q*.9)*1.1);
}
#endif
void main(){
  vec2 u=(vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)*unit-rect.xy)/rect.zw;
  float near=texture2D(depth,u).b;
  u=(u-vec2(.5,.42))/(1.+cam.z)+vec2(.5,.42)-cam.xy*(near-.3);
  vec3 map=texture2D(depth,u).rgb;
  float drift=map.r*sky;
  vec3 shown=grain(u,drift),base=shown*shown;
  float bright=grey(base);
  vec2 e=2.2/texels;
  float gx=dot(grain(u+vec2(e.x,0.),drift)-grain(u-vec2(e.x,0.),drift),vec3(.33));
  float gy=dot(grain(u+vec2(0.,e.y),drift)-grain(u-vec2(0.,e.y),drift),vec3(.33));
  vec3 lit=base*.08;float glow=.08;
  for(int i=0;i<2;i++){
    vec2 d=(fire[i].xy+flame[i].xy-u)*vec2(2.,1.);float r=length(d);
    float side=dot(vec2(gx,gy),d/max(r,.05))*flame[i].w;
    vec3 l=base*(1.+clamp(side*2.2,-.35,.45));
    l*=mix(1.,smoothstep(0.,.09,bright),.6*(1.25-flame[i].z));
    glow+=fire[i].w*flame[i].z/(1.+pow(r/fire[i].z,2.2));
    lit+=l*fire[i].w*flame[i].z/(1.+pow(r/fire[i].z,2.2))*mix(vec3(1.),vec3(1.1,.96,.8),clamp(r*.6,0.,1.));
  }
  float clouds=.8;
#ifdef SUN
  // A pool of low light crossing the land. The clouds thin out under it.
  {
    vec2 d=(sun.xy-u)*vec2(2.,1.);float w=sun.z/(1.+dot(d,d)*2.2);
    glow+=w*.7;clouds*=1.-.55*sun.z;
    lit+=base*(1.+clamp(dot(vec2(gx,gy),normalize(d))*2.4,-.3,.4))*w*mix(vec3(1.15,.92,.66),vec3(1.,.96,.88),sun.w);
  }
#endif
#ifdef FLIES
  // Each firefly lights the wood it passes.
  for(int i=0;i<FLIES;i++){
    vec2 d=(fly[i].xy-u)*vec2(2.,1.);
    lit+=base*fly[i].z*1.25*exp(-dot(d,d)*80.)*(1.+clamp(dot(vec2(gx,gy),d/max(length(d),.02))*3.,-.5,.8))*vec3(1.9,1.35,.42);
  }
#endif
  // Cloud shadows.
  vec2 w=u*vec2(2.6,4.2)+vec2(-time*.045,time*.008);
  float cloud=noise(w)*.65+noise(w*2.3+5.)*.35;
  lit*=mix(1.,.42+.95*smoothstep(.3,.68,cloud),clouds*(1.-map.r*.6));
  // The moon button: the flame burns low and cold light falls from above.
  if(night>0.){
    vec2 d=(vec2(.78,-.15)-u)*vec2(1.3,1.);float moon=1.15/(1.+dot(d,d)*1.6);
    lit=mix(lit,vec3(mix(bright,base.b,.25))*moon*vec3(.46,.74,1.3)+lit*vec3(.26,.21,.2),night);
  }
  if(ember>0.){
    vec2 z=4./texels;
    vec3 v=(shown*2.+texture2D(wood,u+z).rgb+texture2D(wood,u-z).rgb+texture2D(wood,u+vec2(z.x,-z.y)).rgb+texture2D(wood,u+vec2(-z.x,z.y)).rgb)/6.;
    float red=smoothstep(.45,.27,v.g/max(.05,v.r))*smoothstep(.16,.32,v.r);
    float n=noise(u*vec2(9.,13.)+vec2(time*.1,-time*.22)),breath=.5+.5*sin(time*.55+u.x*5.),hot=smoothstep(.48,.8,n);
    lit=mix(lit,lit*vec3(1.12,.86,.8),red*min(1.,ember));
    lit+=red*ember*base*vec3(2.1,.75+hot,.5)*(.1+.42*breath+1.25*hot);
  }
  float opal=smoothstep(.62+pale,.86+pale*.6,shown.b/max(.06,shown.r))*smoothstep(.2,.34,grey(shown));
  if(opal>.01){
    vec2 g=u*vec2(2.,1.),to=(fire[0].xy-u)*vec2(2.,1.);
    float angle=dot(to/max(length(to),.2),vec2(.62,.48))*.55+turn;
    float n=noise(g*vec2(17.,23.)+3.),m=noise(g*vec2(41.,37.)+9.);
    float flash=smoothstep(.42,.8,n*.68+m*.32),hue=n*1.3+m*.35+angle;
    float far=down(u),wide=dot(g,across),run=time*pace;
    float r1=noise(vec2(far*1.7-run*.55,wide*.6)),r2=noise(vec2(far*4.3-run*1.05+r1*1.5,wide*1.7+7.));
    float crest=smoothstep(.46,.78,r1*.6+r2*.4);
    lit*=1.+opal*(crest-.3);
    lit*=mix(vec3(1.),mix(vec3(.9,.99,1.14),vec3(1.),crest),opal);
    hue+=r1*.7;flash=max(flash*(.75+1.3*crest),crest*.42);
    float w1=.5+.5*sin(6.2832*hue),w2=smoothstep(.72,.98,.5+.5*sin(6.2832*(hue*.7+.3)+m*4.));
    vec3 play=mix(mix(vec3(.12,.46,1.),vec3(.1,.92,.62),w1),vec3(1.,.5,.16),w2*.8);
    float l=grey(lit);
    lit=mix(lit,vec3(l)*vec3(.86,1.,1.12)+base*.16,opal*.7);
    lit+=opal*flash*play*play*(l*1.15+bright*.1);
  }
#ifdef MIST
  // Two sheets of mist at their own pace, one behind the other. They gather in
  // the hollows, keep off the opal and take their light from the flame. The
  // bend stays small: any more and the sheets fold over into smoke rings.
  {
    vec2 g=u*vec2(2.,1.);vec2 bend=vec2(noise(g*2.6+vec2(-time*.03,2.)),noise(g*vec2(3.1,3.7)+vec2(5.,-time*.026)))-.5;
    vec2 far=g*vec2(3.4,8.)+bend*vec2(.8,1.5)+vec2(-time*.055,0.),close=g*vec2(2.3,5.2)+bend*vec2(.6,1.)+vec2(-time*.10+7.,time*.014);
    float a=noise(far)*.5+noise(far*vec2(2.1,2.3)+vec2(-time*.05,3.))*.32+noise(far*vec2(4.6,4.9)+9.)*.18;
    float b=noise(close)*.5+noise(close*vec2(2.2,2.4)+vec2(-time*.08,5.))*.32+noise(close*vec2(4.7,5.)+4.)*.18;
    float hollow=.22+.78*(1.-smoothstep(.015,.16,bright));
    float veil=smoothstep(.40,.80,a)*smoothstep(.05,.2,map.b)*(1.-smoothstep(.4,.7,map.b))+smoothstep(.42,.82,b)*smoothstep(.35,.6,map.b)*(1.-smoothstep(.75,1.,map.b))*.8;
    float fog=mist*min(1.,veil)*hollow*(1.-.85*opal);
    lit=mix(lit,lit*.88+mix(vec3(.175,.108,.062),vec3(.03,.05,.09),night)*glow,fog);
  }
#endif
#ifdef BOLT
  // Lightning a long way off: the sky swells behind the hills, and their far
  // edges catch a little of it.
  if(bolt.z>0.){
    vec2 d=(u-bolt.xy)*vec2(2.,1.);float w=bolt.z*exp(-dot(d,d)*4.2);
    lit+=vec3(.60,.52,.80)*w*(map.r*bright*2.1+(1.-map.r)*(1.-smoothstep(.05,.6,map.b))*base.g*(.4+1.3*smoothstep(.02,.35,gy*2.+abs(gx))));
  }
#endif
#ifdef STARS
  {
    float open=smoothstep(.35,.8,map.r)*(1.-opal)*stars;
    if(open>.01){vec2 g=u*vec2(2.,1.);lit+=open*(pearls(g*8.,glow,.6,.085,base)+pearls(g*19.+3.7,glow,.66,.10,base)*.6);}
  }
#endif
  lit+=(1.-opal)*map.g*map.g*base*vec3(.45,.85,1.)*(.1+.5*smoothstep(.35,.8,noise(u*vec2(16.,11.)+vec2(time*.16*pace,time*.05))));
  lit*=.6;
  float y=grey(lit);
  lit=max(vec3(0.),mix(vec3(y),lit,.92))/(1.+y*1.4);
  gl_FragColor=vec4(sqrt(lit),1.);
}`;
const PLACE = `attribute vec2 p,q;attribute vec4 c;attribute float k;uniform vec2 box;varying vec2 uv;varying vec4 tint;varying float shape;
void main(){uv=q;tint=c;shape=k;gl_Position=vec4(p.x/box.x*2.-1.,1.-p.y/box.y*2.,0.,1.);}`;
const PIECE = `precision highp float;uniform sampler2D leaves;varying vec2 uv;varying vec4 tint;varying float shape;
void main(){
  vec4 r;
  if(shape<.5){vec4 x=texture2D(leaves,uv);r=vec4(x.rgb*tint.rgb,1.)*x.a*tint.a;}
  else if(shape<1.5)r=vec4(0.,0.,0.,texture2D(leaves,uv).a*tint.a);
  else if(shape<2.5){float d=length(uv),z=exp(-d*d*5.)*(1.-smoothstep(.8,1.,d));r=vec4(tint.rgb*z*tint.a,z*tint.a*.35);}
  else{float z=smoothstep(0.,1.,uv.x)*exp(-uv.y*uv.y*6.)*(1.-smoothstep(.97,1.,uv.x));r=vec4(tint.rgb*z*tint.a,0.);}
  gl_FragColor=r;
}`;

export type Moment = {
  time: number;
  /** 0 by firelight, 1 by moonlight. */
  night: number;
  /** The box in page pixels, and where the picture sits in it. */
  width: number;
  height: number;
  rect: Rect;
  /** Which way the reader is looking, -0.5 to 0.5 each way. */
  look: readonly [x: number, y: number];
};
export type Flame = { draw: (moment: Moment) => void; putOut: () => void };

/** The parts of the drawing this page needs. */
const passing = (air: Air) =>
  [
    air.sun && "SUN",
    air.flies && `FLIES ${air.flies[0]}`,
    air.mist && "MIST",
    air.stars && "STARS",
    air.lightning && "BOLT",
  ]
    .filter(Boolean)
    .map((name) => `#define ${name}\n`)
    .join("");

async function picture(src: string) {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  await image.decode();
  return image;
}

function program(gl: WebGLRenderingContext, vertex: string, fragment: string) {
  const made = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(made);
  return made;
}

/** Light the carving on this canvas. Null when the device can't: no WebGL, or
 * only a processor pretending to be a graphics card. The still stays then. */
export async function kindle(canvas: HTMLCanvasElement, place: CarvingName): Promise<Flame | null> {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  if (!gl) return null;
  const putOut = () => gl.getExtension("WEBGL_lose_context")?.loseContext();
  try {
    const small = window.matchMedia(SMALL_CARVING).matches;
    const art = carvings[place];
    const fires = small ? art.smallFires : art.fires;
    const files = litFiles(place, small);
    const leafy = art.loose.some(([kind]) => kind === "oak");
    const { air }: { air: Air } = art;
    const [wood, river, depth, leaves] = await Promise.all([
      picture(files.wood),
      picture(files.river),
      picture(files.depth),
      leafy ? picture(files.leaves) : null,
    ]);

    const carving = program(gl, COVER, passing(air) + WOOD);
    const loose = program(gl, PLACE, PIECE);
    if (!gl.getProgramParameter(carving, gl.LINK_STATUS) || !gl.getProgramParameter(loose, gl.LINK_STATUS)) {
      putOut();
      return null;
    }
    const texture = (unit: number, image: HTMLImageElement, filter: number, format: number) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      // The river map holds numbers, not colours: no colour management.
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, filter === gl.NEAREST ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL);
      gl.texImage2D(gl.TEXTURE_2D, 0, format, format, gl.UNSIGNED_BYTE, image);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    texture(0, wood, gl.LINEAR, gl.RGB);
    texture(1, river, gl.NEAREST, gl.RGB);
    texture(2, depth, gl.LINEAR, gl.RGB);
    if (leaves) texture(3, leaves, gl.LINEAR, gl.RGBA);

    const at = (name: string) => gl.getUniformLocation(carving, name);
    const u = {
      size: at("size"), unit: at("unit"), rect: at("rect"), flame: at("flame"),
      cam: at("cam"), time: at("time"), turn: at("turn"), night: at("night"),
      sun: at("sun"), fly: at("fly"), mist: at("mist"), stars: at("stars"), bolt: at("bolt"),
    };
    gl.useProgram(carving);
    gl.uniform1i(at("wood"), 0);
    gl.uniform1i(at("river"), 1);
    gl.uniform1i(at("depth"), 2);
    // The light on an edge is measured in the large picture's pixels.
    gl.uniform2f(at("texels"), 2400, 1200);
    gl.uniform2f(at("across"), art.across[0], art.across[1]);
    gl.uniform1f(at("pace"), art.pace);
    gl.uniform1f(at("sky"), art.sky ? 1 : 0);
    gl.uniform1f(at("ember"), art.ember);
    gl.uniform1f(at("pale"), art.pale);
    gl.uniform4fv(at("fire"), fires.flat());

    const cover = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, cover);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(carving, "p");
    const drifting = gl.createBuffer();
    const fields = ([["p", 2, 0], ["q", 2, 2], ["c", 4, 4], ["k", 1, 8]] as const).map(
      ([name, length, offset]) => [gl.getAttribLocation(loose, name), length, offset * 4] as const,
    );
    const box = gl.getUniformLocation(loose, "box");
    gl.useProgram(loose);
    gl.uniform1i(gl.getUniformLocation(loose, "leaves"), 3);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    return {
      putOut,
      draw({ time, night, width, height, rect, look }) {
        const gust = air.gust ? wind(time) : { age: -1, turn: 0, lean: 0 };
        const sun = air.sun ? sunlight(time) : null;
        const sunny = sun ? sun.bright * (1 - night) : 0;
        const flames = fires.map((_, i) => {
          const [dx, dy, bright, depth] = flicker(time, i);
          // The wind bends the flame; the sun outshines it a little.
          return [dx + gust.lean * 0.06, dy, bright * (1 - 0.2 * gust.lean) * (1 - 0.3 * sunny), depth] as const;
        });
        const cam = camera(time, air.look && look);
        const flies = air.flies
          ? fireflies(time, air.flies, rect, width).map(
              ([x, y, glow]) => [x, y, air.flies?.[3] === "night" ? glow * night : glow] as const,
            )
          : [];
        gl.viewport(0, 0, canvas.width, canvas.height);

        gl.useProgram(carving);
        gl.disable(gl.BLEND);
        for (const [i] of fields) gl.disableVertexAttribArray(i);
        gl.bindBuffer(gl.ARRAY_BUFFER, cover);
        gl.enableVertexAttribArray(corner);
        gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
        gl.uniform2f(u.size, canvas.width, canvas.height);
        gl.uniform1f(u.unit, width / canvas.width);
        gl.uniform4f(u.rect, rect.x, rect.y, rect.w, rect.h);
        gl.uniform4fv(u.flame, flames.flat());
        gl.uniform3f(u.cam, cam[0], cam[1], cam[2]);
        gl.uniform1f(u.time, time);
        gl.uniform1f(u.turn, wander(time * 0.13, 70) * 0.35);
        gl.uniform1f(u.night, night);
        if (sun) gl.uniform4f(u.sun, sun.x, sun.y, sunny * 1.05, sun.up);
        if (flies.length) gl.uniform3fv(u.fly, flies.flat());
        if (air.mist) gl.uniform1f(u.mist, air.mist * (1 - 0.75 * sunny));
        if (air.stars) gl.uniform1f(u.stars, air.stars === "night" ? night : 1);
        if (air.lightning) {
          const { x, y, bright } = lightning(time);
          gl.uniform3f(u.bolt, x, y, bright);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        const corners = pieces(art, time, rect, fires, flames, cam, gust, flies);
        gl.useProgram(loose);
        gl.enable(gl.BLEND);
        gl.disableVertexAttribArray(corner);
        gl.uniform2f(box, width, height);
        gl.bindBuffer(gl.ARRAY_BUFFER, drifting);
        gl.bufferData(gl.ARRAY_BUFFER, corners, gl.DYNAMIC_DRAW);
        for (const [i, length, offset] of fields) {
          gl.enableVertexAttribArray(i);
          gl.vertexAttribPointer(i, length, gl.FLOAT, false, VERTEX * 4, offset);
        }
        gl.drawArrays(gl.TRIANGLES, 0, corners.length / VERTEX);
      },
    };
  } catch {
    // A picture that didn't arrive: the still is already on the page.
    putOut();
    return null;
  }
}
