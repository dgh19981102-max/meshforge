// MeshForge 标准 glTF 2.0 二进制 (.glb) 打包器（零依赖）
// 完整支持：多部件层级、内嵌程序化 PBR 贴图（Albedo / MetallicRoughness / Normal / Emissive）、
// 引擎挂点 (SOCKET_*)、骨骼层级、标准关键帧动画、指定 LOD 级别导出
import { bakePBRTextures } from './pbr.mjs';
import { eulerToQuat } from './math.mjs';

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

  function ensureMaterial(matName) {
    if (matNameToIndex.has(matName)) return matNameToIndex.get(matName);
    const baked = bakePBRTextures(matName, asset.texSize || 128);
    const preset = baked.preset;
    const matDef = {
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

  // 3. 打包部件网格节点
  for (const part of asset.parts) {
    const m = part.lodMeshes[Math.min(lodIndex, part.lodMeshes.length - 1)];
    if (!m || m.triangleCount === 0) continue;

    const vCount = m.positions.length;
    const posArr = new Float32Array(vCount * 3);
    const normArr = new Float32Array(vCount * 3);
    const uvArr = new Float32Array(vCount * 2);
    const colArr = new Float32Array(vCount * 3);

    for (let i = 0; i < vCount; i++) {
      posArr[i * 3] = m.positions[i][0];
      posArr[i * 3 + 1] = m.positions[i][1];
      posArr[i * 3 + 2] = m.positions[i][2];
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
    const uvAcc = pushAccessor(uvArr, 'VEC2', 5126, 34962, false);
    const colAcc = pushAccessor(colArr, 'VEC3', 5126, 34962, false);
    const idxAcc = pushAccessor(idxArr, 'SCALAR', useUint32 ? 5125 : 5123, 34963, false);

    const matIdx = ensureMaterial(m.material);
    const meshIdx = meshes.length;
    meshes.push({
      name: part.name,
      primitives: [{
        attributes: {
          POSITION: posAcc,
          NORMAL: normAcc,
          TEXCOORD_0: uvAcc,
          COLOR_0: colAcc,
        },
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

    const parentIdx = (part.parent && nodeNameToIndex.has(part.parent)) ? nodeNameToIndex.get(part.parent) : rootIdx;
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
  if (asset.animations.length > 0) {
    const byName = new Map();
    for (const a of asset.animations) {
      if (!byName.has(a.name)) byName.set(a.name, []);
      byName.get(a.name).push(a);
    }

    for (const [animName, tracks] of byName.entries()) {
      const channels = [];
      const animSamplers = [];

      for (const tr of tracks) {
        const targetIdx = nodeNameToIndex.get(tr.target);
        if (targetIdx === undefined) continue;
        const baseNode = nodes[targetIdx];
        const basePos = baseNode.translation ? [...baseNode.translation] : [0, 0, 0];

        const steps = 24;
        const times = new Float32Array(steps + 1);
        for (let i = 0; i <= steps; i++) times[i] = (i / steps) * tr.period;
        const timeAcc = pushAccessor(times, 'SCALAR', 5126, undefined, true);

        let valAcc;
        let path;
        if (tr.prop.startsWith('pos_')) {
          path = 'translation';
          const vals = new Float32Array((steps + 1) * 3);
          const k = tr.prop === 'pos_x' ? 0 : tr.prop === 'pos_z' ? 2 : 1;
          for (let i = 0; i <= steps; i++) {
            const p = [...basePos];
            const theta = (i / steps) * Math.PI * 2 + tr.phase;
            p[k] += Math.sin(theta) * tr.amp;
            vals[i * 3] = p[0];
            vals[i * 3 + 1] = p[1];
            vals[i * 3 + 2] = p[2];
          }
          valAcc = pushAccessor(vals, 'VEC3', 5126, undefined, false);
        } else {
          path = 'rotation';
          const vals = new Float32Array((steps + 1) * 4);
          const isSpin = Math.abs(tr.amp) >= 359;
          const off = tr.offset || 0;
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const deg = isSpin
              ? off + t * tr.amp
              : off + Math.sin(t * Math.PI * 2 + tr.phase) * tr.amp;
            const q = tr.prop === 'rot_x'
              ? eulerToQuat(deg, 0, 0)
              : tr.prop === 'rot_z'
                ? eulerToQuat(0, 0, deg)
                : eulerToQuat(0, deg, 0);
            vals[i * 4] = q[0];
            vals[i * 4 + 1] = q[1];
            vals[i * 4 + 2] = q[2];
            vals[i * 4 + 3] = q[3];
          }
          valAcc = pushAccessor(vals, 'VEC4', 5126, undefined, false);
        }

        const samplerIdx = animSamplers.length;
        animSamplers.push({ input: timeAcc, output: valAcc, interpolation: 'LINEAR' });
        channels.push({ sampler: samplerIdx, target: { node: targetIdx, path } });
      }

      if (channels.length > 0) {
        animations.push({ name: animName, samplers: animSamplers, channels });
      }
    }
  }

  // 6. 组装 glTF JSON 与 BIN
  const gltf = {
    asset: { version: '2.0', generator: 'MeshForge v1.0 (Zero-Dep AI Game Engine)' },
    scene: 0,
    scenes: [{ name: asset.name, nodes: [rootIdx] }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };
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
