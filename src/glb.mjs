// MeshForge 标准 glTF 2.0 二进制 (.glb) 打包器（零依赖）
// 完整支持：多部件层级、内嵌程序化 PBR 贴图（Albedo / MetallicRoughness / Normal / Emissive）、
// 引擎挂点 (SOCKET_*)、骨骼层级、标准关键帧动画、指定 LOD 级别导出
import { bakePBRTextures } from './pbr.mjs';
import { eulerToQuat } from './math.mjs';
import { quatMul } from './scene.mjs';
import { VERSION } from './version.mjs';

function pad4(buf, padByte = 0) {
  const rem = buf.length % 4;
  if (rem === 0) return buf;
  return Buffer.concat([buf, Buffer.alloc(4 - rem, padByte)]);
}

/**
 * 将编译后的游戏资产打包为标准 glTF 2.0 二进制 .glb Buffer
 * @param {object} asset compileGamePipe() 返回的资产对象
 * @param {object} options { lodIndex?: number, embedTextures?: boolean }
 * @returns {Buffer}
 */
export function exportGLB(asset, options = {}) {
  const lodIndex = options.lodIndex ?? 0;
  const embedTextures = options.embedTextures !== false;

  const chunks = [];
  let binOffset = 0;

  const bufferViews = [];
  const accessors = [];
  const images = [];
  const textures = [];
  const materials = [];
  const meshes = [];
  const nodes = [];
  const animations = [];

  function pushBin(buf, target = undefined) {
    const padded = pad4(buf, 0);
    const bvIndex = bufferViews.length;
    const bv = {
      buffer: 0,
      byteOffset: binOffset,
      byteLength: buf.length,
    };
    if (target !== undefined) bv.target = target;
    bufferViews.push(bv);
    chunks.push(padded);
    binOffset += padded.length;
    return bvIndex;
  }

  function pushAccessor(typedArray, type, componentType, target, computeMinMax = false) {
    const buf = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const bvIndex = pushBin(buf, target);
    const stride = type === 'VEC4' ? 4 : type === 'VEC3' ? 3 : type === 'VEC2' ? 2 : 1;
    const count = typedArray.length / stride;
    const acc = {
      bufferView: bvIndex,
      componentType,
      count,
      type,
    };
    if (computeMinMax && count > 0) {
      const min = new Array(stride).fill(Infinity);
      const max = new Array(stride).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < stride; k++) {
          const v = typedArray[i * stride + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    const idx = accessors.length;
    accessors.push(acc);
    return idx;
  }

  // 1. 打包所有用到的 PBR 材质与内嵌 PNG 贴图
  const matNameToIndex = new Map();
  const samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
  const extensionsUsed = new Set();

  function ensureMaterial(matName) {
    if (matNameToIndex.has(matName)) return matNameToIndex.get(matName);
    const baked = bakePBRTextures(matName, asset.texSize || 128);
    const preset = baked.preset;
    let matDef;

    if (matName === 'cel_outline') {
      // 描边壳必须不受光：用 KHR_materials_unlit，引擎里不会出现高光和明暗变化
      matDef = {
        name: matName,
        pbrMetallicRoughness: {
          baseColorFactor: [...preset.baseColor, 1],
          metallicFactor: 0,
          roughnessFactor: 1,
        },
        doubleSided: false,
        extensions: { KHR_materials_unlit: {} },
      };
      extensionsUsed.add('KHR_materials_unlit');
    } else {
      matDef = {
        name: matName,
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          metallicFactor: 1.0,
          roughnessFactor: 1.0,
        },
        doubleSided: false,
      };

      if (embedTextures) {
        const addPngTex = (pngBuf) => {
          const bvIdx = pushBin(pngBuf);
          const imgIdx = images.length;
          images.push({ bufferView: bvIdx, mimeType: 'image/png' });
          const texIdx = textures.length;
          textures.push({ sampler: 0, source: imgIdx });
          return texIdx;
        };
        // 注意：albedo 贴图已按 sRGB 编码，与 baseColorFactor（线性）口径一致
        matDef.pbrMetallicRoughness.baseColorTexture = { index: addPngTex(baked.albedoPNG) };
        matDef.pbrMetallicRoughness.metallicRoughnessTexture = { index: addPngTex(baked.mrPNG) };
        matDef.normalTexture = { index: addPngTex(baked.normalPNG), scale: 1.0 };
      } else {
        matDef.pbrMetallicRoughness.baseColorFactor = [...preset.baseColor, 1];
        matDef.pbrMetallicRoughness.metallicFactor = preset.metallic;
        matDef.pbrMetallicRoughness.roughnessFactor = preset.roughness;
      }

      if (preset.emissive && (preset.emissive[0] > 0 || preset.emissive[1] > 0 || preset.emissive[2] > 0)) {
        matDef.emissiveFactor = [...preset.emissive];
      }
    }

    const idx = materials.length;
    materials.push(matDef);
    matNameToIndex.set(matName, idx);
    return idx;
  }

  // 2. 构建场景节点表：先建根节点、骨骼节点、部件节点、挂点节点
  const nodeNameToIndex = new Map();
  const rootIdx = 0;
  nodes.push({
    name: asset.name,
    children: [],
    extras: {
      generator: 'MeshForge AI Game Asset Engine',
      lodIndex,
      collider: asset.collider,
    },
  });
  nodeNameToIndex.set('root', rootIdx);
  nodeNameToIndex.set(asset.name, rootIdx);

  // 骨骼节点（支持多级父子关系）
  for (const b of asset.bones) {
    const idx = nodes.length;
    const node = { name: b.name, children: [] };
    if (b.pos && (b.pos[0] || b.pos[1] || b.pos[2])) node.translation = [...b.pos];
    if (b.rot && (b.rot[0] || b.rot[1] || b.rot[2])) node.rotation = eulerToQuat(b.rot[0], b.rot[1], b.rot[2]);
    nodes.push(node);
    nodeNameToIndex.set(b.name, idx);
  }
  for (const b of asset.bones) {
    const idx = nodeNameToIndex.get(b.name);
    const parentIdx = (b.parent && nodeNameToIndex.has(b.parent)) ? nodeNameToIndex.get(b.parent) : rootIdx;
    nodes[parentIdx].children.push(idx);
  }

  // 3. 打包部件网格节点（先建全部节点再连父子，支持任意声明顺序）
  const partLinks = [];
  for (const part of asset.parts) {
    const m = part.lodMeshes[Math.min(lodIndex, part.lodMeshes.length - 1)];
    if (!m || m.triangleCount === 0) continue;

    const vCount = m.positions.length;
    const posArr = new Float32Array(vCount * 3);
    const normArr = new Float32Array(vCount * 3);
    const uvArr = new Float32Array(vCount * 2);
    const colArr = new Float32Array(vCount * 3);

    for (let i = 0; i < vCount; i++) {
      const p = m.positions[i];
      if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) {
        throw new Error(`部件 "${part.name}" 含非有限顶点坐标，拒绝导出损坏的 GLB`);
      }
      posArr[i * 3] = p[0];
      posArr[i * 3 + 1] = p[1];
      posArr[i * 3 + 2] = p[2];
      const n = m.normals[i] || [0, 1, 0];
      normArr[i * 3] = n[0];
      normArr[i * 3 + 1] = n[1];
      normArr[i * 3 + 2] = n[2];
      const uv = m.uvs[i] || [0, 0];
      uvArr[i * 2] = uv[0];
      uvArr[i * 2 + 1] = uv[1];
      const c = m.colors && m.colors[i] ? m.colors[i] : [1, 1, 1];
      colArr[i * 3] = Math.min(1, c[0]);
      colArr[i * 3 + 1] = Math.min(1, c[1]);
      colArr[i * 3 + 2] = Math.min(1, c[2]);
    }

    const useUint32 = vCount > 65535;
    const idxArr = useUint32 ? new Uint32Array(m.indices) : new Uint16Array(m.indices);

    const posAcc = pushAccessor(posArr, 'VEC3', 5126, 34962, true);
    const normAcc = pushAccessor(normArr, 'VEC3', 5126, 34962, false);
    // 描边壳是 unlit 纯色材质：不写 UV 与顶点色（省体积，也避免 UNUSED_OBJECT）
    const isOutlineMat = m.material === 'cel_outline';
    const attributes = { POSITION: posAcc, NORMAL: normAcc };
    if (!isOutlineMat) {
      attributes.TEXCOORD_0 = pushAccessor(uvArr, 'VEC2', 5126, 34962, false);
      attributes.COLOR_0 = pushAccessor(colArr, 'VEC3', 5126, 34962, false);
    }
    const idxAcc = pushAccessor(idxArr, 'SCALAR', useUint32 ? 5125 : 5123, 34963, false);

    const matIdx = ensureMaterial(m.material);
    const meshIdx = meshes.length;
    meshes.push({
      name: part.name,
      primitives: [{
        attributes,
        indices: idxAcc,
        material: matIdx,
      }],
    });

    const nodeIdx = nodes.length;
    const node = { name: part.name, mesh: meshIdx };
    if (part.pivot && (part.pivot[0] || part.pivot[1] || part.pivot[2])) {
      node.translation = [...part.pivot];
    }
    nodes.push(node);
    nodeNameToIndex.set(part.name, nodeIdx);
    partLinks.push([nodeIdx, part.parent]);
  }
  for (const [nodeIdx, parentName] of partLinks) {
    const parentIdx = (parentName && nodeNameToIndex.has(parentName)) ? nodeNameToIndex.get(parentName) : rootIdx;
    if (!nodes[parentIdx].children) nodes[parentIdx].children = [];
    nodes[parentIdx].children.push(nodeIdx);
  }

  // 4. 打包引擎挂点空节点（Unity/UE/Godot 标准命名 SOCKET_<name>）
  for (const s of asset.sockets) {
    const nodeIdx = nodes.length;
    const node = {
      name: `SOCKET_${s.name}`,
      translation: [...s.pos],
      extras: { isGameSocket: true, socketName: s.name },
    };
    if (s.rot && (s.rot[0] || s.rot[1] || s.rot[2])) {
      node.rotation = eulerToQuat(s.rot[0], s.rot[1], s.rot[2]);
    }
    nodes.push(node);
    const parentIdx = (s.parent && nodeNameToIndex.has(s.parent)) ? nodeNameToIndex.get(s.parent) : rootIdx;
    if (!nodes[parentIdx].children) nodes[parentIdx].children = [];
    nodes[parentIdx].children.push(nodeIdx);
  }

  // 清理空 children 字段（符合 glTF 2.0 严格校验器）
  for (const n of nodes) {
    if (n.children && n.children.length === 0) delete n.children;
  }

  // 5. 打包标准 glTF 2.0 关键帧动画
  //    - 同一节点同一路径（translation / rotation）的多条轨道合并为一个通道（避免 ANIMATION_DUPLICATE_TARGETS）
  //    - 按整个片段时长采样（各轨周期已在编译期规划为片段时长的整除值），引擎内无缝循环
  //    - 旋转动画叠加在骨骼静止姿态之上，而不是覆盖它
  if (asset.animations.length > 0) {
    const byName = new Map();
    for (const a of asset.animations) {
      if (!byName.has(a.name)) byName.set(a.name, []);
      byName.get(a.name).push(a);
    }
    const restRot = new Map(asset.bones.map(b => [b.name, b.rot || [0, 0, 0]]));

    for (const [animName, tracks] of byName.entries()) {
      const channels = [];
      const animSamplers = [];
      const clipInfo = (asset.animClips || []).find(c => c.name === animName);
      const D = clipInfo ? clipInfo.duration : Math.max(...tracks.map(t => t.period));

      const groups = new Map();
      for (const tr of tracks) {
        const kind = tr.prop.startsWith('pos_') ? 'translation' : 'rotation';
        const key = `${tr.target}|${kind}`;
        if (!groups.has(key)) groups.set(key, { target: tr.target, kind, tracks: [] });
        groups.get(key).tracks.push(tr);
      }

      for (const g of groups.values()) {
        const targetIdx = nodeNameToIndex.get(g.target);
        if (targetIdx === undefined) {
          throw new Error(`动画 "${animName}" 的目标节点 "${g.target}" 未导出（可能是空网格部件）`);
        }
        const minP = Math.min(...g.tracks.map(t => t.period));
        const steps = Math.min(720, Math.max(24, Math.ceil((D / minP) * 24)));
        const times = new Float32Array(steps + 1);
        for (let i = 0; i <= steps; i++) times[i] = (i / steps) * D;
        const timeAcc = pushAccessor(times, 'SCALAR', 5126, undefined, true);

        const wave = (tr, t) => Math.sin((t / tr.period) * Math.PI * 2 + tr.phase);
        let valAcc;
        if (g.kind === 'translation') {
          const baseNode = nodes[targetIdx];
          const basePos = baseNode.translation ? [...baseNode.translation] : [0, 0, 0];
          const vals = new Float32Array((steps + 1) * 3);
          for (let i = 0; i <= steps; i++) {
            const t = times[i];
            const p = [...basePos];
            for (const tr of g.tracks) {
              const k = tr.prop === 'pos_x' ? 0 : tr.prop === 'pos_z' ? 2 : 1;
              p[k] += (tr.offset || 0) + wave(tr, t) * tr.amp;
            }
            vals.set(p, i * 3);
          }
          valAcc = pushAccessor(vals, 'VEC3', 5126, undefined, false);
        } else {
          const rr = restRot.get(g.target) || [0, 0, 0];
          const qRest = eulerToQuat(rr[0], rr[1], rr[2]);
          const vals = new Float32Array((steps + 1) * 4);
          let prev = null;
          for (let i = 0; i <= steps; i++) {
            const t = times[i];
            const ang = [0, 0, 0];
            for (const tr of g.tracks) {
              const k = tr.prop === 'rot_x' ? 0 : tr.prop === 'rot_z' ? 2 : 1;
              const isSpin = Math.abs(tr.amp) >= 359;
              ang[k] += (tr.offset || 0) + (isSpin ? (t / tr.period) * tr.amp : wave(tr, t) * tr.amp);
            }
            let q = quatMul(qRest, eulerToQuat(ang[0], ang[1], ang[2]));
            // 保持四元数半球连续，避免插值走远路
            if (prev && (q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3]) < 0) {
              q = [-q[0], -q[1], -q[2], -q[3]];
            }
            prev = q;
            vals.set(q, i * 4);
          }
          valAcc = pushAccessor(vals, 'VEC4', 5126, undefined, false);
        }

        const samplerIdx = animSamplers.length;
        animSamplers.push({ input: timeAcc, output: valAcc, interpolation: 'LINEAR' });
        channels.push({ sampler: samplerIdx, target: { node: targetIdx, path: g.kind } });
      }

      if (channels.length > 0) {
        animations.push({ name: animName, samplers: animSamplers, channels, extras: { loop: true, duration: D } });
      }
    }
  }

  // 6. 组装 glTF JSON 与 BIN
  const gltf = {
    asset: { version: '2.0', generator: `MeshForge ${VERSION}` },
    scene: 0,
    scenes: [{ name: asset.name, nodes: [rootIdx] }],
    nodes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };
  // glTF 严格校验：顶层数组不允许为空
  if (meshes.length > 0) gltf.meshes = meshes;
  if (materials.length > 0) gltf.materials = materials;
  if (extensionsUsed.size > 0) gltf.extensionsUsed = [...extensionsUsed];
  if (images.length > 0) {
    gltf.images = images;
    gltf.textures = textures;
    gltf.samplers = samplers;
  }
  if (animations.length > 0) {
    gltf.animations = animations;
  }

  const jsonBuf = pad4(Buffer.from(JSON.stringify(gltf), 'utf8'), 0x20);
  const binBuf = Buffer.concat(chunks);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);          // version 2
  header.writeUInt32LE(totalLen, 8);

  const jsonHead = Buffer.alloc(8);
  jsonHead.writeUInt32LE(jsonBuf.length, 0);
  jsonHead.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHead = Buffer.alloc(8);
  binHead.writeUInt32LE(binBuf.length, 0);
  binHead.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonHead, jsonBuf, binHead, binBuf]);
}
