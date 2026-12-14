// MeshForge 独游专项优化引擎：
// 1. 美术风格主题与二次元反面描边 (Art Style & Cel Outline)
// 2. 按材质自动静态合批器 (DrawCall 骤降)
// 3. 独游资产性能红绿灯体检仪 (Game Asset Linter / Budget Guard)
// 4. Godot 4 (.tscn) 与 Unity (C# Prefab Builder) 引擎直通包导出器
import { Mesh } from './mesh.mjs';

export const ART_STYLES = {
  pbr_standard: {
    id: 'pbr_standard',
    label: '写实 PBR',
    outline: false,
    outlineWidth: 0,
    celSteps: 0,
    saturation: 1.0,
  },
  cel_anime: {
    id: 'cel_anime',
    label: '二次元赛璐珞（带描边）',
    outline: true,
    outlineWidth: 0.015,
    celSteps: 3,
    saturation: 1.18,
  },
  lowpoly_fantasy: {
    id: 'lowpoly_fantasy',
    label: '低模奇幻（块面暖光）',
    outline: false,
    outlineWidth: 0,
    celSteps: 4,
    saturation: 1.22,
  },
  ps1_retro: {
    id: 'ps1_retro',
    label: 'PS1 独立复古',
    outline: false,
    outlineWidth: 0,
    celSteps: 5,
    saturation: 0.90,
  },
};

export const PLATFORM_BUDGETS = {
  mobile:   { label: '移动端/Switch', maxTris: 2500, maxDrawCalls: 4, maxBones: 24 },
  vr:       { label: 'VR / Quest',    maxTris: 4000, maxDrawCalls: 5, maxBones: 32 },
  pc_indie: { label: 'PC 独立游戏',   maxTris: 8000, maxDrawCalls: 8, maxBones: 64 },
};

// 引擎物理体类型：static=场景静态物 / rigid=可拾取或可推动的刚体 / area=触发区 /
// character=角色控制器 / none=只要模型不要物理
export const BODY_TYPES = ['static', 'rigid', 'area', 'character', 'none'];

