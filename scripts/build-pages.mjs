// 打包纯静态 GitHub Pages 在线 3D 展示页（docs/index.html + docs/scenes.json + docs/assets/*.png）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileGamePipe } from '../src/dsl.mjs';
import { MATERIAL_PRESETS } from '../src/pbr.mjs';
import { socketsWithWorldPos } from '../src/studio.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EXAMPLES_DIR = path.join(ROOT, 'examples');
const OUTPUT_DIR = path.join(ROOT, 'output');
const DOCS_DIR = path.join(ROOT, 'docs');
const ASSETS_DIR = path.join(DOCS_DIR, 'assets');

fs.mkdirSync(ASSETS_DIR, { recursive: true });

// 1. 拷贝 4 张代表性四视图 PNG 到 docs/assets 供 README 展示
const featuredImages = [
  'cyber_helmet_hd_quadview.png',
  'arcane_dragon_staff_quadview.png',
  'dungeon_gatehouse_quadview.png',
  'indie_knight_hero_quadview.png',
];
for (const img of featuredImages) {
  const src = path.join(OUTPUT_DIR, img);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(ASSETS_DIR, img));
}

// 2. 预编译全部 7 套资产为轻量静态 JSON（舍入小数压缩体积）
const order = [
  { id: 'cyber_helmet_hd.gf', label: '🪖 次世代科幻头盔 (S级·细分曲面+3D软管)' },
  { id: 'arcane_dragon_staff.gf', label: '🐉 盘绕魔龙法杖 (3D样条双龙角+动画)' },
  { id: 'dungeon_gatehouse.gf', label: '🏰 地牢城门套件 (S级·CSG挖洞+3盒可穿行碰撞)' },
  { id: 'indie_knight.gf', label: '🛡️ 卡通描边勇者骑士 (4 个动画片段)' },
  { id: 'cyber_rifle.gf', label: '🔫 赛博脉冲步枪 (硬表面+合批-60%)' },
  { id: 'mech_drone.gf', label: '🤖 科幻机甲哨兵 (骨骼层级+悬浮动画)' },
  { id: 'runic_greatsword.gf', label: '⚔️ 符文重剑 (轮廓拉伸倒角+刀光挂点)' },
];

const roundArr = (arr, digits = 3) => {
  const f = Math.pow(10, digits);
  return arr.map(v => Math.round(v * f) / f);
};

const scenes = {};
for (const item of order) {
  const code = fs.readFileSync(path.join(EXAMPLES_DIR, item.id), 'utf8');
  const asset = compileGamePipe(code);
  scenes[item.id] = {
    label: item.label,
    code,
    name: asset.name,
    style: asset.style,
    stats: { ...asset.stats, rssMB: Number((process.memoryUsage().rss / 1048576).toFixed(1)) },
    lint: asset.lint,
    collider: asset.collider,
    colliders: asset.colliders && asset.colliders.length > 0 ? asset.colliders : [asset.collider],
    sockets: socketsWithWorldPos(asset),
    bones: asset.bones,
    animations: asset.animations,
    parts: asset.parts.map(p => {
      const preset = MATERIAL_PRESETS[p.mesh.material] || MATERIAL_PRESETS.gunmetal;
      return {
        name: p.name,
        parent: p.parent,
        pivot: p.pivot,
        material: p.mesh.material,
        isOutline: Boolean(p.isOutline),
        matProps: {
          baseColor: preset.baseColor,
          accentColor: preset.accentColor,
          metallic: preset.metallic,
          roughness: preset.roughness,
          emissive: preset.emissive,
          pattern: preset.pattern,
        },
        lods: p.lodMeshes.map(m => ({
          positions: roundArr(m.positions.flat(), 3),
          normals: roundArr(m.normals.flat(), 2),
          uvs: roundArr(m.uvs.flat(), 2),
          colors: roundArr((m.colors && m.colors.length === m.positions.length ? m.colors : m.positions.map(() => [1, 1, 1])).flat(), 2),
          indices: m.indices,
          tris: m.triangleCount,
        })),
      };
    }),
  };
}

