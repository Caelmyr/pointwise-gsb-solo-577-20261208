# 闭合空间带材与定向卡槽 · Curve Loom 新增工作台

全部为原生 HTML/CSS/JavaScript 与浏览器 Canvas API；无框架、无生产库、无 CDN、无构建、无后端。
原有 Curve Loom 首页（曲线、仿射实例、控制点、源标记、SVG 导入导出、工程保存/重放、旧测试）保持可用。

## 打开方式

```bash
# 仓库根目录
python3 -m http.server 8000
# 浏览器打开 http://localhost:8000/index.html
# 独立收件页： http://localhost:8000/ribbon.html
```

原快测（44 个原测试 + 11 个带材核心测试，共 55）：

```bash
node --test --test-reporter=tap
# 或
npm test
```

浏览器端到端复查（需要 Playwright Chromium；会驱动真实页面、下载并比对字节/像素）：

```bash
python3 scripts/make-evidence.mjs   # 用原工程编码路径生成 evidence/ 产物与断言
python3 scripts/e2e_check.py        # 39 项浏览器检查，报告写 evidence/e2e-report.json
```

## 题目规定的真实源获取流程（与页面操作一致）

1. 首页示例选 **Closed loop**，点 **Load**。
2. 实例 `loop-main` 的矩阵框输入 `.02 0 0 .01 0 0`，点 **Apply matrix**（首页画布会自动 Fit 显示缩放后的闭线）。
3. 点 **Save project** 下载 `curve-loom-project.json`（即原 Curve Loom 工程：`curve-loom/1`，含 base 与编辑命令）。
4. **Export vector SVG** 仍正常，导出的 `<use id="loop-main" transform="matrix(0.02 0 0 0.01 0 0)">`。
5. 在首页新增的「闭合空间带材与定向卡槽」面板 ① 选择该工程文件（也可点「取用首页当前工程」直接取当前文档，或「载入仓库本样工程」加载 `fixtures/loop-main-applied.project.json`——它由 `scripts/make-evidence.mjs` 用同一套原编码生成，与手工 Save 字节一致）。
6. ② 导入 `workorders/current-loop-slot.json`（即题给完整工作单；也可点「载入本样工作单」或直接编辑 JSON 文本框后「应用编辑后的工单并重建」）。
7. 点 **构造两件真实实体**（工程与工单都载入后也会自动构造）。
8. 每张件卡片可下载：实际实体 JSON（`curve-loom-ribbon/1`，内嵌原普通工程、参数身份、工作单、96 站导线、384 顶点、768 面与全部分析）、实体 PNG、槽截面 PNG；③ 可「保存带材工程」bundle，在全新 390px 上下文用「打开带材工程」恢复，实体下载字节与首次一致。

独立收件页 `ribbon.html` 只接受**实体文件 + 当前工作单**两个输入，用实体内嵌的原工程重放并独立重验，不读生产页缓存/文件名/passed/截图；工作单以收件者当前选择为准。

## 几何与判定口径（与题面逐条对应）