// ===== 代码生成安全转义 =====
// C# 逐字字符串 @"..."：只需把 " 变成 ""
function csVerbatim(s) {
  return '@"' + String(s).replace(/"/g, '""') + '"';
}
// Godot 节点名与 res:// 文件名：只保留安全字符
function safeNodeName(s) {
  return String(s).replace(/[^A-Za-z0-9_-]/g, '_') || 'node';
}
function safeFileName(s) {
  return String(s).replace(/[^A-Za-z0-9_.-]/g, '_').replace(/\.\.+/g, '_');
}
// 数值输出：去掉 -0，固定 4 位小数
function fmt(v) {
  const n = Number(v.toFixed(4));
  return String(Object.is(n, -0) ? 0 : n);
}

/**
 * 静态按材质自动合批：将无骨骼/无动画的静态部件按材质合并，大幅压低 DrawCall
 */
export function batchStaticParts(asset) {
  const animatedTargets = new Set(asset.animations.map(a => a.target));
  // 被挂点或其他部件引用为父节点的部件不能合批，否则层级引用会断掉
  const referenced = new Set([
    ...asset.sockets.map(s => s.parent),
    ...asset.parts.map(p => p.parent),
  ].filter(Boolean));
  const dynamicParts = [];
  const staticGroups = new Map(); // material -> part[]

  for (const p of asset.parts) {
    const isDynamic = Boolean(p.parent) || animatedTargets.has(p.name) || referenced.has(p.name) || p.keepSeparate;
    if (isDynamic) {
      dynamicParts.push(p);
    } else {
      const key = p.mesh.material;
      if (!staticGroups.has(key)) staticGroups.set(key, []);
      staticGroups.get(key).push(p);
    }
  }

  const batchedParts = [...dynamicParts];
  for (const [mat, list] of staticGroups.entries()) {
    if (list.length === 1) {
      batchedParts.push(list[0]);
      continue;
    }
    const lodCount = list[0].lodMeshes.length;
    const mergedLods = [];
    for (let li = 0; li < lodCount; li++) {
      const m = new Mesh();
      m.material = mat;
      for (const p of list) {
        const lm = p.lodMeshes[Math.min(li, p.lodMeshes.length - 1)].clone();
        if (p.pivot && (p.pivot[0] || p.pivot[1] || p.pivot[2])) {
          lm.translate(p.pivot[0], p.pivot[1], p.pivot[2]);
        }
        m.merge(lm);
      }
      mergedLods.push(m);
    }
    batchedParts.push({
      name: `batch_${mat}`,
      mesh: mergedLods[0],
      parent: null,
      pivot: [0, 0, 0],
      lodMeshes: mergedLods,
      isBatched: true,
      mergedCount: list.length,
    });
  }

  const beforeDC = asset.parts.length;
  const afterDC = batchedParts.length;
  return {
    ...asset,
    parts: batchedParts,
    stats: {
      ...asset.stats,
      drawCallsBeforeBatch: beforeDC,
      drawCallsAfterBatch: afterDC,
      drawCallSavedPct: beforeDC > 0 ? Math.round(((beforeDC - afterDC) / beforeDC) * 100) : 0,
      partCount: batchedParts.length,
    },
  };
}

/**
 * 为资产生成二次元/风格化反面描边网格（导出至 GLB 或预览时启用）
 */
export function applyCelOutline(asset, thickness = 0.014) {
  const withOutlines = [];
  for (const p of asset.parts) {
    withOutlines.push(p);
    if (p.mesh.material === 'cel_outline' || p.noOutline) continue;
    const outLod0 = p.mesh.createOutlineMesh(thickness);
    const outLods = p.lodMeshes.map((lm, i) => i === 0 ? outLod0 : lm.createOutlineMesh(thickness));
    withOutlines.push({
      name: `${p.name}_outline`,
      mesh: outLod0,
      parent: p.parent,
      pivot: p.pivot,
      lodMeshes: outLods,
      isOutline: true,
    });
  }
  return { ...asset, parts: withOutlines };
}

/**
 * 独游资产性能红绿灯体检仪（自动检测 DrawCall、面数、贴地原点、LOD 降面率、碰撞体）
 */
export function lintGameAsset(asset) {
  const platformKey = asset.budget?.platform || 'pc_indie';
  const preset = PLATFORM_BUDGETS[platformKey] || PLATFORM_BUDGETS.pc_indie;
  const maxTris = asset.budget?.maxTris ?? preset.maxTris;
  const maxDC = asset.budget?.maxDrawCalls ?? preset.maxDrawCalls;

  const lod0Tris = asset.stats.trianglesExported ?? asset.stats.lodTriangles[0] ?? 0;
  const lod0Base = asset.stats.lodTriangles[0] || 0;
  const lod2Tris = asset.stats.lodTriangles[2] ?? lod0Base;
  const rawDC = asset.stats.drawCallsBeforeBatch ?? asset.parts.length;
  const optDC = asset.stats.drawCallsExported ?? asset.stats.drawCallsAfterBatch ?? asset.parts.length;
  const outlineDC = asset.stats.outlineDrawCalls || 0;
  const minY = asset.collider?.min?.[1] ?? 0;

  const checks = [];
  let score = 100;

  // 1. 面数预算检查（按真实导出口径，含描边壳）
  const outlineNote = lod0Tris > lod0Base ? `（含描边壳 ${lod0Tris - lod0Base} 面）` : '';
  if (lod0Tris <= maxTris) {
    checks.push({ level: 'pass', title: '面数预算', detail: `LOD0=${lod0Tris} 面${outlineNote} <= ${preset.label}上限 ${maxTris} 面` });
  } else {
    score -= 20;
    checks.push({ level: 'warn', title: '面数超标', detail: `LOD0=${lod0Tris} 面${outlineNote}超过 ${preset.label}建议上限 ${maxTris} 面，建议减段数或启用 LOD1` });
  }

  // 2. DrawCall 检查（按真实导出网格数，含描边壳）
  const dcNote = outlineDC > 0 ? `（其中描边壳 ${outlineDC} 个）` : '';
  if (optDC <= maxDC) {
    const saved = rawDC > (asset.stats.drawCallsAfterBatch ?? rawDC) ? `（已自动合批：${rawDC} → ${asset.stats.drawCallsAfterBatch}）` : '';
    checks.push({ level: 'pass', title: 'DrawCall 合批', detail: `当前 ${optDC} 次${dcNote} <= 目标 ${maxDC} 次 ${saved}` });
  } else {
    score -= 18;
    checks.push({ level: 'warn', title: 'DrawCall 偏高', detail: `当前 ${optDC} 个独立网格${dcNote}（上限 ${maxDC}），建议开启 batch=true 按材质静态合批` });
  }

  // 3. 贴地原点检查（防止进 Unity/Godot 埋进地里）
  if (Math.abs(minY) <= 0.05) {
    checks.push({ level: 'pass', title: '引擎原点贴地', detail: `底面 Y=${minY.toFixed(3)}m，完美对齐地面 Y=0` });
  } else {
    score -= 10;
    checks.push({ level: 'info', title: '非地面原点', detail: `底面 Y=${minY.toFixed(2)}m（手持武器/悬浮物属正常；若是场景/角色建议加 ground=true）` });
  }

  // 4. LOD 降面效率检查
  const lodReduction = lod0Base > 0 ? Math.round((1 - lod2Tris / lod0Base) * 100) : 0;
  if (lodReduction >= 50) {
    checks.push({ level: 'pass', title: '多级 LOD 链', detail: `LOD0→LOD2 降面 ${lodReduction}%（${lod0Base}→${lod2Tris} 面）` });
  } else {
    score -= 8;
    checks.push({ level: 'warn', title: 'LOD 降面偏低', detail: `仅降低 ${lodReduction}%，远景优化空间有限` });
  }

  // 5. 碰撞体检查
  const colCount = asset.colliders?.length || 0;
  if (colCount > 1) {
    checks.push({ level: 'pass', title: '复合碰撞体', detail: `共 ${colCount} 个 BoxCollider（由脚本 collider() 声明）` });
  } else if (colCount === 1) {
    checks.push({ level: 'pass', title: '碰撞体', detail: '已声明 1 个 BoxCollider' });
  } else {
    checks.push({ level: 'info', title: '仅整体包围盒', detail: '未声明 collider()，引擎包将使用整体 AABB，门洞/凹形结构不可穿行' });
  }

  // 6. 骨骼预算
  const boneCount = asset.bones?.length || 0;
  if (boneCount > preset.maxBones) {
    score -= 6;
    checks.push({ level: 'warn', title: '骨骼偏多', detail: `${boneCount} 根骨骼，超过 ${preset.label}建议 ${preset.maxBones} 根` });
  }

  // 7. 编译期自动修正提示（不扣分，但必须让使用者/Agent 看到）
  for (const w of asset.warnings || []) {
    checks.push({ level: 'info', title: '编译提示', detail: w });
  }

  const grade = score >= 92 ? 'S' : score >= 80 ? 'A' : score >= 65 ? 'B' : 'C';
  return {
    platform: preset.label,
    score: Math.max(0, score),
    grade,
    checks,
  };
}

/**
 * 生成 Godot 4 .tscn 场景：实例化 GLB + 按 body 类型挂物理体与 CollisionShape3D。
 * - 挂点直接复用 GLB 内的 SOCKET_* 节点（已挂在对应骨骼/部件下，会跟随动画），不再在根节点重复创建
 * - glTF 没有循环标记，带动画的资产附带内置脚本，在运行时把导入的动画设为循环
 */
export function generateGodotTscn(asset, glbFilename) {
  const body = asset.bodyType || 'static';
  const colliders = body === 'none'
    ? []
    : (asset.colliders && asset.colliders.length > 0)
      ? asset.colliders
      : [{ name: 'main_bounds', center: asset.collider.center, size: asset.collider.size }];
  const hasAnim = (asset.animations || []).length > 0;
  const rootName = safeNodeName(asset.name);

  const subRes = [];
  if (hasAnim) {
    const src = [
      'extends Node3D',
      '# MeshForge: glTF 2.0 没有循环标记，这里在运行时把导入的动画统一设为循环播放',
      'func _ready() -> void:',
      '\tfor ap in find_children("*", "AnimationPlayer", true, false):',
      '\t\tfor anim_name in ap.get_animation_list():',
      '\t\t\tap.get_animation(anim_name).loop_mode = Animation.LOOP_LINEAR',
      '',
    ].join('\n').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    subRes.push(`[sub_resource type="GDScript" id="GDScript_loop"]\nscript/source = "${src}"\n`);
  }

  const colNodes = [];
  colliders.forEach((col, i) => {
    const id = `BoxShape3D_${i + 1}`;
    const [sx, sy, sz] = col.size.map(v => fmt(Math.max(0.02, v)));
    const [cx, cy, cz] = col.center.map(fmt);
    subRes.push(`[sub_resource type="BoxShape3D" id="${id}"]\nsize = Vector3(${sx}, ${sy}, ${sz})\n`);
    colNodes.push(
      `[node name="Col_${safeNodeName(col.name)}" type="CollisionShape3D" parent="Body"]\n` +
      `transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, ${cx}, ${cy}, ${cz})\n` +
      `shape = SubResource("${id}")\n`
    );
  });

  const bodyClass = { static: 'StaticBody3D', rigid: 'RigidBody3D', area: 'Area3D', character: 'CharacterBody3D' }[body];
  const lines = [
    `[gd_scene load_steps=${subRes.length + 2} format=3]`,
    '',
    `[ext_resource type="PackedScene" path="res://${safeFileName(glbFilename)}" id="1_mesh"]`,
    '',
    ...subRes,
    `[node name="${rootName}" type="Node3D"]`,
    hasAnim ? 'script = SubResource("GDScript_loop")\n' : '',
    '[node name="VisualModel" parent="." instance=ExtResource("1_mesh")]',
    '',
  ];
  if (bodyClass) {
    lines.push(`[node name="Body" type="${bodyClass}" parent="."]`, '', ...colNodes);
  }
  return lines.join('\n') + '\n';
}

/**
 * 生成 Unity Editor C# 一键预制体组装器。
 * - 需要先安装 glTF 导入器（推荐 com.unity.cloud.gltfast，或 UnityGLTF）：Unity 本身不能导入 .glb
 * - glTF 右手系 → Unity 左手系：两种导入器都会对 X 取反，碰撞体中心同步取反
 * - 挂点复用 GLB 内的 SOCKET_* 节点（会跟随骨骼动画），这里只做存在性校验
 */
export function generateUnityPrefabScript(asset, glbFilename) {
  const safeClass = ('MeshForge_' + asset.name).replace(/[^a-zA-Z0-9_]/g, '_');
  const body = asset.bodyType || 'static';
  const colliders = (asset.colliders && asset.colliders.length > 0)
    ? asset.colliders
    : [{ name: 'main_bounds', center: asset.collider.center, size: asset.collider.size }];
  const v3 = (x, y, z) => `new Vector3(${fmt(x)}f, ${fmt(y)}f, ${fmt(z)}f)`;
  const glbPath = `Assets/${safeFileName(glbFilename)}`;
  const prefabPath = `Assets/${safeFileName(asset.name)}.prefab`;

  let bodyCode;
  if (body === 'none') {
    bodyCode = '        // body="none"：只要模型，不挂物理组件';
  } else if (body === 'character') {
    const c = colliders[0];
    const height = Math.max(0.1, c.size[1]);
    const radius = Math.min(height * 0.5, Math.max(0.05, Math.max(c.size[0], c.size[2]) * 0.5));
    bodyCode = [
      `        // body="character"：用 CharacterController 包住 "${String(c.name).replace(/[^A-Za-z0-9_]/g, '_')}"`,
      '        var cc = root.AddComponent<CharacterController>();',
      `        cc.center = ${v3(-c.center[0], c.center[1], c.center[2])};`,
      `        cc.height = ${fmt(height)}f;`,
      `        cc.radius = ${fmt(radius)}f;`,
    ].join('\n');
  } else {
    const boxes = colliders.map((c) => [
      '        {',
      '            var col = root.AddComponent<BoxCollider>();',
      `            col.center = ${v3(-c.center[0], c.center[1], c.center[2])};`,
      `            col.size = ${v3(Math.max(0.02, c.size[0]), Math.max(0.02, c.size[1]), Math.max(0.02, c.size[2]))};`,
      body === 'area' ? '            col.isTrigger = true;' : '',
      '        }',
    ].filter(Boolean).join('\n')).join('\n');
    const extra = body === 'rigid'
      ? '        root.AddComponent<Rigidbody>();'
      : body === 'static'
        ? '        root.isStatic = true;'
        : '';
    bodyCode = `        // body="${body}"：共 ${colliders.length} 个 BoxCollider（中心 X 已按 glTF→Unity 取反）\n${boxes}${extra ? '\n' + extra : ''}`;
  }

  const sockCode = asset.sockets.length
    ? asset.sockets.map((s) => `        VerifySocket(visual.transform, ${csVerbatim('SOCKET_' + s.name)});`).join('\n')
    : '        // 无挂点';

  return `// 由 MeshForge 自动生成 — 放入 Unity 项目 Assets/Editor/ 目录即可使用
// 前置条件：已安装 glTF 导入器（推荐 com.unity.cloud.gltfast，或 UnityGLTF），并已把 ${safeFileName(glbFilename)} 放进 Assets/
#if UNITY_EDITOR
using UnityEngine;
using UnityEditor;

public static class ${safeClass}_Builder
{
    [MenuItem(${csVerbatim('MeshForge/一键组装 Prefab/' + asset.name)})]
    public static void BuildPrefab()
    {
        string glbPath = ${csVerbatim(glbPath)};
        var modelPrefab = AssetDatabase.LoadAssetAtPath<GameObject>(glbPath);
        if (modelPrefab == null)
        {
            Debug.LogError("[MeshForge] 找不到 " + glbPath + "：请把 GLB 放进 Assets/，并安装 glTF 导入器（com.unity.cloud.gltfast 或 UnityGLTF）。");
            return;
        }

        var root = new GameObject(${csVerbatim(asset.name)});
        var visual = (GameObject)PrefabUtility.InstantiatePrefab(modelPrefab);
        visual.transform.SetParent(root.transform, false);

${bodyCode}

        // 挂点已随 GLB 导入，并挂在对应骨骼/部件下（会跟随动画），这里只校验是否存在
${sockCode}

        string outPath = ${csVerbatim(prefabPath)};
        PrefabUtility.SaveAsPrefabAsset(root, outPath);
        Object.DestroyImmediate(root);
        Debug.Log("[MeshForge] Prefab 已生成: " + outPath);
    }

    private static void VerifySocket(Transform root, string name)
    {
        if (FindDeep(root, name) == null) Debug.LogWarning("[MeshForge] 未在导入的模型中找到挂点 " + name);
    }

    private static Transform FindDeep(Transform t, string name)
    {
        if (t.name == name) return t;
        foreach (Transform c in t)
        {
            var r = FindDeep(c, name);
            if (r != null) return r;
        }
        return null;
    }
}
#endif
`;
}
