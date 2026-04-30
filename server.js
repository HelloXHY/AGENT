require("dotenv").config();

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT || 3000);

const DATA_DIR = path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "text.json");
const PUBLIC_DIR = path.join(__dirname, "public");

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.static(PUBLIC_DIR));

ensureDataFile();

const AGENTS = [
  {
    id: "pm",
    name: "产品经理 Agent",
    emoji: "🧭",
    role: "把用户想法拆成清晰需求、用户故事、功能优先级、验收标准。"
  },
  {
    id: "architect",
    name: "架构师 Agent",
    emoji: "🏗️",
    role: "设计技术架构、模块边界、数据结构、API、开发计划。"
  },
  {
    id: "designer",
    name: "UI/UX Agent",
    emoji: "🎨",
    role: "设计页面结构、交互流程、视觉风格、可用性细节。"
  },
  {
    id: "frontend",
    name: "前端开发 Agent",
    emoji: "💻",
    role: "生成前端页面代码、组件结构、状态逻辑、交互行为。"
  },
  {
    id: "backend",
    name: "后端开发 Agent",
    emoji: "🛠️",
    role: "生成后端接口、数据存储、权限逻辑、服务端代码。"
  },
  {
    id: "tester",
    name: "测试 Agent",
    emoji: "🧪",
    role: "检查需求覆盖、测试用例、风险点、缺陷修复建议。"
  }
];

app.get("/api/agents", (req, res) => {
  res.json({ agents: AGENTS });
});

app.get("/api/projects", (req, res) => {
  const db = readDB();
  res.json({ projects: db.projects.sort((a, b) => b.createdAt - a.createdAt) });
});

app.get("/api/projects/:id", (req, res) => {
  const db = readDB();
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: "项目不存在" });
  res.json({ project });
});

app.post("/api/projects", async (req, res) => {
  try {
    const { idea, mode } = req.body || {};

    if (!idea || typeof idea !== "string" || idea.trim().length < 8) {
      return res.status(400).json({ error: "请输入至少 8 个字的项目想法。" });
    }

    const project = {
      id: createId(),
      idea: idea.trim(),
      mode: mode === "real" ? "real" : "auto",
      title: makeTitle(idea),
      createdAt: Date.now(),
      status: "running",
      logs: [],
      outputs: {},
      files: {}
    };

    const db = readDB();
    db.projects.push(project);
    writeDB(db);

    await runProject(project.id);

    const fresh = readDB().projects.find(p => p.id === project.id);
    res.json({ project: fresh });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || "生成失败" });
  }
});

app.delete("/api/projects/:id", (req, res) => {
  const db = readDB();
  const before = db.projects.length;
  db.projects = db.projects.filter(p => p.id !== req.params.id);
  writeDB(db);
  res.json({ ok: before !== db.projects.length });
});

app.post("/api/projects/:id/export", (req, res) => {
  const db = readDB();
  const project = db.projects.find(p => p.id === req.params.id);
  if (!project) return res.status(404).json({ error: "项目不存在" });

  const exportDir = path.join(__dirname, "exports");
  fs.mkdirSync(exportDir, { recursive: true });

  const safeName = project.title.replace(/[^\w\u4e00-\u9fa5-]/g, "_").slice(0, 40);
  const dir = path.join(exportDir, `${safeName}_${project.id}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });

  for (const [name, content] of Object.entries(project.files || {})) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf-8");
  }

  fs.writeFileSync(
    path.join(dir, "PROJECT_REPORT.md"),
    buildMarkdownReport(project),
    "utf-8"
  );

  res.json({
    ok: true,
    message: "已导出到服务器 exports 目录",
    path: dir
  });
});

async function runProject(projectId) {
  let project = getProject(projectId);
  const context = [];

  for (const agent of AGENTS) {
    addLog(projectId, `${agent.emoji} ${agent.name} 开始工作：${agent.role}`);

    const prompt = buildAgentPrompt(agent, project.idea, context);
    let output;

    if (shouldUseRealModel(project.mode)) {
      output = await callOpenAICompatible(prompt);
    } else {
      output = localAgentOutput(agent.id, project.idea, context);
    }

    context.push({
      agent: agent.name,
      output
    });

    updateProject(projectId, p => {
      p.outputs[agent.id] = {
        agentName: agent.name,
        emoji: agent.emoji,
        role: agent.role,
        content: output,
        createdAt: Date.now()
      };
    });

    addLog(projectId, `${agent.emoji} ${agent.name} 已完成。`);
  }

  project = getProject(projectId);
  const files = buildGeneratedFiles(project.idea, project.outputs);

  updateProject(projectId, p => {
    p.files = files;
    p.status = "done";
    p.finishedAt = Date.now();
  });

  addLog(projectId, "✅ 所有 Agent 协作完成，已生成代码文件。");
}

function shouldUseRealModel(mode) {
  return mode === "real" && Boolean(process.env.OPENAI_API_KEY);
}

async function callOpenAICompatible(prompt) {
  const baseURL = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const url = `${baseURL.replace(/\/$/, "")}/chat/completions`;

  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${process.env.OPENAI_API_KEY}`
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content: "你是一个严谨的软件开发多 Agent 系统。请用中文输出，结构清晰，可落地，不要空话。"
        },
        {
          role: "user",
          content: prompt
        }
      ],
      temperature: 0.4
    })
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`模型接口错误：${resp.status} ${text}`);
  }

  const data = await resp.json();
  return data.choices?.[0]?.message?.content || "模型没有返回内容。";
}

