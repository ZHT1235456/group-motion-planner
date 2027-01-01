# 多智能体分组运动规划

[![Version](https://img.shields.io/badge/version-1.8.0-1B365D)](https://github.com/ZHT1235456/group-motion-planner/releases)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0F766E)](https://github.com/ZHT1235456/group-motion-planner/releases)
[![Stack](https://img.shields.io/badge/stack-Three.js%20%7C%20TypeScript%20%7C%20Rust%2FWasm%20%7C%20Tauri%202-475569)](#本地开发与构建)

面向有限感知与通信半径约束的多智能体分组运动规划三维实时仿真软件（Windows x64 桌面应用）。软件使用 Three.js 与 TypeScript 负责三维场景渲染与交互，使用 Rust 编译的 WebAssembly 模块在独立工作线程中执行路径规划、动力学推演、局部临时组协商与高阶控制障碍函数（HOCBF / DCBF）安全核验，并通过 Tauri 2 打包为独立可执行程序。

## 文档与下载

- **项目仓库**：<https://github.com/ZHT1235456/group-motion-planner>
- **发布版下载（Releases）**：<https://github.com/ZHT1235456/group-motion-planner/releases>
- **中文技术文档（LaTeX / PDF）**：[多智能体分组运动规划.pdf](docs/多智能体分组运动规划.pdf)（源码：[docs/多智能体分组运动规划.tex](docs/多智能体分组运动规划.tex)）
- **用户使用说明**：[docs/使用说明.md](docs/使用说明.md)
- **v1.8.0 规划器对照与基准测试**：[docs/1.8.0-规划器对照.md](docs/1.8.0-规划器对照.md)
- **理论证明稿（1.5.0）**：[docs/局部重规划的控制障碍函数与安全交接.pdf](docs/局部重规划的控制障碍函数与安全交接.pdf)
- **第三方许可声明**：[docs/THIRD-PARTY-NOTICES.txt](docs/THIRD-PARTY-NOTICES.txt)

## 运行方式

在 [Releases](https://github.com/ZHT1235456/group-motion-planner/releases) 页面下载 `多智能体分组运动规划-1.8.0.exe`，双击即可离线运行，无需安装与联网（依赖 Windows 内置 WebView2 Runtime）。

- 全队所有智能体于仿真零时刻从静止同步起步，无冲突时沿各自路径独立行进。
- 按 **1 / 2 / 3** 切换场景（乡村公路 / 近海礁群 / 丛林穿梭）；按 **S** 调整交会模式（连续交会 / 单点交汇）、编组数量（4 至 20）与通信半径（14 / 18 / 22 米）。
- 按 **G** 查看每次分组协商的触发时刻、参与成员、转发跳数、屏障余量与放行次序；按 **F / V** 切换跟随或俯视视角；按 **Space / R** 暂停或重置；按 **H** 锁定纯场景画面。

## 分场景运行过程预览

![1.7.5 及以上版本开场动画实录](docs/images/00-opening-1.7.5.webp)

### 参数设置与三类载具近景

| 在线仿真设置面板 | 无人车近景（二阶 HOCBF） | 无人船近景（三自由度） | 四旋翼近景（三阶 HOCBF） |
| :---: | :---: | :---: | :---: |
| ![仿真设置](docs/images/ui-settings-new.jpg) | ![无人车近景](docs/images/road-hero.jpg) | ![无人船近景](docs/images/sea-hero.jpg) | ![四旋翼近景](docs/images/forest-hero.jpg) |

### 场景一：乡村公路（非完整无人车）

| t = 1.2 s 同步起步 | t = 3.6 s 西侧路口 01/02 减速 | t = 5.0 s 第 1 轮协同通行 |
| :---: | :---: | :---: |
| ![乡村公路起步](docs/images/road-p1-start.jpg) | ![乡村公路西侧减速](docs/images/road-p1b-brake.jpg) | ![乡村公路西侧通行](docs/images/road-p2-west.jpg) |

| t = 16.0 s 中部路口与交互记录 | t = 28.0 s 东侧路口第 3 轮通过 | 20 车单点交汇（t = 8.6 s） |
| :---: | :---: | :---: |
| ![乡村公路中部路口](docs/images/road-p3-mid.jpg) | ![乡村公路东侧路口](docs/images/road-p4-east.jpg) | ![乡村公路20车单点交汇](docs/images/road-p5-single20.jpg) |

### 场景二：近海礁群（三自由度无人船）

| t = 1.5 s 全队绕礁启航 | t = 4.2 s 西侧航道 01/02 减速 | t = 15.5 s 中部航道与交互记录 |
| :---: | :---: | :---: |
| ![近海礁群启航](docs/images/sea-p1-start.jpg) | ![近海礁群西侧减速](docs/images/sea-p1b-brake.jpg) | ![近海礁群中部航道](docs/images/sea-p3-mid.jpg) |

| t = 20.0 s 跟随 01 号绕礁航行 | t = 29.0 s 第 3 轮通过驶向终点 | 20 艘船 4 组并行（t = 5.9 s） |
| :---: | :---: | :---: |
| ![近海礁群跟随视角](docs/images/sea-p3b-follow.jpg) | ![近海礁群后段放行](docs/images/sea-p4-release.jpg) | ![近海礁群20船并行](docs/images/sea-p2-multi20.jpg) |

### 场景三：丛林穿梭（三维四旋翼无人机）

| t = 1.5 s 不同高度林间起飞 | t = 3.5 s 西侧林区 01/02 减速 | t = 5.2 s 第 1 轮放行与记录 |
| :---: | :---: | :---: |
| ![丛林穿梭起飞](docs/images/forest-p1-start.jpg) | ![丛林穿梭西侧减速](docs/images/forest-p1b-brake.jpg) | ![丛林穿梭第1轮协商](docs/images/forest-p2-negotiate.jpg) |

| t = 14.0 s 跟随 01 号减速避让 | t = 26.5 s 完成 3 轮自主穿林 | 20 机单点交汇（t = 8.5 s） |
| :---: | :---: | :---: |
| ![丛林穿梭跟随视角](docs/images/forest-p3-follow.jpg) | ![丛林穿梭后段放行](docs/images/forest-p4-release.jpg) | ![丛林穿梭20机单点交汇](docs/images/forest-p5-single20.jpg) |

### 复杂工况安全交接记录

| 三阶 HOCBF 屏障与放行筛选 | 20 车制动中接入与计划接替 | 14 车多跳状态交换与确认 | 20 机放行前停车能力复核 |
| :---: | :---: | :---: | :---: |
| ![三阶屏障筛选](docs/images/23-hocbf-3rd-order.png) | ![制动中接入](docs/images/24-braking-join.png) | ![多跳确认](docs/images/25-six-hop-confirm.png) | ![停车能力复核](docs/images/26-stop-check.png) |

## 算法机制与分平台动力学

程序在单进程内按统一物理时钟（步长 $h = 0.05\,\text{s}$，决策周期 $\Delta = 0.10\,\text{s}$）仿真受局部感知与通信约束的分组调度过程，并非多节点并行部署的分布式系统。

1. **按需分组与稳定连通子图**：在当前通信图的连通分量内预测近期冲突、逼近协商区的临时接入及短时屏障预警；仅保留从触发时刻到最迟停稳时刻始终连通的通信边构成临时组，保证停稳及协商期间组内连通不中断，组外成员继续自主运动。
2. **二/三阶 HOCBF 与 DCBF 核验**：沿步初单位中心连线方向 $n$ 定义分离余量 $b(t) = n^\top(p_i(t)-p_j(t)) - (r_i+r_j+0.05)$。无人车与无人船采用二阶 HOCBF，四旋翼采用三阶 HOCBF；在增益 $\lambda = 12\,\text{s}^{-1}$ 下，单步端点需满足离散屏障条件 $b_{\text{end}} \ge e^{-0.6} b_{\text{start}} \approx 0.548812\, b_{\text{start}}$。
3. **联合制动、停稳重算与多跳确认**：停车通知按每跳 $0.05\,\text{s}$ 转发，未达时沿用原控制指令；全组停稳后逐跳汇总实际停稳状态，利用相对时差跨步与不可行区间剪枝搜索放行时序，并复核后续决策点的再停车能力，全组逐跳确认后分批通行。
4. **平台动力学上限**：

| 平台 | 动力学模型 | 包络半径 | 速度上限 | 控制量与状态上限 |
| --- | --- | ---: | ---: | --- |
| 无人车（UGV） | 非完整前向车辆模型 | 2.12 m（圆盘） | 3.70 m/s | 纵向加速度 $\le 2.30\,\text{m/s}^2$，航向角速度 $\le 1.20\,\text{rad/s}$ |
| 无人船（USV） | 纵荡·横荡·艏摇三自由度 | 2.14 m（圆盘） | 3.60 m/s | 对地速率 $\le 4.00\,\text{m/s}$，横荡 $\le 1.60\,\text{m/s}$，艏摇 $\le 1.50\,\text{rad/s}$，归一化推力/力矩 $\le 3.50\,\text{m/s}^2$ / $7.00\,\text{rad/s}^2$ |
| 四旋翼（UAV） | 三维位置·速度·比推力向量 | 1.12 m（球体） | 3.10 m/s | 比推力 $\le 12.30\,\text{m/s}^2$，倾角 $\le 16^\circ$，比推力变化率 $\le 5.00\,\text{m/s}^3$，推力轴转速 $\le 0.65\,\text{rad/s}$ |

## v1.8.0 架构更新与数值验证

1.8.0 将规划器移植至 Rust，并在桌面版中编译为 WebAssembly 模块运行于 WebView2 独立工作线程，Three.js 渲染留在主线程，网页开发预览保留 TypeScript 参考实现以便逐步核对。完整计时与核验数据见 [docs/1.8.0-规划器对照.md](docs/1.8.0-规划器对照.md)。

| 验证项目 | 1.8.0 实测结果 |
| --- | --- |
| 覆盖配置 / 智能体实例 | 306 组内置配置（3 场景 $\times$ 2 模式 $\times$ 4--20 智能体 $\times$ 3 半径），3,672 / 3,672 抵达 |
| Rust Wasm 与 TypeScript 最大位置分量差 | $1.42 \times 10^{-14}\,\text{m}$（覆盖 290,207 个物理时刻、3,578,216 条状态样本） |
| 独立定点数大整数复核区间 | 23,746,967 个成员对区间，零负高阶下界 |
| 最小归一化屏障余量 / 最小连心线净距 | 0.0214 m / 0.4517 m（丛林）；0.1787 m / 0.4556 m（公路）；0.2012 m / 0.5188 m（礁群） |
| 20 智能体桌面规划加速比（WebView2 Worker） | 2.29× -- 3.20×（原生 Rust 单线程整轮加速比 3.32×） |

> **适用范围说明**：仿真假定已知静态地图、统一物理时钟及无丢包的理想逐跳通信，未模拟随机通信抖动、感知遮挡、非合作动态障碍或环境随机扰动；数值核验覆盖内置任务集，不保证任意新地图均存在全局最优或可行解。

## 本地开发与构建

环境要求：Windows x64、Node.js 24、npm 11、Rust MSVC（含 `wasm32-unknown-unknown` 目标）、Visual Studio 2022 C++ Build Tools、WebView2 Runtime。

```powershell
# 安装依赖
npm ci

# 启动本地网页预览（http://127.0.0.1:1420/）
npm run dev

# 启动 Tauri 桌面开发窗口
npm run desktop

# 类型检查与前端构建
npm run build

# 构建 Windows 发布版可执行程序
npm run release

# 运行核心数值与动力学回归测试
npm test
```

## 目录结构

```text
.
├── docs/                  # 中文 LaTeX 技术文档、使用说明、1.8.0 对照报告、证明稿与截图
├── public/                # 图标、场景缩略图与 Poly Haven CC0 表面贴图
├── scripts/               # 数值审计、大整数复核、基准测试、界面回归与打包脚本
├── src/
│   ├── simulation/        # 选路、动力学、HOCBF/DCBF 屏障、多跳通信与分组规划器
│   ├── world/             # Three.js 三维场景、载具建模、光照与水面反射
│   └── ui/                # 动力学仪表、北向小地图、交互记录与开场动画
└── src-tauri/             # Tauri 2 桌面壳与 Rust/Wasm 规划内核
```

## 许可与素材说明

地表与岩石贴图来自 [Poly Haven](https://polyhaven.com/license)（CC0 授权）；全部 npm 与 Cargo 第三方依赖的版本及许可文本见 [docs/THIRD-PARTY-NOTICES.txt](docs/THIRD-PARTY-NOTICES.txt)。