- 每原段按 `t=j/24, j=0..23` 采样，4 段共 96 站；站 `i` = 段 `floor(i/24)`、局部 `j=i%24`，按文档段序，不循环挪站；保留实例、矩阵与四段 lineage。
- `P_i = (变换后的 xy, heights[i])`，单位 mm；`d_i=|P_{i+1}-P_i|`，`T_i=normalize(P_{i+1}-P_{i-1})`（循环）。
- 站 0 宽轴固定为 `U0 = normalize(Z-(Z·T0)T0)`；先以 `T_i→T_{i+1}` 最短旋转把 U0 传满 96 段（含 95→0），实测本样接缝误差 **δ ≈ −0.9020185511 rad（−51.6819°）**，作为「首笔真实接缝」存入实体与证据，绝不显示未参与实体的余角。
- 附加 roll 定义：最小传递后的 U 与实际 U_{i+1} 绕 `T_{i+1}` 的有符号最短夹角 θ_i，率 `|θ_i|/d_i`；合规判据 `max_i 率 ≤ max_roll + 1e-9`，含接头段。
- **自动采用件 A**（`adopted-low-roll`）：把闭合补偿 −δ 按段长比例分配，96 段等率，实测最大率 **0.084805715 /mm ≤ 0.10**（minimax 下界 `|δ|/L`，L≈10.6363）。站 37 处材料相对槽宽向偏 −3.89°，真实截线厚向最大坐标 **0.00742458 > 半净厚 0.005** → 制造合规但**厚度受挡、不可安装**（宽向 0.079951 ≤ 0.081）。
- **真实对照件 B**（`contrast-slot-fit`）：在同一硬限内，令站 37 的 U 对齐槽宽向（累计角 γ≈0.2824646 rad），前 37 段按长分配 γ、后 59 段按长分配剩余 `−δ−γ`；实测最大率 **0.095246927 /mm ≤ 0.10**（高于 A），站 37 截线 `max|w|=0.080≤0.081`、`max|h|=0.002=thickness/2≤0.005` → **可入槽**。
- 实体四角顺序与 768 三角严格按题面公式；每件恰 384 个三有限数顶点、768 面；1152 条无向边（含对角线）均两次反向；无零面积面；有向体积为正（A≈0.0072456，B≈0.0072460 mm³）；并额外校验**同角色角点纵向环接边**（抓正反面错接/半扭接头）。宽厚、法平面、正反面与 96 段 roll 全部从实际角点恢复后重算，不信上游缓存。
- 槽框：中心 `P_37`、法向 `T_37`，宽向 `W=normalize(up−(up·T)T)`，厚向 `H=T×W`。剖切用最终实体真实三角与平面求交：`|sd|≤1e-10` 记 0，非正→严格正边求交，去零长段/重复无向线，邻域半径 `max(slot.width,0.2)=0.2`；本样两件都得到 **4 条真实边 / 4 交点**，逐点按半净宽/半净厚（容差 1e-9）判定。
- 制造状态与安装状态在 UI、收件页、报告中分离展示；受挡件不叫安装成功，合规受挡件 A 始终保留可下载。无合格构造时明确报错并保留上一实际件、画布与字节，不改限、不清空。

## 坏件与改单复查（均有自动化与浏览器证据）

- `evidence/bad-uncompensated-seam.entity.json`：β=0 未补偿却拓扑强闭环，段 95 承担整笔 δ，恢复最大 roll 率 ≈ **8.828 /mm** → 收件页拒绝，且画布保留上一可入槽件 B（像素校验和不变）。
- `evidence/bad-frontback-seam-swap.entity.json`：把 95→0 接头的环 0 角点角色交叉 +2（正反面错接）→ 流形/体积/角点对应关系校验拒绝。
- `workorders/workorder-gap-003.json`（槽净厚 0.003）：原可入槽 B 的 `max|h|=0.002 > 0.0015` → 改当前槽后被挡。
- `workorders/workorder-heights-reshaped.json`（高度重塑）：旧 A/B 环心与新导线偏差 >1e-9 → 旧实体被拒、不能冒充新导线；用该单重新构造则几何与实体 PNG 均改变（E2E 像素哈希不同）。
- `workorders/workorder-tight-roll.json`（max_roll=0.05）：A/B 均超限 → 提示无合格构造并保留旧画布。

## 目录

- `src/ribbon/geometry.mjs`：向量/采样/接缝审计/槽框架/两套设计/实体与网格校验/角点恢复/roll/三角剖切/独立复核（纯逻辑，Node 与浏览器共用）。
- `src/ribbon/package.mjs`：从工程文本+工单构造实体文档、坏件、bundle、确定性序列化。
- `src/ribbon/render.mjs`：原生 Canvas 实体 3D 渲染（正反面双色、接头/槽框/图例）与等毫米尺度槽截面图（含厚度放大图与逐点结论）。
- `src/ribbon/ui.mjs`：首页面板控制器；`src/ribbon/receiver.mjs`：独立收件页控制器。
- `ribbon.html` / `ribbon.css`：独立收件页与带材样式（含 390px 响应式）；`index.html` 增加面板与脚本，`src/app.mjs` 仅增加只读工程导出桥与 Apply matrix 后 Fit。
- `test/ribbon-workshop.test.mjs`：11 个 TAP 测试。
- `scripts/make-evidence.mjs`、`scripts/e2e_check.py`：证据生成与 37 项浏览器 E2E。
- `workorders/`：题给本样工单与改单；`evidence/`：真实工程、两件实体、bundle、坏件、校验摘要、E2E 下载字节、截图与 `e2e-report.json`。