function buildAgentPrompt(agent, idea, context) {
  return `
项目想法：
${idea}

你当前身份：
${agent.name}

你的职责：
${agent.role}

前面 Agent 的输出：
${context.map(item => `## ${item.agent}\n${item.output}`).join("\n\n") || "暂无"}

请输出你的完整工作结果，要求：
1. 具体，可执行。
2. 不要只讲概念。
3. 包含清单、步骤、风险或代码建议。
4. 使用 Markdown。
`;
}

function localAgentOutput(agentId, idea) {
  const title = makeTitle(idea);

  const outputs = {
    pm: `# 需求拆解：${title}

## 项目目标
把用户的一句话想法自动转化为可执行的软件项目方案，并由多个 Agent 协作完成需求、设计、开发和测试。

## 核心用户
- 独立开发者
- 小团队项目负责人
- 想快速验证 Demo 的产品人员
- 编程学习者

## 核心功能
1. 输入项目想法。
2. 自动生成需求文档。
3. 自动拆分任务。
4. 多 Agent 按角色协作。
5. 自动生成前端、后端、测试方案。
6. 支持保存历史项目。
7. 支持导出生成代码。

## 用户故事
- 作为用户，我希望输入一个想法后，系统自动给我生成完整开发计划。
- 作为开发者，我希望系统能直接生成可运行代码。
- 作为项目负责人，我希望看到每个 Agent 的工作结果和日志。

## 验收标准
- 输入项目想法后可以生成项目报告。
- 至少有 5 个 Agent 参与协作。
- 生成结果包含需求、架构、UI、前端、后端、测试。
- 所有项目保存在本地 JSON 文件中。
`,

    architect: `# 技术架构

## 架构模式
采用轻量级前后端分离架构：

- 前端：HTML + CSS + JavaScript
- 后端：Node.js + Express
- 存储：本地 JSON 文件
- Agent 编排：服务端顺序编排
- 模型调用：可选 OpenAI 兼容接口

## 数据结构
\`\`\`json
{
  "id": "项目ID",
  "title": "项目标题",
  "idea": "原始想法",
  "status": "running | done",
  "logs": [],
  "outputs": {},
  "files": {},
  "createdAt": 0
}
\`\`\`

## API 设计
- GET /api/agents 获取 Agent 列表
- GET /api/projects 获取历史项目
- GET /api/projects/:id 获取项目详情
- POST /api/projects 创建并运行项目
- DELETE /api/projects/:id 删除项目
- POST /api/projects/:id/export 导出项目代码

## 模块划分
1. Agent 注册表
2. Agent Prompt 构建器
3. 编排器 Orchestrator
4. 文件生成器
5. 本地数据库
6. Web 控制台
`,

    designer: `# UI/UX 设计方案

## 页面结构
1. 顶部品牌区：展示产品名称和一句话说明。
2. 左侧输入区：输入项目想法、选择运行模式、开始生成。
3. 右侧 Agent 区：展示 Agent 角色卡片。
4. 中部结果区：展示每个 Agent 的输出。
5. 底部代码区：查看生成的文件。

## 视觉风格
- 深色科技风
- 玻璃拟态卡片
- 高亮渐变按钮
- Agent 角色使用 emoji 提升辨识度

## 交互流程
1. 用户输入想法。
2. 点击“启动 Agent 团队”。
3. 页面显示 loading。
4. 返回后展示 Agent 输出、日志和代码。
5. 用户可复制代码或导出。
`,

    frontend: `# 前端开发方案

## 页面功能
- 输入项目想法
- 选择本地模拟或真实模型
- 发起生成请求
- 展示 Agent 输出
- 展示运行日志
- 展示代码文件
- 支持复制代码
- 支持删除历史项目

## 状态设计
- agents：Agent 列表
- projects：历史项目
- currentProject：当前项目
- loading：是否正在生成
- selectedFile：当前查看的代码文件

## 关键交互
- submitIdea()
- renderProject()
- renderOutputs()
- renderFiles()
- copyCode()
`,

    backend: `# 后端开发方案

## 后端职责
1. 提供静态网页。
2. 管理项目数据。
3. 编排多个 Agent。
4. 可选调用真实大模型。
5. 生成代码文件。
6. 保存到本地 JSON。

## 安全建议
- 生产环境不要把 API Key 写在前端。
- 增加用户登录和权限控制。
- 限制单次输入长度。
- 增加请求频率限制。
- 对模型输出进行文件路径白名单校验。

## 可扩展方向
- 改为队列异步执行。
- 增加 WebSocket 实时日志。
- 接入 GitHub 自动提交 PR。
- 接入 Docker 沙箱自动运行测试。
`,

    tester: `# 测试与风险检查

## 功能测试
- 输入为空时是否阻止提交。
- 输入正常项目想法后是否生成完整结果。
- 历史项目是否能加载。
- 删除项目是否生效。
- 代码文件是否能正常展示。
- 导出接口是否可用。

## 风险点
1. 模型输出可能不稳定。
2. 本地 JSON 并发写入有风险。
3. 大项目生成内容过长。
4. 当前 MVP 没有登录权限。
5. 没有真正执行生成代码的自动测试。

## 下一步建议
- 增加任务队列。
- 增加实时日志。
- 增加沙箱运行。
- 增加 Git 集成。
- 增加插件系统。
`
  };

  return outputs[agentId] || "暂无输出。";
}

