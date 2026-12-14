# 次世代流线科幻头盔 — MeshForge v3 精细化曲面旗舰示范
# 展示：Loop平滑细分曲面(smooth_subdiv)、多段真圆角盒(rbox)、3D样条弯曲呼吸软管(sweep)、
#       自动曲率边缘磨损与缝隙AO烘焙(COLOR_0)、静态合批降DrawCall
asset("cyber_helmet_hd", tex=128, lods=[1.0, 0.48, 0.24], style="pbr_standard", ground=true, batch=true, platform="pc_indie", body="rigid")

# 1. 流线型主盔穹顶（多段圆角坯体 + Loop 二级平滑细分，丝滑无棱角）
helmet_dome = rbox(0.56, 0.50, 0.64, 0.16, 2) | taper("y", 0.86) | smooth_subdiv(1) | move(0, 0.34, -0.02) | mat("mech_white")

# 2. 顶部空气动力学装甲脊 + 战术通风槽
top_crest = rbox(0.14, 0.10, 0.56, 0.035, 2) | rot(-5, 0, 0) | move(0, 0.59, -0.02) | mat("titanium")
crest_glow = box(0.032, 0.024, 0.44, 0.005) | rot(-5, 0, 0) | move(0, 0.635, -0.02) | mat("cyber_cyan_glow")

# 3. 黄金镀膜流线曲面护目面罩（平滑细分高光曲面）
visor_shield = rbox(0.46, 0.22, 0.28, 0.085, 2) | smooth_subdiv(1) | rot(8, 0, 0) | move(0, 0.34, 0.22) | mat("gold_trim")
visor_frame = rbox(0.51, 0.26, 0.16, 0.05, 2) | rot(8, 0, 0) | move(0, 0.34, 0.19) | mat("gunmetal")
hud_eye_bar = box(0.32, 0.025, 0.04, 0.004) | move(0, 0.35, 0.355) | mat("cyber_cyan_glow")

# 4. 下颌重装甲与呼吸过滤面罩
jaw_armor = rbox(0.42, 0.22, 0.34, 0.06, 2) | taper("y", 1.15) | move(0, 0.15, 0.14) | mat("titanium")
respirator_core = lathe([
  [0.085, 0.0], [0.095, 0.04], [0.078, 0.09], [0.068, 0.12], [0.045, 0.125]
], 16) | rot(90, 0, 0) | move(0, 0.14, 0.27) | mat("gunmetal")
filter_pods = lathe([
  [0.052, 0.0], [0.058, 0.03], [0.052, 0.09], [0.038, 0.10]
], 14) | rot(75, 28, 0) | move(0.14, 0.14, 0.23) | mirror("x") | mat("carbon_fiber")

# 5. 双侧流线耳部通讯模块 + 战术雷达天线
ear_pods = cyl(0.105, 0.095, 0.09, 18) | rot(0, 0, 90) | move(0.28, 0.31, -0.02) | mirror("x") | mat("gunmetal")
ear_rings = torus(0.072, 0.014, 18, 8) | rot(0, 0, 90) | move(0.325, 0.31, -0.02) | mirror("x") | mat("cyber_cyan_glow")
comms_antenna = sweep([
  [0.30, 0.36, -0.06], [0.33, 0.52, -0.10], [0.32, 0.68, -0.18], [0.29, 0.78, -0.25]
], [0.016, 0.012, 0.008, 0.005], 10, 5) | mat("brushed_steel")

# 6. 【v3 核心亮点】3D 样条曲线变截面扫掠：双侧高压呼吸软管（弯曲贴合颈部轮廓）
breath_hoses = sweep([
  [0.14, 0.13, 0.24], [0.24, 0.09, 0.16], [0.28, 0.08, 0.00], [0.22, 0.10, -0.22], [0.10, 0.14, -0.32]
], [0.026, 0.030, 0.032, 0.028, 0.024], 12, 6) | mirror("x") | mat("carbon_fiber")

# 7. 后脑神经接驳线缆阵列（3D 曲线弧形贴合）
neural_cables = sweep([
  [0.08, 0.44, -0.28], [0.12, 0.32, -0.36], [0.11, 0.18, -0.34], [0.06, 0.06, -0.24]
], [0.015, 0.017, 0.015, 0.012], 10, 5) | mirror("x") | mat("brushed_steel")

# 8. 颈部精密密封环底座（贴地展示底座）
neck_collar = lathe([
  [0.24, 0.0], [0.26, 0.03], [0.22, 0.07], [0.23, 0.10], [0.19, 0.11]
], 22) | mat("gunmetal")

# 9. 游戏挂点（头盔佩戴锚点 + 第一人称视角点 + HUD 特效点）
socket("head_attach", [0, 0.26, 0])
socket("visor_cam",   [0, 0.35, 0.28])
socket("antenna_tip", [0.29, 0.78, -0.25])
