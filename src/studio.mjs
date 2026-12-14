// MeshForge Studio v2（独游制作人专享版）：
// 零外网依赖 WebGL2 PBR + 二次元赛璐珞描边 + 多动画片段切播 + 复合碰撞体 + DrawCall 合批对比 + 性能红绿灯 + Godot/Unity 导出
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { compileGamePipe } from './dsl.mjs';
import { exportGLB } from './glb.mjs';
import { MATERIAL_PRESETS } from './pbr.mjs';
import { ART_STYLES, generateGodotTscn, generateUnityPrefabScript } from './indie.mjs';
import { buildRestTransforms } from './scene.mjs';

// 挂点是相对父节点的局部坐标，预览时换算为静止姿态世界坐标
export function socketsWithWorldPos(asset) {
  const xf = buildRestTransforms(asset);
  return asset.sockets.map(s => ({ ...s, worldPos: xf.apply(s.parent, s.pos) }));
}

function buildViewportPayload(asset) {
  const parts = asset.parts.map((part) => {
    const preset = MATERIAL_PRESETS[part.mesh.material] || MATERIAL_PRESETS.gunmetal;
    return {
      name: part.name,
      parent: part.parent,
      pivot: part.pivot,
      material: part.mesh.material,
      isOutline: Boolean(part.isOutline),
      matProps: {
        baseColor: preset.baseColor,
        accentColor: preset.accentColor,
        metallic: preset.metallic,
        roughness: preset.roughness,
        emissive: preset.emissive,
        pattern: preset.pattern,
      },
      lods: part.lodMeshes.map(m => ({
        positions: m.positions.flat(),
        normals: m.normals.flat(),
        uvs: m.uvs.flat(),
        colors: (m.colors && m.colors.length === m.positions.length ? m.colors : m.positions.map(() => [1, 1, 1])).flat(),
        indices: m.indices,
        tris: m.triangleCount,
      })),
    };
  });

  const rssMB = Number((process.memoryUsage().rss / 1024 / 1024).toFixed(1));
  return {
    name: asset.name,
    style: asset.style,
    stats: { ...asset.stats, rssMB },
    lint: asset.lint,
    collider: asset.collider,
    colliders: asset.colliders && asset.colliders.length > 0 ? asset.colliders : [asset.collider],
    sockets: socketsWithWorldPos(asset),
    bones: asset.bones,
    animations: asset.animations,
    parts,
  };
}