function buildGeneratedFiles(idea, outputs) {
  const safeIdea = JSON.stringify(idea);

  return {
    "generated-app/index.html": `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>生成项目 Demo</title>
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
  <main class="app">
    <section class="hero">
      <p class="badge">AI Generated Demo</p>
      <h1>由多 Agent 生成的项目 Demo</h1>
      <p id="idea"></p>
      <button id="runBtn">模拟运行项目</button>
    </section>

    <section class="panel">
      <h2>功能模块</h2>
      <div id="features" class="grid"></div>
    </section>

    <section class="panel">
      <h2>运行日志</h2>
      <pre id="logs">等待启动...</pre>
    </section>
  </main>

  <script src="./app.js"></script>
</body>
</html>
`,

    "generated-app/style.css": `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: Arial, "Microsoft YaHei", sans-serif;
  background: radial-gradient(circle at top, #25304f, #070913 60%);
  color: #f5f7fb;
  min-height: 100vh;
}

.app {
  width: min(1080px, calc(100% - 32px));
  margin: 0 auto;
  padding: 48px 0;
}

.hero,
.panel {
  border: 1px solid rgba(255,255,255,.12);
  background: rgba(255,255,255,.08);
  backdrop-filter: blur(18px);
  border-radius: 24px;
  padding: 28px;
  box-shadow: 0 24px 80px rgba(0,0,0,.25);
  margin-bottom: 24px;
}

.badge {
  display: inline-block;
  padding: 8px 12px;
  border-radius: 999px;
  background: rgba(105, 139, 255, .22);
  color: #b9c7ff;
}

h1 {
  font-size: clamp(32px, 6vw, 64px);
  line-height: 1.05;
  margin: 16px 0;
}

button {
  border: 0;
  border-radius: 16px;
  padding: 14px 20px;
  color: white;
  background: linear-gradient(135deg, #6c7cff, #9c5cff);
  cursor: pointer;
  font-weight: 700;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 16px;
}

.card {
  padding: 18px;
  border-radius: 18px;
  background: rgba(255,255,255,.1);
  border: 1px solid rgba(255,255,255,.1);
}

pre {
  white-space: pre-wrap;
  line-height: 1.7;
  background: #050711;
  padding: 18px;
  border-radius: 18px;
  overflow: auto;
}
`,

    "generated-app/app.js": `const idea = ${safeIdea};

const features = [
  "需求自动拆解",
  "多 Agent 协作",
  "代码自动生成",
  "测试清单生成",
  "项目历史保存",
  "一键导出文件"
];

document.getElementById("idea").textContent = idea;

document.getElementById("features").innerHTML = features.map(item => {
  return \`<div class="card"><h3>\${item}</h3><p>该模块由 AI Agent 自动规划，可继续扩展为真实功能。</p></div>\`;
}).join("");

document.getElementById("runBtn").addEventListener("click", () => {
  const logs = [
    "初始化项目...",
    "产品经理 Agent 正在拆解需求...",
    "架构师 Agent 正在设计模块...",
    "前端 Agent 正在生成页面...",
    "后端 Agent 正在生成接口...",
    "测试 Agent 正在检查风险...",
    "Demo 运行完成。"
  ];

  let i = 0;
  const box = document.getElementById("logs");
  box.textContent = "";

  const timer = setInterval(() => {
    box.textContent += logs[i] + "\\n";
    i++;
    if (i >= logs.length) clearInterval(timer);
  }, 450);
});
`,

    "generated-app/server.js": `const express = require("express");
const app = express();

app.use(express.json());
app.use(express.static(__dirname));

app.get("/api/health", (req, res) => {
  res.json({ ok: true, app: "generated-demo" });
});

app.listen(3001, () => {
  console.log("Generated demo running at http://localhost:3001");
});
`,

    "generated-app/package.json": `{
  "name": "generated-demo",
  "version": "1.0.0",
  "main": "server.js",
  "scripts": {
    "start": "node server.js"
  },
  "dependencies": {
    "express": "^4.18.3"
  }
}
`,

    "AGENT_REPORT.md": buildStaticReport(idea, outputs)
  };
}