fs.writeFileSync(path.join(DOCS_DIR, 'scenes.json'), JSON.stringify({ order, scenes }));

// 3. 写入纯静态零外网依赖 WebGL2 在线展示页 docs/index.html
const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>MeshForge v3 — 在线 3D 交互展示台</title>
<style>
  :root { --bg:#0b0f17; --panel:#111827; --panel2:#162033; --border:#25344d; --accent:#38bdf8; --green:#34d399; --amber:#fbbf24; --text:#e2e8f0; --muted:#94a3b8; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { background:var(--bg); color:var(--text); font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",monospace; height:100vh; display:flex; flex-direction:column; overflow:hidden; }
  header { background:var(--panel); border-bottom:1px solid var(--border); display:flex; align-items:center; justify-content:space-between; padding:8px 14px; gap:8px; flex-wrap:wrap; }
  .brand { display:flex; align-items:center; gap:8px; font-weight:700; font-size:14px; }
  .badge { font-size:11px; padding:2px 8px; border-radius:999px; background:rgba(56,189,248,0.15); color:var(--accent); border:1px solid rgba(56,189,248,0.35); }
  .badge-g { background:rgba(52,211,153,0.14); color:var(--green); border-color:rgba(52,211,153,0.35); }
  .toolbar { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
  select, button, a.btn { background:var(--panel2); color:var(--text); border:1px solid var(--border); padding:5px 10px; border-radius:6px; font-size:12px; cursor:pointer; text-decoration:none; }
  button:hover, select:hover, a.btn:hover { border-color:var(--accent); }
  button.active { background:rgba(56,189,248,0.22); border-color:var(--accent); color:#fff; }
  main { flex:1; display:grid; grid-template-columns:minmax(0,1fr) minmax(260px,34%); min-height:0; }
  @media (max-width:920px) { main { grid-template-columns:1fr; grid-template-rows:62% 38%; } .code-pane { border-left:none; border-top:1px solid var(--border); } }
  .vp { position:relative; background:radial-gradient(circle at 50% 42%, #182338 0%, #090d14 100%); overflow:hidden; }
  canvas { width:100%; height:100%; display:block; cursor:grab; }
  canvas:active { cursor:grabbing; }
  .hud { position:absolute; top:12px; left:12px; pointer-events:none; background:rgba(11,15,23,0.82); border:1px solid var(--border); border-radius:10px; padding:10px 13px; font-size:12px; line-height:1.7; }
  .hud b { color:var(--accent); } .hud .g { color:var(--green); font-weight:700; } .hud .a { color:var(--amber); font-weight:700; }
  .lint { position:absolute; top:12px; right:12px; max-width:270px; background:rgba(11,15,23,0.84); border:1px solid var(--border); border-radius:10px; padding:9px 12px; font-size:11.5px; line-height:1.5; }
  .anim-bar { position:absolute; bottom:58px; left:12px; display:none; gap:6px; align-items:center; background:rgba(11,15,23,0.82); padding:6px 10px; border-radius:9px; border:1px solid var(--border); font-size:11.5px; }
  .ctrls { position:absolute; bottom:12px; left:12px; display:flex; gap:5px; flex-wrap:wrap; background:rgba(11,15,23,0.82); padding:7px; border-radius:10px; border:1px solid var(--border); }
  .code-pane { background:var(--panel); border-left:1px solid var(--border); display:flex; flex-direction:column; min-height:0; }
  .pane-head { padding:9px 12px; border-bottom:1px solid var(--border); font-size:12px; color:var(--muted); display:flex; justify-content:space-between; }
  pre { flex:1; overflow:auto; background:#0c111b; color:#dbeafe; padding:12px; font-size:12px; line-height:1.55; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span>⚡ MeshForge v3</span>
    <span class="badge">AI 原生轻量游戏建模引擎</span>
    <span class="badge badge-g">零运行时依赖 · 纯 Node.js</span>
  </div>
  <div class="toolbar">
    <select id="presetSelect"></select>
    <select id="styleSelect">
      <option value="">默认画风</option>
      <option value="pbr_standard">写实 PBR</option>
      <option value="cel_anime">二次元赛璐珞</option>
      <option value="lowpoly_fantasy">低模奇幻暖光</option>
      <option value="ps1_retro">PS1 独立复古</option>
    </select>
    <a class="btn" href="https://github.com/dgh19981102-max/meshforge" target="_blank">⭐ GitHub 源码</a>
  </div>
</header>
<main>
  <div class="vp">
    <canvas id="glCanvas"></canvas>
    <div class="hud" id="hud">正在加载预编译 3D 资产...</div>
    <div class="lint" id="lint"></div>
    <div class="anim-bar" id="animBar"><span style="color:#94a3b8">🎬 动画片段：</span><div id="clips" style="display:flex;gap:5px;"></div></div>
    <div class="ctrls">
      <button data-mode="0" class="mbtn active">实机渲染</button>
      <button data-mode="1" class="mbtn">拓扑线框</button>
      <button data-mode="2" class="mbtn">UV 棋盘格</button>
      <button data-mode="3" class="mbtn">法线检查</button>
      <button data-lod="0" class="lbtn active">LOD0</button>
      <button data-lod="1" class="lbtn">LOD1</button>
      <button data-lod="2" class="lbtn">LOD2</button>
      <button id="btnSock" class="active">挂点</button>
      <button id="btnCol" class="active">碰撞体</button>
      <button id="btnSpin" class="active">自动旋转</button>
    </div>
  </div>
  <div class="code-pane">
    <div class="pane-head"><span>GamePipe 源码（大模型直接生成此脚本）</span><span id="meta"></span></div>
    <pre id="codeView"></pre>
  </div>
</main>
<script>
const canvas = document.getElementById('glCanvas');
const gl = canvas.getContext('webgl2', { antialias: true });
const VS = \`#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNorm; layout(location=2) in vec2 aUv; layout(location=3) in vec3 aColor;
uniform mat4 uProj, uView, uModel; out vec3 vWP, vWN, vCol; out vec2 vUv;
void main(){ vec4 wp = uModel * vec4(aPos,1.0); vWP = wp.xyz; vWN = normalize(mat3(uModel)*aNorm); vUv = aUv; vCol = aColor; gl_Position = uProj*uView*wp; }\`;
const FS = \`#version 300 es
precision highp float;
in vec3 vWP, vWN, vCol; in vec2 vUv;
uniform vec3 uCam, uBase, uAcc, uEm; uniform float uMet, uRgh; uniform int uMode, uPat, uSty, uOut, uWire;
out vec4 fc;
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  if(uWire==1){ fc=vec4(0.22,0.82,1.0,0.92); return; }
  if(uWire==2){ fc=vec4(0.20,0.95,0.55,1.0); return; }
  if(uWire==3){ fc=vec4(0.98,0.72,0.18,0.95); return; }
  if(uWire==4){ fc=vec4(0.20,0.28,0.40,0.55); return; }
  if(uOut==1){ fc=vec4(0.04,0.05,0.08,1.0); return; }
  vec3 N = normalize(vWN); if(!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCam - vWP);
  if(uMode==3){ fc=vec4(N*0.5+0.5,1.0); return; }
  vec2 uv = (uSty==3) ? floor(vUv*24.0)/24.0 : vUv;
  float pat = 0.5;
  if(uPat==1) pat = 0.45 + 0.45*sin(uv.y*120.0 + h21(floor(uv*36.0))*3.0);
  else if(uPat==2) pat = mod(floor(uv.x*26.0)+floor(uv.y*26.0),2.0)>0.5 ? 0.82 : 0.28;
  else if(uPat==3){ vec2 f=fract(uv*4.0); pat = mix(0.15,0.78, step(0.035,f.x)*step(0.035,f.y)*step(f.x,0.965)*step(f.y,0.965)); }
  else if(uPat==4){ float ry=floor(uv.y*6.0); float of=mod(ry,2.0)*0.5; vec2 f=fract(vec2(uv.x*3.0+of,uv.y*6.0)); pat = mix(0.10,0.35+0.65*h21(vec2(floor(uv.x*3.0+of),ry)), step(0.06,f.x)*step(f.x,0.94)*step(0.09,f.y)*step(f.y,0.91)); }
  else if(uPat==5){ pat = step(0.04,fract(uv.x*4.0))*(0.3+0.7*(0.5+0.5*sin(uv.x*32.0+sin(uv.y*8.0)*2.5))); }
  vec3 alb = mix(uBase, uAcc, clamp(pat,0.0,1.0));
  if(uMode==2){ vec2 c=floor(vUv*10.0); alb = mix(vec3(0.16,0.20,0.28), vec3(0.92,0.95,1.0), mod(c.x+c.y,2.0)); }
  else alb = clamp(alb * vCol, 0.0, 1.0);
  vec3 L1 = normalize(vec3(0.65,0.85,0.55)), L2 = normalize(vec3(-0.75,0.35,-0.55));
  float ndl1 = max(dot(N,L1),0.0);
  vec3 col = vec3(0.0);
  if(uSty==1 && uMode!=2){
    float band = ndl1>0.55 ? 1.08 : (ndl1>0.18 ? 0.76 : 0.44);
    float spec = step(0.90, max(dot(N,normalize(V+L1)),0.0))*(0.25+0.55*uMet);
    float rim = step(0.62, 1.0-max(dot(N,V),0.0))*0.28;
    col = alb*band + vec3(spec) + vec3(0.55,0.78,1.0)*rim + uEm*1.45;
  } else {
    float r=clamp(uRgh,0.08,0.95), m=(uMode==2)?0.05:uMet; vec3 F0=mix(vec3(0.04),alb,m);
    vec3 ls[2]; ls[0]=L1; ls[1]=L2;
    vec3 lc[2]; if(uSty==2){ lc[0]=vec3(2.6,2.35,1.95); lc[1]=vec3(0.65,0.95,1.45); } else { lc[0]=vec3(2.4,2.35,2.25); lc[1]=vec3(0.75,1.05,1.45); }
    for(int i=0;i<2;i++){
      vec3 L=ls[i], H=normalize(V+L); float nl=max(dot(N,L),0.0), nv=max(dot(N,V),0.001), nh=max(dot(N,H),0.0), hv=max(dot(H,V),0.0);
      if(uSty==3) nl=floor(nl*5.0)/5.0;
      float a=r*r, a2=a*a, dn=(nh*nh*(a2-1.0)+1.0), D=a2/(3.14159*dn*dn+0.0001);
      vec3 F=F0+(1.0-F0)*pow(1.0-hv,5.0); float k=(r+1.0)*(r+1.0)/8.0;
      float G=(nv/(nv*(1.0-k)+k))*(nl/(nl*(1.0-k)+k));
      col += ((1.0-F)*(1.0-m)*alb/3.14159 + (D*F*G)/max(4.0*nv*nl,0.001))*lc[i]*nl;
    }
    vec3 R=reflect(-V,N), env=mix(vec3(0.09,0.11,0.16),vec3(0.45,0.58,0.78),clamp(R.y*0.5+0.5,0.0,1.0));
    col += alb*(1.0-m)*0.24 + mix(F0,vec3(1.0),pow(1.0-max(dot(N,V),0.0),4.0))*env*(1.0-r*0.72)*(0.45+0.55*m);
    if(uMode!=2) col += uEm*1.45;
  }
  if(uMode==1) col *= 0.45;
  col = (col*(2.51*col+0.03))/(col*(2.43*col+0.59)+0.14);
  fc = vec4(pow(clamp(col,0.0,1.0), vec3(1.0/2.2)), 1.0);
}\`;
const cs=(t,s)=>{ const x=gl.createShader(t); gl.shaderSource(x,s); gl.compileShader(x); return x; };
const pg=gl.createProgram(); gl.attachShader(pg,cs(gl.VERTEX_SHADER,VS)); gl.attachShader(pg,cs(gl.FRAGMENT_SHADER,FS)); gl.linkProgram(pg);
const L={}; ['uProj','uView','uModel','uCam','uBase','uAcc','uEm','uMet','uRgh','uMode','uPat','uSty','uOut','uWire'].forEach(k=>L[k]=gl.getUniformLocation(pg,k));
const mId=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const mMul=(a,b)=>{ const o=new Float32Array(16); for(let c=0;c<4;c++)for(let r=0;r<4;r++) o[c*4+r]=a[r]*b[c*4]+a[4+r]*b[c*4+1]+a[8+r]*b[c*4+2]+a[12+r]*b[c*4+3]; return o; };
const mT=(x,y,z)=>{ const m=mId(); m[12]=x;m[13]=y;m[14]=z; return m; };
const mRX=a=>{ const m=mId(),c=Math.cos(a),s=Math.sin(a); m[5]=c;m[6]=s;m[9]=-s;m[10]=c; return m; };
const mRY=a=>{ const m=mId(),c=Math.cos(a),s=Math.sin(a); m[0]=c;m[2]=-s;m[8]=s;m[10]=c; return m; };
const mRZ=a=>{ const m=mId(),c=Math.cos(a),s=Math.sin(a); m[0]=c;m[1]=s;m[4]=-s;m[5]=c; return m; };
const mP=(f,a,n,fa)=>{ const k=1/Math.tan(f/2),nf=1/(n-fa); return new Float32Array([k/a,0,0,0,0,k,0,0,0,0,(fa+n)*nf,-1,0,0,2*fa*n*nf,0]); };
const mLA=(e,t,u)=>{ let zx=e[0]-t[0],zy=e[1]-t[1],zz=e[2]-t[2],zl=Math.hypot(zx,zy,zz)||1; zx/=zl;zy/=zl;zz/=zl; let xx=u[1]*zz-u[2]*zy,xy=u[2]*zx-u[0]*zz,xz=u[0]*zy-u[1]*zx,xl=Math.hypot(xx,xy,xz)||1; xx/=xl;xy/=xl;xz/=xl; let yx=zy*xz-zz*xy,yy=zz*xx-zx*xz,yz=zx*xy-zy*xx; return new Float32Array([xx,yx,zx,0,xy,yy,zy,0,xz,yz,zz,0,-(xx*e[0]+xy*e[1]+xz*e[2]),-(yx*e[0]+yy*e[1]+yz*e[2]),-(zx*e[0]+zy*e[1]+zz*e[2]),1]); };

let allData=null, cur=null, gpuParts=[], gGrid=null, gSock=null, gCol=null;
let mode=0, lod=0, showS=true, showC=true, spin=true, clip=null, styleOv='';
let yaw=0.58, pitch=0.28, dist=2.8, ctr=[0,0.5,0], drag=false, lx=0, ly=0;

const mkLine=v=>{ const vao=gl.createVertexArray(); gl.bindVertexArray(vao); const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(v),gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0); gl.bindVertexArray(null); return {vao,n:v.length/3}; };
const patId=p=>p==='brushed_metal'?1:p==='carbon_weave'?2:p==='panel_plates'?3:p==='stone_brick'?4:p==='wood_grain'?5:0;
const styId=s=>s==='cel_anime'?1:s==='lowpoly_fantasy'?2:s==='ps1_retro'?3:0;

function loadScene(id){
  cur = allData.scenes[id];
  document.getElementById('codeView').textContent = cur.code;
  document.getElementById('meta').textContent = 'LOD: ' + cur.stats.lodTriangles.join(' → ') + ' 面';
  gpuParts = cur.parts.map(p=>({
    ...p, pat:patId(p.matProps.pattern),
    glods: p.lods.map(l=>{
      const vao=gl.createVertexArray(); gl.bindVertexArray(vao);
      const vb=(a,i,s)=>{ const b=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,b); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(a),gl.STATIC_DRAW); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i,s,gl.FLOAT,false,0,0); };
      vb(l.positions,0,3); vb(l.normals,1,3); vb(l.uvs,2,2); vb(l.colors,3,3);
      const u32=l.positions.length/3>65535, eb=gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,eb); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, u32?new Uint32Array(l.indices):new Uint16Array(l.indices), gl.STATIC_DRAW); gl.bindVertexArray(null);
      const wi=[]; for(let i=0;i<l.indices.length;i+=3) wi.push(l.indices[i],l.indices[i+1],l.indices[i+1],l.indices[i+2],l.indices[i+2],l.indices[i]);
      const wv=gl.createVertexArray(); gl.bindVertexArray(wv); vb(l.positions,0,3); const we=gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,we); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, u32?new Uint32Array(wi):new Uint16Array(wi), gl.STATIC_DRAW); gl.bindVertexArray(null);
      return { vao, n:l.indices.length, tp:u32?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT, wv, wn:wi.length };
    })
  }));
  const c=cur.collider; ctr=[...c.center]; const md=Math.max(0.5,c.size[0],c.size[1],c.size[2]); dist=md*2.05;
  const gv=[]; const gy=Math.min(0,c.min[1]); for(let i=-10;i<=10;i++){ gv.push(i*0.5,gy,-5,i*0.5,gy,5,-5,gy,i*0.5,5,gy,i*0.5); } gGrid=mkLine(gv);
  const cv=[]; for(const bx of cur.colliders){ const [x0,y0,z0]=bx.min,[x1,y1,z1]=bx.max; cv.push(x0,y0,z0,x1,y0,z0,x1,y0,z0,x1,y0,z1,x1,y0,z1,x0,y0,z1,x0,y0,z1,x0,y0,z0,x0,y1,z0,x1,y1,z0,x1,y1,z0,x1,y1,z1,x1,y1,z1,x0,y1,z1,x0,y1,z1,x0,y1,z0,x0,y0,z0,x0,y1,z0,x1,y0,z0,x1,y1,z0,x1,y0,z1,x1,y1,z1,x0,y0,z1,x0,y1,z1); } gCol=mkLine(cv);
  const sv=[], ss=Math.max(0.06,md*0.045); for(const s of cur.sockets){ const [x,y,z]=s.worldPos||s.pos; sv.push(x-ss,y,z,x+ss,y,z,x,y-ss,z,x,y+ss,z,x,y,z-ss,x,y,z+ss); } gSock=mkLine(sv);

  const cls=cur.stats.animationClips||[], ab=document.getElementById('animBar'), cb=document.getElementById('clips');
  if(cls.length){ clip=cls[0]; ab.style.display='flex'; cb.innerHTML=cls.map(x=>\`<button class="cbtn \${x===clip?'active':''}" data-c="\${x}">\${x}</button>\`).join(''); cb.querySelectorAll('.cbtn').forEach(b=>b.onclick=()=>{ clip=b.dataset.c; cb.querySelectorAll('.cbtn').forEach(x=>x.classList.remove('active')); b.classList.add('active'); }); }
  else { ab.style.display='none'; clip=null; }
  updateUI();
}

function updateUI(){
  if(!cur) return;
  const st=cur.stats, dc=st.drawCallsBeforeBatch>st.drawCallsAfterBatch?\`<span class="a">\${st.drawCallsBeforeBatch}→\${st.drawCallsAfterBatch}(-\${st.drawCallSavedPct}%)</span>\`:st.drawCallsAfterBatch;
  document.getElementById('hud').innerHTML=\`资产：<b>\${cur.name}</b> | 评级：<span class="g">\${cur.lint.grade}(\${cur.lint.score})</span><br/>LOD\${lod}：<b>\${st.lodTriangles[lod]}</b> 面 | DrawCall：\${dc}<br/>构建：<b>\${st.compileMs} ms</b> | 本地运存：<span class="g">\${st.rssMB} MB</span>\`;
  document.getElementById('lint').innerHTML=\`<b>🩺 独游体检（\${cur.lint.platform}）</b>\`+cur.lint.checks.map(c=>\`<div style="margin-top:3px;color:#cbd5e1">\${c.level==='pass'?'✔':'●'} <b>\${c.title}</b>：\${c.detail}</div>\`).join('');
}

function animMat(name, base, tSec){
  let tx=base[0],ty=base[1],tz=base[2],rx=0,ry=0,rz=0;
  if(clip && cur.animations){
    for(const a of cur.animations){
      if(a.name!==clip || a.target!==name) continue;
      const t=(tSec%a.period)/a.period, off=a.offset||0, sp=Math.abs(a.amp)>=359;
      if(a.prop==='pos_x') tx+=off+Math.sin(t*6.283+a.phase)*a.amp;
      else if(a.prop==='pos_y') ty+=off+Math.sin(t*6.283+a.phase)*a.amp;
      else if(a.prop==='pos_z') tz+=off+Math.sin(t*6.283+a.phase)*a.amp;
      else { const d=sp?(off+t*a.amp):(off+Math.sin(t*6.283+a.phase)*a.amp), r=d*Math.PI/180; if(a.prop==='rot_x') rx+=r; else if(a.prop==='rot_z') rz+=r; else ry+=r; }
    }
  }
  let m=mT(tx,ty,tz); if(rz) m=mMul(m,mRZ(rz)); if(ry) m=mMul(m,mRY(ry)); if(rx) m=mMul(m,mRX(rx)); return m;
}

function tick(ms){
  const dpr=Math.min(devicePixelRatio||1,2), w=Math.floor(canvas.clientWidth*dpr), h=Math.floor(canvas.clientHeight*dpr);
  if(canvas.width!==w||canvas.height!==h){ canvas.width=w; canvas.height=h; }
  gl.viewport(0,0,w,h); gl.clearColor(0.055,0.075,0.115,1); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
  if(spin&&!drag) yaw+=0.005;
  const eye=[ctr[0]+Math.sin(yaw)*Math.cos(pitch)*dist, ctr[1]+Math.sin(pitch)*dist, ctr[2]+Math.cos(yaw)*Math.cos(pitch)*dist];
  gl.useProgram(pg); gl.uniformMatrix4fv(L.uProj,false,mP(42*Math.PI/180,w/Math.max(1,h),0.02,200)); gl.uniformMatrix4fv(L.uView,false,mLA(eye,ctr,[0,1,0])); gl.uniform3fv(L.uCam,eye);
  if(gGrid){ gl.uniformMatrix4fv(L.uModel,false,mId()); gl.uniform1i(L.uWire,4); gl.bindVertexArray(gGrid.vao); gl.drawArrays(gl.LINES,0,gGrid.n); }
  if(cur){
    const ts=ms*0.001, sid=styId(styleOv||cur.style), bm=new Map(), bdef=new Map(cur.bones.map(b=>[b.name,b]));
    const getB=n=>{ if(!n||!bdef.has(n)) return mId(); if(bm.has(n)) return bm.get(n); const b=bdef.get(n), lc=animMat(b.name,b.pos||[0,0,0],ts), wd=b.parent?mMul(getB(b.parent),lc):lc; bm.set(n,wd); return wd; };
    for(const p of gpuParts){
      const l=p.glods[Math.min(lod,p.glods.length-1)]; if(!l) continue;
      if(p.isOutline && mode!==0) continue; gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
      const md=p.parent?mMul(getB(p.parent),animMat(p.name,p.pivot||[0,0,0],ts)):animMat(p.name,p.pivot||[0,0,0],ts);
      gl.uniformMatrix4fv(L.uModel,false,md); gl.uniform3fv(L.uBase,p.matProps.baseColor); gl.uniform3fv(L.uAcc,p.matProps.accentColor); gl.uniform3fv(L.uEm,p.matProps.emissive);
      gl.uniform1f(L.uMet,p.matProps.metallic); gl.uniform1f(L.uRgh,p.matProps.roughness); gl.uniform1i(L.uPat,p.pat); gl.uniform1i(L.uSty,sid); gl.uniform1i(L.uOut,p.isOutline?1:0); gl.uniform1i(L.uMode,mode); gl.uniform1i(L.uWire,0);
      gl.bindVertexArray(l.vao); gl.drawElements(gl.TRIANGLES,l.n,l.tp,0);
      if(mode===1&&!p.isOutline){ gl.uniform1i(L.uWire,1); gl.bindVertexArray(l.wv); gl.drawElements(gl.LINES,l.wn,l.tp,0); }
    }
    gl.disable(gl.CULL_FACE);
    if(showC&&gCol){ gl.uniformMatrix4fv(L.uModel,false,mId()); gl.uniform1i(L.uWire,3); gl.bindVertexArray(gCol.vao); gl.drawArrays(gl.LINES,0,gCol.n); }
    if(showS&&gSock&&gSock.n){ gl.disable(gl.DEPTH_TEST); gl.uniformMatrix4fv(L.uModel,false,mId()); gl.uniform1i(L.uWire,2); gl.bindVertexArray(gSock.vao); gl.drawArrays(gl.LINES,0,gSock.n); gl.enable(gl.DEPTH_TEST); }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

canvas.onmousedown=e=>{ drag=true; lx=e.clientX; ly=e.clientY; };
onmouseup=()=>drag=false;
onmousemove=e=>{ if(!drag)return; yaw-=(e.clientX-lx)*0.008; pitch=Math.max(-1.45,Math.min(1.45,pitch+(e.clientY-ly)*0.008)); lx=e.clientX; ly=e.clientY; };
canvas.addEventListener('wheel',e=>{ e.preventDefault(); dist=Math.max(0.4,Math.min(20,dist*(e.deltaY>0?1.1:0.9))); },{passive:false});
document.querySelectorAll('.mbtn').forEach(b=>b.onclick=()=>{ document.querySelectorAll('.mbtn').forEach(x=>x.classList.remove('active')); b.classList.add('active'); mode=+b.dataset.mode; });
document.querySelectorAll('.lbtn').forEach(b=>b.onclick=()=>{ document.querySelectorAll('.lbtn').forEach(x=>x.classList.remove('active')); b.classList.add('active'); lod=+b.dataset.lod; updateUI(); });
document.getElementById('btnSock').onclick=function(){ showS=!showS; this.classList.toggle('active'); };
document.getElementById('btnCol').onclick=function(){ showC=!showC; this.classList.toggle('active'); };
document.getElementById('btnSpin').onclick=function(){ spin=!spin; this.classList.toggle('active'); };
document.getElementById('styleSelect').onchange=e=>styleOv=e.target.value;

fetch('./scenes.json').then(r=>r.json()).then(d=>{
  allData=d;
  const sel=document.getElementById('presetSelect');
  sel.innerHTML=d.order.map(o=>\`<option value="\${o.id}">\${o.label}</option>\`).join('');
  sel.onchange=e=>loadScene(e.target.value);
  loadScene(d.order[0].id);
});
</script>
</body>
</html>`;
fs.writeFileSync(path.join(DOCS_DIR, 'index.html'), html);
console.log('Static GitHub Pages built:', DOCS_DIR);