function getStudioHTML(examplesList) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>MeshForge Studio v2 — 独游 AI 建模引擎</title>
<style>
  :root {
    --bg: #0b0f17; --panel: #111827; --panel2: #162033; --border: #25344d;
    --accent: #38bdf8; --green: #34d399; --amber: #fbbf24; --red: #f87171;
    --text: #e2e8f0; --muted: #94a3b8;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    background: var(--bg); color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", monospace;
    height: 100vh; display: flex; flex-direction: column; overflow: hidden;
  }
  header {
    background: var(--panel); border-bottom: 1px solid var(--border);
    display: flex; align-items: center; justify-content: space-between; padding: 6px 12px; gap: 8px; flex-wrap: wrap;
  }
  .brand { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 13.5px; }
  .badge {
    font-size: 10.5px; padding: 2px 7px; border-radius: 999px;
    background: rgba(56, 189, 248, 0.15); color: var(--accent); border: 1px solid rgba(56, 189, 248, 0.35);
  }
  .badge-green { background: rgba(52, 211, 153, 0.14); color: var(--green); border-color: rgba(52, 211, 153, 0.35); }
  .toolbar { display: flex; gap: 5px; align-items: center; flex-wrap: wrap; }
  select, button {
    background: var(--panel2); color: var(--text); border: 1px solid var(--border);
    padding: 4px 8px; border-radius: 6px; font-size: 11.5px; cursor: pointer; transition: all 0.14s;
  }
  button:hover, select:hover { border-color: var(--accent); }
  button.active { background: rgba(56, 189, 248, 0.22); border-color: var(--accent); color: #fff; }
  button.primary { background: #0284c7; border-color: #38bdf8; color: #fff; font-weight: 600; }
  button.primary:hover { background: #0369a1; }
  button.engine-btn { background: rgba(52, 211, 153, 0.14); border-color: rgba(52, 211, 153, 0.45); color: #a7f3d0; }
  button.engine-btn:hover { background: rgba(52, 211, 153, 0.26); }

  main { flex: 1; display: grid; grid-template-columns: minmax(0, 1fr) minmax(260px, 36%); min-height: 0; }
  @media (max-width: 920px) {
    main { grid-template-columns: 1fr; grid-template-rows: minmax(360px, 64%) minmax(180px, 36%); }
    .editor-pane { border-left: none; border-top: 1px solid var(--border); }
    .lint-card { max-width: 210px; font-size: 10.5px; padding: 7px 9px; }
    .hud { min-width: 190px; font-size: 11px; padding: 7px 10px; }
  }
  .viewport-wrap { position: relative; background: radial-gradient(circle at 50% 42%, #182338 0%, #090d14 100%); overflow: hidden; }
  canvas { width: 100%; height: 100%; display: block; cursor: grab; }
  canvas:active { cursor: grabbing; }

  .hud {
    position: absolute; top: 12px; left: 12px; pointer-events: none;
    background: rgba(11, 15, 23, 0.80); backdrop-filter: blur(8px);
    border: 1px solid var(--border); border-radius: 10px; padding: 10px 14px; font-size: 12px; line-height: 1.72;
    min-width: 265px;
  }
  .hud b { color: var(--accent); }
  .hud .mem { color: var(--green); font-weight: 700; }
  .hud .dc-save { color: var(--amber); font-weight: 700; }

  .lint-card {
    position: absolute; top: 12px; right: 12px; max-width: 290px;
    background: rgba(11, 15, 23, 0.84); backdrop-filter: blur(8px);
    border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 11.5px; line-height: 1.55;
  }
  .lint-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; font-weight: 700; }
  .grade { padding: 1px 8px; border-radius: 6px; font-size: 12px; font-weight: 800; }
  .grade-S, .grade-A { background: rgba(52,211,153,0.2); color: var(--green); border: 1px solid rgba(52,211,153,0.45); }
  .grade-B { background: rgba(251,191,36,0.2); color: var(--amber); border: 1px solid rgba(251,191,36,0.45); }
  .grade-C { background: rgba(248,113,113,0.2); color: var(--red); border: 1px solid rgba(248,113,113,0.45); }
  .lint-item { display: flex; gap: 6px; margin-top: 3px; color: #cbd5e1; }
  .dot-pass { color: var(--green); }
  .dot-warn { color: var(--amber); }
  .dot-info { color: var(--accent); }

  .anim-bar {
    position: absolute; bottom: 62px; left: 12px; display: none; gap: 6px; align-items: center;
    background: rgba(11, 15, 23, 0.82); padding: 6px 10px; border-radius: 9px; border: 1px solid var(--border); font-size: 11.5px;
  }
  .view-controls {
    position: absolute; bottom: 12px; left: 12px; display: flex; gap: 5px; flex-wrap: wrap;
    background: rgba(11, 15, 23, 0.82); padding: 7px; border-radius: 10px; border: 1px solid var(--border);
  }
  .hint {
    position: absolute; bottom: 14px; right: 14px; font-size: 11px; color: var(--muted);
    background: rgba(11, 15, 23, 0.72); padding: 5px 10px; border-radius: 6px; pointer-events: none;
  }
  .editor-pane { background: var(--panel); border-left: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0; }
  .pane-head {
    padding: 9px 14px; border-bottom: 1px solid var(--border);
    display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: var(--muted);
  }
  textarea {
    flex: 1; background: #0c111b; color: #dbeafe; border: none; outline: none; resize: none;
    padding: 13px; font-family: "Cascadia Code", "JetBrains Mono", Consolas, monospace;
    font-size: 12.5px; line-height: 1.52; tab-size: 2;
  }
  .status-bar {
    padding: 8px 14px; border-top: 1px solid var(--border); font-size: 12px;
    background: var(--panel2); min-height: 36px; display: flex; align-items: center; justify-content: space-between;
  }
  .err { color: var(--red); white-space: pre-wrap; }
  .ok { color: var(--green); }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span>⚡ MeshForge v3</span>
    <span class="badge">精细化 AI 游戏建模引擎</span>
    <span class="badge badge-green">细分曲面 · 3D扫掠 · 曲率AO · CSG · 引擎直通</span>
  </div>
  <div class="toolbar">
    <select id="presetSelect">
      ${examplesList.map(e => `<option value="${e.id}">${e.label}</option>`).join('')}
    </select>
    <select id="styleSelect" title="一键统一样式画风">
      <option value="">跟随脚本画风</option>
      ${Object.values(ART_STYLES).map(s => `<option value="${s.id}">画风：${s.label}</option>`).join('')}
    </select>
    <button id="btnBatch" title="静态按材质自动合批，压降 DrawCall">⚡ 自动合批</button>
    <button id="btnBuild" class="primary">▶ 编译 (Ctrl+Enter)</button>
    <button id="btnDownload">⬇ .GLB</button>
    <button id="btnGodot" class="engine-btn">⬇ Godot .tscn</button>
    <button id="btnUnity" class="engine-btn">⬇ Unity .cs</button>
  </div>
</header>

<main>
  <div class="viewport-wrap">
    <canvas id="glCanvas"></canvas>
    <div class="hud" id="hud">加载中...</div>
    <div class="lint-card" id="lintCard">体检中...</div>

    <div class="anim-bar" id="animBar">
      <span style="color:#94a3b8">🎬 动画片段：</span>
      <div id="clipButtons" style="display:flex;gap:5px;"></div>
    </div>

    <div class="view-controls">
      <button data-mode="0" class="mode-btn active">实机渲染</button>
      <button data-mode="1" class="mode-btn">拓扑线框</button>
      <button data-mode="2" class="mode-btn">UV 棋盘格</button>
      <button data-mode="3" class="mode-btn">法线检查</button>
      <span style="width:1px;background:#25344d;margin:0 3px;"></span>
      <button data-lod="0" class="lod-btn active">LOD0</button>
      <button data-lod="1" class="lod-btn">LOD1</button>
      <button data-lod="2" class="lod-btn">LOD2</button>
      <span style="width:1px;background:#25344d;margin:0 3px;"></span>
      <button id="btnSockets" class="active">挂点</button>
      <button id="btnCollider" class="active">复合碰撞体</button>
      <button id="btnSpin">自动展示</button>
    </div>
    <div class="hint">左键拖拽旋转 · 滚轮缩放 · 右键重置视角</div>
  </div>

  <div class="editor-pane">
    <div class="pane-head">
      <span>GamePipe v2 脚本（支持 cut() 布尔 / noise() / 复合碰撞 / 多片段动画）</span>
      <span id="partSummary"></span>
    </div>
    <textarea id="codeEditor" spellcheck="false"></textarea>
    <div class="status-bar" id="statusBar"><span class="ok">就绪</span></div>
  </div>
</main>

<script>
window.addEventListener('error', (e) => {
  const bar = document.getElementById('statusBar');
  if (bar) bar.innerHTML = '<span class="err">✖ 前端脚本异常: ' + (e.message || e.error) + '</span>';
});
const canvas = document.getElementById('glCanvas');
const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
if (!gl) {
  document.getElementById('hud').innerHTML = '<span style="color:#f87171">当前浏览器未启用 WebGL2</span>';
  throw new Error('WebGL2 unavailable');
}

const VS = \`#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 aColor;
uniform mat4 uProj, uView, uModel;
out vec3 vWorldPos;
out vec3 vWorldNorm;
out vec2 vUv;
out vec3 vColor;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vWorldNorm = normalize(mat3(uModel) * aNorm);
  vUv = aUv;
  vColor = aColor;
  gl_Position = uProj * uView * wp;
}\`;

const FS = \`#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vWorldNorm;
in vec2 vUv;
in vec3 vColor;
uniform vec3 uCamPos;
uniform vec3 uBaseColor;
uniform vec3 uAccentColor;
uniform vec3 uEmissive;
uniform float uMetallic;
uniform float uRoughness;
uniform int uMode;      // 0=Shaded, 1=Wire, 2=UV, 3=Normal
uniform int uPattern;   // 0=gen, 1=brushed, 2=carbon, 3=panel, 4=brick, 5=wood
uniform int uStyleId;   // 0=pbr, 1=cel_anime, 2=lowpoly_fantasy, 3=ps1_retro
uniform int uIsOutline;
uniform int uWireColor;
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  if (uWireColor == 1) { fragColor = vec4(0.22, 0.82, 1.0, 0.92); return; }
  if (uWireColor == 2) { fragColor = vec4(0.20, 0.95, 0.55, 1.0); return; }
  if (uWireColor == 3) { fragColor = vec4(0.98, 0.72, 0.18, 0.95); return; }
  if (uWireColor == 4) { fragColor = vec4(0.20, 0.28, 0.40, 0.55); return; }

  // 二次元反面描边纯黑输出
  if (uIsOutline == 1) {
    fragColor = vec4(0.04, 0.05, 0.08, 1.0);
    return;
  }

  vec3 N = normalize(vWorldNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uCamPos - vWorldPos);

  if (uMode == 3) { fragColor = vec4(N * 0.5 + 0.5, 1.0); return; }

  // 程序化微纹理细节
  float pat = 0.5;
  vec2 uv = (uStyleId == 3) ? floor(vUv * 24.0) / 24.0 : vUv;
  if (uPattern == 1) {
    pat = 0.45 + 0.45 * sin(uv.y * 120.0 + hash21(floor(uv * 36.0)) * 3.0);
  } else if (uPattern == 2) {
    pat = mod(floor(uv.x * 26.0) + floor(uv.y * 26.0), 2.0) > 0.5 ? 0.82 : 0.28;
  } else if (uPattern == 3) {
    vec2 f = fract(uv * 4.0);
    float seam = step(0.035, f.x) * step(0.035, f.y) * step(f.x, 0.965) * step(f.y, 0.965);
    pat = mix(0.15, 0.78, seam);
  } else if (uPattern == 4) { // stone brick
    float ry = floor(uv.y * 6.0);
    float off = mod(ry, 2.0) * 0.5;
    vec2 f = fract(vec2(uv.x * 3.0 + off, uv.y * 6.0));
    float mortar = step(0.06, f.x) * step(f.x, 0.94) * step(0.09, f.y) * step(f.y, 0.91);
    float tint = hash21(vec2(floor(uv.x * 3.0 + off), ry));
    pat = mix(0.10, 0.35 + 0.65 * tint, mortar);
  } else if (uPattern == 5) { // oak wood
    float plank = step(0.04, fract(uv.x * 4.0));
    float ring = 0.5 + 0.5 * sin(uv.x * 32.0 + sin(uv.y * 8.0) * 2.5);
    pat = plank * (0.3 + 0.7 * ring);
  } else {
    pat = 0.45 + 0.35 * sin(uv.x * 16.0 + uv.y * 16.0);
  }

  vec3 albedo = mix(uBaseColor, uAccentColor, clamp(pat, 0.0, 1.0));
  if (uMode == 2) {
    vec2 c = floor(vUv * 10.0);
    albedo = mix(vec3(0.16, 0.20, 0.28), vec3(0.92, 0.95, 1.0), mod(c.x + c.y, 2.0));
    if (fract(vUv.x) < 0.04 || fract(vUv.y) < 0.04) albedo = vec3(0.95, 0.35, 0.28);
  } else {
    // 叠加 v3 自动烘焙的几何曲率边缘磨损与缝隙 AO（凸棱泛金属亮白，凹缝压暗）
    albedo = clamp(albedo * vColor, 0.0, 1.0);
  }

  // 高度微渐变 AO（低模风格化质感灵魂）
  float heightAO = clamp(0.76 + vWorldPos.y * 0.14, 0.72, 1.12);
  if (uStyleId == 1 || uStyleId == 2) albedo *= heightAO;

  vec3 L1 = normalize(vec3(0.65, 0.85, 0.55));
  vec3 L2 = normalize(vec3(-0.75, 0.35, -0.55));
  float NdotL1 = max(dot(N, L1), 0.0);
  vec3 color = vec3(0.0);

  if (uStyleId == 1 && uMode != 2) {
    // 二次元赛璐珞 3 阶硬切光影 + 卡通高光 + 边缘蓝白轮廓光
    float band = (NdotL1 > 0.55) ? 1.08 : (NdotL1 > 0.18 ? 0.76 : 0.44);
    vec3 H = normalize(V + L1);
    float spec = step(0.92 - (1.0 - uRoughness) * 0.12, max(dot(N, H), 0.0)) * (0.25 + 0.55 * uMetallic);
    float rim = step(0.62, 1.0 - max(dot(N, V), 0.0)) * 0.28;
    color = albedo * band + vec3(spec) + vec3(0.55, 0.78, 1.0) * rim + uEmissive * 1.45;
  } else {
    // 标准 PBR / 奇幻暖光 / PS1 复古
    float rough = clamp(uRoughness, 0.08, 0.95);
    float metal = (uMode == 2) ? 0.05 : uMetallic;
    vec3 F0 = mix(vec3(0.04), albedo, metal);
    vec3 lights[2];
    lights[0] = L1;
    lights[1] = L2;
    vec3 lCols[2];
    if (uStyleId == 2) {
      lCols[0] = vec3(2.6, 2.35, 1.95);
      lCols[1] = vec3(0.65, 0.95, 1.45);
    } else {
      lCols[0] = vec3(2.4, 2.35, 2.25);
      lCols[1] = vec3(0.75, 1.05, 1.45);
    }

    for (int i = 0; i < 2; i++) {
      vec3 L = lights[i];
      vec3 H = normalize(V + L);
      float NdotL = max(dot(N, L), 0.0);
      if (uStyleId == 3) NdotL = floor(NdotL * 5.0) / 5.0;
      float NdotV = max(dot(N, V), 0.001);
      float NdotH = max(dot(N, H), 0.0);
      float HdotV = max(dot(H, V), 0.0);
      float a = rough * rough, a2 = a * a;
      float denom = (NdotH * NdotH * (a2 - 1.0) + 1.0);
      float D = a2 / (3.14159 * denom * denom + 0.0001);
      vec3 F = F0 + (1.0 - F0) * pow(1.0 - HdotV, 5.0);
      float k = (rough + 1.0) * (rough + 1.0) / 8.0;
      float G = (NdotV / (NdotV * (1.0 - k) + k)) * (NdotL / (NdotL * (1.0 - k) + k));
      vec3 spec = (D * F * G) / max(4.0 * NdotV * NdotL, 0.001);
      color += ((1.0 - F) * (1.0 - metal) * albedo / 3.14159 + spec) * lCols[i] * NdotL;
    }
    vec3 R = reflect(-V, N);
    vec3 env = mix(vec3(0.09, 0.11, 0.16), vec3(0.45, 0.58, 0.78), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
    color += albedo * (1.0 - metal) * 0.24 + mix(F0, vec3(1.0), fresnel) * env * (1.0 - rough * 0.72) * (0.45 + 0.55 * metal);
    if (uMode != 2) color += uEmissive * 1.45;
  }

  if (uMode == 1) color *= 0.45;
  color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14);
  color = pow(clamp(color, 0.0, 1.0), vec3(1.0 / 2.2));
  fragColor = vec4(color, 1.0);
}\`;

function compileShader(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}
const prog = gl.createProgram();
gl.attachShader(prog, compileShader(gl.VERTEX_SHADER, VS));
gl.attachShader(prog, compileShader(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(prog);

const loc = {};
['uProj','uView','uModel','uCamPos','uBaseColor','uAccentColor','uEmissive','uMetallic','uRoughness','uMode','uPattern','uStyleId','uIsOutline','uWireColor'].forEach(k => loc[k] = gl.getUniformLocation(prog, k));

function mat4Identity() { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); }
function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++)
    o[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  return o;
}
function mat4Translate(x,y,z){ const m=mat4Identity(); m[12]=x;m[13]=y;m[14]=z; return m; }
function mat4RotX(a){ const m=mat4Identity(),c=Math.cos(a),s=Math.sin(a); m[5]=c;m[6]=s;m[9]=-s;m[10]=c; return m; }
function mat4RotY(a){ const m=mat4Identity(),c=Math.cos(a),s=Math.sin(a); m[0]=c;m[2]=-s;m[8]=s;m[10]=c; return m; }
function mat4RotZ(a){ const m=mat4Identity(),c=Math.cos(a),s=Math.sin(a); m[0]=c;m[1]=s;m[4]=-s;m[5]=c; return m; }
function mat4Perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
  return new Float32Array([f/aspect,0,0,0, 0,f,0,0, 0,0,(far+near)*nf,-1, 0,0,2*far*near*nf,0]);
}
function mat4LookAt(eye, target, up) {
  let zx=eye[0]-target[0], zy=eye[1]-target[1], zz=eye[2]-target[2];
  let zl = Math.hypot(zx,zy,zz)||1; zx/=zl; zy/=zl; zz/=zl;
  let xx=up[1]*zz-up[2]*zy, xy=up[2]*zx-up[0]*zz, xz=up[0]*zy-up[1]*zx;
  let xl = Math.hypot(xx,xy,xz)||1; xx/=xl; xy/=xl; xz/=xl;
  let yx=zy*xz-zz*xy, yy=zz*xx-zx*xz, yz=zx*xy-zy*xx;
  return new Float32Array([
    xx,yx,zx,0, xy,yy,zy,0, xz,yz,zz,0,
    -(xx*eye[0]+xy*eye[1]+xz*eye[2]), -(yx*eye[0]+yy*eye[1]+yz*eye[2]), -(zx*eye[0]+zy*eye[1]+zz*eye[2]), 1
  ]);
}

let sceneData = null, gpuParts = [], gpuGrid = null, gpuSocketLines = null, gpuColliderLines = null;
let renderMode = 0, lodIndex = 0, showSockets = true, showCollider = true, autoSpin = false;
let activeClip = null, batchOverride = null;
let camYaw = 0.52, camPitch = 0.28, camDist = 3.6, targetCenter = [0, 1, 0];
let dragging = false, lastX = 0, lastY = 0;

function createLineBuffer(verts) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);
  return { vao, count: verts.length / 3 };
}

function buildFloorGrid(y) {
  const v = [], N = 12, step = 0.5;
  for (let i = -N; i <= N; i++) {
    v.push(i*step, y, -N*step, i*step, y, N*step);
    v.push(-N*step, y, i*step, N*step, y, i*step);
  }
  return createLineBuffer(v);
}

function buildCompoundColliders(cols) {
  const v = [];
  for (const c of cols) {
    const [x0,y0,z0] = c.min, [x1,y1,z1] = c.max;
    v.push(
      x0,y0,z0, x1,y0,z0, x1,y0,z0, x1,y0,z1, x1,y0,z1, x0,y0,z1, x0,y0,z1, x0,y0,z0,
      x0,y1,z0, x1,y1,z0, x1,y1,z0, x1,y1,z1, x1,y1,z1, x0,y1,z1, x0,y1,z1, x0,y1,z0,
      x0,y0,z0, x0,y1,z0, x1,y0,z0, x1,y1,z0, x1,y0,z1, x1,y1,z1, x0,y0,z1, x0,y1,z1
    );
  }
  return createLineBuffer(v);
}

function buildSocketCrosses(sockets, size) {
  const v = [], s = Math.max(0.06, size * 0.045);
  for (const sk of sockets) {
    const [x,y,z] = sk.worldPos || sk.pos;
    v.push(x-s,y,z, x+s,y,z, x,y-s,z, x,y+s,z, x,y,z-s, x,y,z+s);
  }
  return createLineBuffer(v);
}

function patternToId(p) {
  return p === 'brushed_metal' ? 1 : p === 'carbon_weave' ? 2 : p === 'panel_plates' ? 3 : p === 'stone_brick' ? 4 : p === 'wood_grain' ? 5 : 0;
}
function styleToId(s) {
  return s === 'cel_anime' ? 1 : s === 'lowpoly_fantasy' ? 2 : s === 'ps1_retro' ? 3 : 0;
}

function uploadScene(data, resetCam = false) {
  sceneData = data;
  gpuParts = data.parts.map(p => ({
    ...p,
    patId: patternToId(p.matProps.pattern),
    gpuLods: p.lods.map(l => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const makeVBO = (arr, locIdx, size) => {
        const b = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(locIdx);
        gl.vertexAttribPointer(locIdx, size, gl.FLOAT, false, 0, 0);
      };
      makeVBO(l.positions, 0, 3); makeVBO(l.normals, 1, 3); makeVBO(l.uvs, 2, 2); makeVBO(l.colors, 3, 3);
      const use32 = l.positions.length / 3 > 65535;
      const ebo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, use32 ? new Uint32Array(l.indices) : new Uint16Array(l.indices), gl.STATIC_DRAW);
      gl.bindVertexArray(null);

      const wireIdx = [];
      for (let i = 0; i < l.indices.length; i += 3) wireIdx.push(l.indices[i], l.indices[i+1], l.indices[i+1], l.indices[i+2], l.indices[i+2], l.indices[i]);
      const wVao = gl.createVertexArray();
      gl.bindVertexArray(wVao);
      makeVBO(l.positions, 0, 3);
      const wEbo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, wEbo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, use32 ? new Uint32Array(wireIdx) : new Uint16Array(wireIdx), gl.STATIC_DRAW);
      gl.bindVertexArray(null);

      return { vao, count: l.indices.length, idxType: use32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, wVao, wCount: wireIdx.length };
    })
  }));

  const c = data.collider;
  targetCenter = [...c.center];
  const maxDim = Math.max(0.5, c.size[0], c.size[1], c.size[2]);
  if (resetCam) camDist = maxDim * 1.95;
  gpuGrid = buildFloorGrid(Math.min(0, c.min[1]));
  gpuColliderLines = buildCompoundColliders(data.colliders);
  gpuSocketLines = buildSocketCrosses(data.sockets, maxDim);

  // 渲染动画片段切播条
  const clips = data.stats.animationClips || [];
  const bar = document.getElementById('animBar');
  const box = document.getElementById('clipButtons');
  if (clips.length > 0) {
    if (!clips.includes(activeClip)) activeClip = clips[0];
    bar.style.display = 'flex';
    box.innerHTML = clips.map(cl => \`<button class="clip-btn \${cl === activeClip ? 'active' : ''}" data-clip="\${cl}">\${cl}</button>\`).join('')
      + \`<button class="clip-btn \${activeClip === '__stop__' ? 'active' : ''}" data-clip="__stop__">暂停</button>\`;
    box.querySelectorAll('.clip-btn').forEach(btn => btn.onclick = () => {
      activeClip = btn.dataset.clip;
      box.querySelectorAll('.clip-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  } else {
    bar.style.display = 'none';
    activeClip = null;
  }

  document.getElementById('btnBatch').classList.toggle('active', Boolean(data.stats.autoBatch));
  updateHUD();
}

function updateHUD() {
  if (!sceneData) return;
  const st = sceneData.stats;
  const tris = st.lodTriangles[lodIndex] ?? st.lodTriangles[0];
  const dcText = st.drawCallsBeforeBatch > st.drawCallsAfterBatch
    ? \`<span class="dc-save">\${st.drawCallsBeforeBatch} → \${st.drawCallsAfterBatch}（省 \${st.drawCallSavedPct}%）</span>\`
    : \`<b>\${st.drawCallsAfterBatch}</b>\`;
  document.getElementById('hud').innerHTML =
    \`资产：<b>\${sceneData.name}</b> &nbsp; 画风：<b>\${sceneData.style}</b><br/>\` +
    \`构建：<b>\${st.compileMs} ms</b> &nbsp;|&nbsp; 引擎内存：<span class="mem">\${st.rssMB} MB</span><br/>\` +
    \`LOD\${lodIndex}：<b>\${tris}</b> 三角面 &nbsp;|&nbsp; DrawCall：\${dcText}<br/>\` +
    \`材质：<b>\${st.materialCount}</b> · 挂点：<b>\${st.socketCount}</b> · 碰撞盒：<b>\${st.colliderCount}</b> · 骨骼：<b>\${st.boneCount}</b>\`;

  document.getElementById('partSummary').textContent = \`LOD0:\${st.lodTriangles[0]} → LOD1:\${st.lodTriangles[1]||'-'} → LOD2:\${st.lodTriangles[2]||'-'}\`;

  const lint = sceneData.lint;
  if (lint) {
    const icon = lv => lv === 'pass' ? '<span class="dot-pass">✔</span>' : lv === 'warn' ? '<span class="dot-warn">▲</span>' : '<span class="dot-info">●</span>';
    document.getElementById('lintCard').innerHTML =
      \`<div class="lint-head"><span>🩺 独游体检（\${lint.platform}）</span><span class="grade grade-\${lint.grade}">\${lint.grade} 级 · \${lint.score}</span></div>\` +
      lint.checks.map(ch => \`<div class="lint-item">\${icon(ch.level)}<span><b>\${ch.title}</b>：\${ch.detail}</span></div>\`).join('');
  }
}

function computeAnimMatrix(name, basePos, timeSec) {
  let tx = basePos[0], ty = basePos[1], tz = basePos[2], rx = 0, ry = 0, rz = 0;
  if (activeClip && activeClip !== '__stop__' && sceneData && sceneData.animations) {
    for (const a of sceneData.animations) {
      if (a.name !== activeClip || a.target !== name) continue;
      const t = (timeSec % a.period) / a.period;
      const isSpin = Math.abs(a.amp) >= 359;
      const off = a.offset || 0;
      if (a.prop === 'pos_x') tx += off + Math.sin(t * Math.PI * 2 + a.phase) * a.amp;
      else if (a.prop === 'pos_y') ty += off + Math.sin(t * Math.PI * 2 + a.phase) * a.amp;
      else if (a.prop === 'pos_z') tz += off + Math.sin(t * Math.PI * 2 + a.phase) * a.amp;
      else {
        const deg = isSpin ? (off + t * a.amp) : (off + Math.sin(t * Math.PI * 2 + a.phase) * a.amp);
        const rad = deg * Math.PI / 180;
        if (a.prop === 'rot_x') rx += rad;
        else if (a.prop === 'rot_z') rz += rad;
        else ry += rad;
      }
    }
  }
  let m = mat4Translate(tx, ty, tz);
  if (rz) m = mat4Mul(m, mat4RotZ(rz));
  if (ry) m = mat4Mul(m, mat4RotY(ry));
  if (rx) m = mat4Mul(m, mat4RotX(rx));
  return m;
}

function renderFrame(nowMs) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }

  gl.viewport(0, 0, w, h);
  gl.clearColor(0.055, 0.075, 0.115, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);

  if (autoSpin && !dragging) camYaw += 0.0045;
  const eye = [
    targetCenter[0] + Math.sin(camYaw) * Math.cos(camPitch) * camDist,
    targetCenter[1] + Math.sin(camPitch) * camDist,
    targetCenter[2] + Math.cos(camYaw) * Math.cos(camPitch) * camDist,
  ];
  const proj = mat4Perspective(42 * Math.PI / 180, w / Math.max(1, h), 0.02, 200);
  const view = mat4LookAt(eye, targetCenter, [0, 1, 0]);

  gl.useProgram(prog);
  gl.uniformMatrix4fv(loc.uProj, false, proj);
  gl.uniformMatrix4fv(loc.uView, false, view);
  gl.uniform3fv(loc.uCamPos, eye);

  if (gpuGrid) {
    gl.uniformMatrix4fv(loc.uModel, false, mat4Identity());
    gl.uniform1i(loc.uWireColor, 4);
    gl.bindVertexArray(gpuGrid.vao);
    gl.drawArrays(gl.LINES, 0, gpuGrid.count);
  }

  if (sceneData) {
    const timeSec = nowMs * 0.001;
    const styleId = styleToId(sceneData.style);
    const boneMats = new Map(), boneDefMap = new Map(sceneData.bones.map(b => [b.name, b]));
    const getBoneMat = (bName) => {
      if (!bName || !boneDefMap.has(bName)) return mat4Identity();
      if (boneMats.has(bName)) return boneMats.get(bName);
      const b = boneDefMap.get(bName);
      const local = computeAnimMatrix(b.name, b.pos || [0,0,0], timeSec);
      const world = b.parent ? mat4Mul(getBoneMat(b.parent), local) : local;
      boneMats.set(bName, world);
      return world;
    };

    for (const p of gpuParts) {
      const l = p.gpuLods[Math.min(lodIndex, p.gpuLods.length - 1)];
      if (!l || l.count === 0) continue;
      const local = computeAnimMatrix(p.name, p.pivot || [0,0,0], timeSec);
      const model = p.parent ? mat4Mul(getBoneMat(p.parent), local) : local;

      // 描边网格仅渲染正向（因为其绕序已翻转，正面剔除/背面剔除可精确形成外轮廓黑边！）
      // 与引擎（glTF doubleSided=false）一致：所有实体统一背面剔除，翻面问题在预览里立即可见
      if (p.isOutline && renderMode !== 0) continue;
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);

      gl.uniformMatrix4fv(loc.uModel, false, model);
      gl.uniform3fv(loc.uBaseColor, p.matProps.baseColor);
      gl.uniform3fv(loc.uAccentColor, p.matProps.accentColor);
      gl.uniform3fv(loc.uEmissive, p.matProps.emissive);
      gl.uniform1f(loc.uMetallic, p.matProps.metallic);
      gl.uniform1f(loc.uRoughness, p.matProps.roughness);
      gl.uniform1i(loc.uPattern, p.patId);
      gl.uniform1i(loc.uStyleId, styleId);
      gl.uniform1i(loc.uIsOutline, p.isOutline ? 1 : 0);
      gl.uniform1i(loc.uMode, renderMode);
      gl.uniform1i(loc.uWireColor, 0);

      gl.bindVertexArray(l.vao);
      gl.drawElements(gl.TRIANGLES, l.count, l.idxType, 0);

      if (renderMode === 1 && !p.isOutline) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1, 1);
        gl.uniform1i(loc.uWireColor, 1);
        gl.bindVertexArray(l.wVao);
        gl.drawElements(gl.LINES, l.wCount, l.idxType, 0);
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }
    }
    gl.disable(gl.CULL_FACE);

    if (showCollider && gpuColliderLines) {
      gl.uniformMatrix4fv(loc.uModel, false, mat4Identity());
      gl.uniform1i(loc.uWireColor, 3);
      gl.bindVertexArray(gpuColliderLines.vao);
      gl.drawArrays(gl.LINES, 0, gpuColliderLines.count);
    }

    if (showSockets && gpuSocketLines && gpuSocketLines.count > 0) {
      gl.disable(gl.DEPTH_TEST);
      gl.uniformMatrix4fv(loc.uModel, false, mat4Identity());
      gl.uniform1i(loc.uWireColor, 2);
      gl.bindVertexArray(gpuSocketLines.vao);
      gl.drawArrays(gl.LINES, 0, gpuSocketLines.count);
      gl.enable(gl.DEPTH_TEST);
    }
  }
  requestAnimationFrame(renderFrame);
}
requestAnimationFrame(renderFrame);

canvas.addEventListener('mousedown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
window.addEventListener('mouseup', () => dragging = false);
window.addEventListener('mousemove', e => {
  if (!dragging) return;
  camYaw -= (e.clientX - lastX) * 0.008;
  camPitch = Math.max(-1.45, Math.min(1.45, camPitch + (e.clientY - lastY) * 0.008));
  lastX = e.clientX; lastY = e.clientY;
});
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  camDist = Math.max(0.4, Math.min(25, camDist * (e.deltaY > 0 ? 1.1 : 0.9)));
}, { passive: false });
canvas.addEventListener('contextmenu', e => { e.preventDefault(); camYaw = 0.52; camPitch = 0.28; });

document.querySelectorAll('.mode-btn').forEach(btn => btn.onclick = () => {
  document.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active'); renderMode = Number(btn.dataset.mode);
});
document.querySelectorAll('.lod-btn').forEach(btn => btn.onclick = () => {
  document.querySelectorAll('.lod-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active'); lodIndex = Number(btn.dataset.lod); updateHUD();
});
document.getElementById('btnSockets').onclick = function() { showSockets = !showSockets; this.classList.toggle('active'); };
document.getElementById('btnCollider').onclick = function() { showCollider = !showCollider; this.classList.toggle('active'); };
document.getElementById('btnSpin').onclick = function() { autoSpin = !autoSpin; this.classList.toggle('active'); };

function getOverrides() {
  const ov = {};
  const st = document.getElementById('styleSelect').value;
  if (st) ov.style = st;
  if (batchOverride !== null) ov.batch = batchOverride;
  return ov;
}

async function compileCurrentCode(resetCam = false) {
  const code = document.getElementById('codeEditor').value;
  const bar = document.getElementById('statusBar');
  try {
    const res = await fetch('/api/compile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, overrides: getOverrides() }),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    uploadScene(data, resetCam);
    bar.innerHTML = \`<span class="ok">✔ 构建成功（\${data.stats.compileMs} ms）· 体检 \${data.lint.grade} 级 · 运存 \${data.stats.rssMB} MB</span>\`;
  } catch (err) {
    bar.innerHTML = \`<span class="err">✖ \${err.message}</span>\`;
  }
}

async function loadPreset(id) {
  batchOverride = null;
  document.getElementById('styleSelect').value = '';
  const res = await fetch('/api/example?id=' + encodeURIComponent(id));
  document.getElementById('codeEditor').value = await res.text();
  await compileCurrentCode(true);
}

async function downloadFile(endpoint, fallbackExt) {
  const code = document.getElementById('codeEditor').value;
  const res = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, overrides: getOverrides() }),
  });
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (sceneData ? sceneData.name : 'asset') + fallbackExt;
  a.click();
}

document.getElementById('presetSelect').onchange = e => loadPreset(e.target.value);
document.getElementById('styleSelect').onchange = () => compileCurrentCode(false);
document.getElementById('btnBatch').onclick = () => {
  batchOverride = !(sceneData && sceneData.stats.autoBatch);
  compileCurrentCode(false);
};
document.getElementById('btnBuild').onclick = () => compileCurrentCode(false);
document.getElementById('codeEditor').addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); compileCurrentCode(false); }
});
document.getElementById('btnDownload').onclick = () => downloadFile('/api/export?lod=' + lodIndex, '_LOD' + lodIndex + '.glb');
document.getElementById('btnGodot').onclick = () => downloadFile('/api/export-godot', '.tscn');
document.getElementById('btnUnity').onclick = () => downloadFile('/api/export-unity', '_UnityPrefabBuilder.cs');

loadPreset(document.getElementById('presetSelect').value);
</script>
</body>
</html>`;
}

export function startStudioServer(examplesDir, port = 7860) {
  const files = fs.readdirSync(examplesDir).filter(f => f.endsWith('.gf')).sort();
  // 把最新 v3 精细化旗舰示范件与独游王牌 Demo 排在最前面！
  const order = ['cyber_helmet_hd.gf', 'arcane_dragon_staff.gf', 'dungeon_gatehouse.gf', 'indie_knight.gf', 'cyber_rifle.gf', 'mech_drone.gf', 'runic_greatsword.gf'];
  files.sort((a, b) => (order.indexOf(a) === -1 ? 99 : order.indexOf(a)) - (order.indexOf(b) === -1 ? 99 : order.indexOf(b)));

  const labels = {
    'cyber_helmet_hd.gf': '🪖 次世代流线科幻头盔（v3细分曲面 + 3D弯曲软管 + 曲率AO）',
    'arcane_dragon_staff.gf': '🐉 盘绕魔龙奥术法杖（v3 3D样条双龙角 + 悬浮结晶动画）',
    'dungeon_gatehouse.gf': '🏰 地牢城门套件（真CSG挖洞 + 合批 + 可穿行碰撞体）',
    'indie_knight.gf': '🛡️ 卡通描边勇者骑士（4 个动画片段 + 刚体骨骼层级）',
    'cyber_rifle.gf': '🔫 赛博脉冲步枪（硬表面 + 合批 + 武器挂点）',
    'mech_drone.gf': '🤖 科幻机甲哨兵（骨骼层级 + 悬浮动画）',
    'runic_greatsword.gf': '⚔️ 符文重剑（轮廓拉伸倒角 + 刀光挂点）',
  };
  const examplesList = files.map(f => ({ id: f, label: labels[f] || f }));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(getStudioHTML(examplesList));
    }

    if (req.method === 'GET' && url.pathname === '/api/example') {
      const id = path.basename(url.searchParams.get('id') || files[0]);
      const full = path.join(examplesDir, id);
      if (!fs.existsSync(full)) { res.writeHead(404); return res.end('Not Found'); }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(fs.readFileSync(full, 'utf8'));
    }

    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      // 只接受同源请求：防止任意网页向本机 Studio 发重负载编译请求（CSRF / CPU DoS）
      const origin = req.headers.origin;
      const allowedOrigins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
      if (origin && !allowedOrigins.includes(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: '跨域请求被拒绝' }));
      }
      const MAX_BODY = 1024 * 1024;
      let body = '';
      let tooLarge = false;
      req.on('data', chunk => {
        if (tooLarge) return;
        body += chunk;
        if (body.length > MAX_BODY) {
          tooLarge = true;
          res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '请求体超过 1MB 上限' }));
          req.destroy();
        }
      });
      req.on('end', () => {
        if (tooLarge) return;
        try {
          const { code, overrides = {} } = JSON.parse(body);
          const asset = compileGamePipe(code, overrides);
          if (url.pathname === '/api/compile') {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            return res.end(JSON.stringify(buildViewportPayload(asset)));
          }
          if (url.pathname === '/api/export') {
            const lodIndex = Number(url.searchParams.get('lod') || 0);
            const glb = exportGLB(asset, { lodIndex });
            res.writeHead(200, { 'Content-Type': 'model/gltf-binary' });
            return res.end(glb);
          }
          if (url.pathname === '/api/export-godot') {
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end(generateGodotTscn(asset, `${asset.name}.glb`));
          }
          if (url.pathname === '/api/export-unity') {
            res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end(generateUnityPrefabScript(asset, `${asset.name}.glb`));
          }
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ error: err.message }));
        }
      });
      return;
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  server.listen(port, '127.0.0.1', () => {
    const rss = (process.memoryUsage().rss / 1024 / 1024).toFixed(1);
    console.log(`\n⚡ MeshForge Studio v2（独游专享版）已启动: http://127.0.0.1:${port}`);
    console.log(`   当前常驻内存 (RSS): ${rss} MB | 零外部依赖 | 按 Ctrl+C 退出\n`);
  });
}