function buildStaticReport(idea, outputs) {
  return `# Agent 生成报告

## 原始想法

${idea}

## Agent 输出

${Object.values(outputs || {}).map(item => `### ${item.emoji || ""} ${item.agentName || ""}\n\n${item.content || ""}`).join("\n\n")}
`;
}

function buildMarkdownReport(project) {
  return `# ${project.title}

## 原始想法

${project.idea}

## 运行日志

${(project.logs || []).map(log => `- ${new Date(log.time).toLocaleString()} ${log.message}`).join("\n")}

## Agent 输出

${Object.values(project.outputs || {}).map(item => `### ${item.emoji} ${item.agentName}\n\n${item.content}`).join("\n\n")}
`;
}

function ensureDataFile() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });

  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ projects: [] }, null, 2), "utf-8");
  }
}

function readDB() {
  ensureDataFile();
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"));
  } catch {
    return { projects: [] };
  }
}

function writeDB(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2), "utf-8");
}

function getProject(id) {
  const project = readDB().projects.find(p => p.id === id);
  if (!project) throw new Error("项目不存在");
  return project;
}

function updateProject(id, updater) {
  const db = readDB();
  const project = db.projects.find(p => p.id === id);
  if (!project) throw new Error("项目不存在");
  updater(project);
  writeDB(db);
}

function addLog(id, message) {
  updateProject(id, p => {
    p.logs.push({ time: Date.now(), message });
  });
}

function createId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function makeTitle(idea) {
  const cleaned = idea.replace(/\s+/g, "").slice(0, 18);
  return cleaned || "AI项目";
}

app.listen(PORT, () => {
  console.log(`AI Multi-Agent Dev running at http://localhost:${PORT}`);
});
