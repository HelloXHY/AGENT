const state = {
  agents: [],
  projects: [],
  currentProject: null,
  selectedFile: null
};

const $ = (id) => document.getElementById(id);

const ideaEl = $("idea");
const modeEl = $("mode");
const startBtn = $("startBtn");
const refreshBtn = $("refreshBtn");
const agentList = $("agentList");
const logsEl = $("logs");
const outputsEl = $("outputs");
const filesEl = $("files");
const historyEl = $("history");
const projectMeta = $("projectMeta");

init();

async function init() {
  await loadAgents();
  await loadProjects();
  bindEvents();
}

function bindEvents() {
  startBtn.addEventListener("click", createProject);
  refreshBtn.addEventListener("click", loadProjects);
}

async function loadAgents() {
  const data = await request("/api/agents");
  state.agents = data.agents || [];

  agentList.innerHTML = state.agents.map(agent => `
    <div class="agent-item">
      <span>${escapeHTML(agent.emoji)}</span>
      <div>
        <strong>${escapeHTML(agent.name)}</strong>
        <small>${escapeHTML(agent.role)}</small>
      </div>
    </div>
  `).join("");
}

async function loadProjects() {
  const data = await request("/api/projects");
  state.projects = data.projects || [];
  renderHistory();

  if (!state.currentProject && state.projects.length) {
    showProject(state.projects[0]);
  }
}

async function createProject() {
  const idea = ideaEl.value.trim();
  const mode = modeEl.value;

  if (idea.length < 8) {
    alert("请至少输入 8 个字的项目想法。");
    return;
  }

  setLoading(true);
  logsEl.textContent = "Agent 团队启动中，请稍等...\n";
  logsEl.classList.remove("empty");

  try {
    const data = await request("/api/projects", {
      method: "POST",
      body: JSON.stringify({ idea, mode })
    });

    state.currentProject = data.project;
    await loadProjects();
    showProject(data.project);
  } catch (err) {
    alert(err.message);
    logsEl.textContent += "\n生成失败：" + err.message;
  } finally {
    setLoading(false);
  }
}

function showProject(project) {
  state.currentProject = project;
  const fileNames = Object.keys(project.files || {});
  state.selectedFile = fileNames[0] || null;

  projectMeta.textContent = `${project.title} · ${project.status} · ${formatTime(project.createdAt)}`;

  renderLogs(project);
  renderOutputs(project);
  renderFiles(project);
}

function renderLogs(project) {
  if (!project.logs || !project.logs.length) {
    logsEl.textContent = "暂无日志";
    logsEl.classList.add("empty");
    return;
  }

  logsEl.classList.remove("empty");
  logsEl.textContent = project.logs
    .map(log => `[${formatTime(log.time)}] ${log.message}`)
    .join("\n");
}

function renderOutputs(project) {
  const outputs = Object.values(project.outputs || {});
  if (!outputs.length) {
    outputsEl.innerHTML = "";
    return;
  }

  outputsEl.innerHTML = outputs.map((item, index) => `
    <details class="output" ${index === 0 ? "open" : ""}>
      <summary>${escapeHTML(item.emoji)} ${escapeHTML(item.agentName)}</summary>
      <div class="output-content">${escapeHTML(item.content)}</div>
    </details>
  `).join("");
}

function renderFiles(project) {
  const files = project.files || {};
  const names = Object.keys(files);

  if (!names.length) {
    filesEl.innerHTML = "";
    return;
  }

  if (!state.selectedFile || !files[state.selectedFile]) {
    state.selectedFile = names[0];
  }

  filesEl.innerHTML = `
    <h2>生成的代码文件</h2>
    <div class="file-tabs">
      ${names.map(name => `
        <button class="file-tab" data-file="${escapeAttr(name)}">${escapeHTML(name)}</button>
      `).join("")}
    </div>

    <div class="file-actions">
      <button class="ghost" id="copyBtn">复制当前文件</button>
      <button class="ghost" id="exportBtn">导出到服务器目录</button>
    </div>

    <div class="file-view">
      <pre><code>${escapeHTML(files[state.selectedFile] || "")}</code></pre>
    </div>
  `;

  filesEl.querySelectorAll("[data-file]").forEach(btn => {
    btn.addEventListener("click", () => {
      state.selectedFile = btn.dataset.file;
      renderFiles(project);
    });
  });

  $("copyBtn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(files[state.selectedFile] || "");
    alert("已复制当前文件。");
  });

  $("exportBtn").addEventListener("click", async () => {
    const data = await request(`/api/projects/${project.id}/export`, {
      method: "POST"
    });
    alert(data.message + "\n" + data.path);
  });
}

function renderHistory() {
  if (!state.projects.length) {
    historyEl.innerHTML = `<p class="hint">暂无历史项目。</p>`;
    return;
  }

  historyEl.innerHTML = state.projects.map(project => `
    <div class="history-item">
      <div>
        <strong>${escapeHTML(project.title)}</strong>
        <p>${escapeHTML(project.idea.slice(0, 80))}${project.idea.length > 80 ? "..." : ""}</p>
        <p>${escapeHTML(project.status)} · ${formatTime(project.createdAt)}</p>
      </div>
      <div class="history-actions">
        <button class="ghost" data-open="${escapeAttr(project.id)}">查看</button>
        <button class="danger" data-delete="${escapeAttr(project.id)}">删除</button>
      </div>
    </div>
  `).join("");

  historyEl.querySelectorAll("[data-open]").forEach(btn => {
    btn.addEventListener("click", () => {
      const project = state.projects.find(p => p.id === btn.dataset.open);
      if (project) showProject(project);
    });
  });

  historyEl.querySelectorAll("[data-delete]").forEach(btn => {
    btn.addEventListener("click", async () => {
      if (!confirm("确定删除这个项目吗？")) return;
      await request(`/api/projects/${btn.dataset.delete}`, { method: "DELETE" });
      if (state.currentProject?.id === btn.dataset.delete) {
        state.currentProject = null;
        projectMeta.textContent = "还没有生成项目。";
        logsEl.textContent = "运行日志会显示在这里。";
        logsEl.classList.add("empty");
        outputsEl.innerHTML = "";
        filesEl.innerHTML = "";
      }
      await loadProjects();
    });
  });
}

async function request(url, options = {}) {
  const resp = await fetch(url, {
    headers: {
      "Content-Type": "application/json"
    },
    ...options
  });

  const data = await resp.json().catch(() => ({}));

  if (!resp.ok) {
    throw new Error(data.error || "请求失败");
  }

  return data;
}

function setLoading(loading) {
  startBtn.disabled = loading;
  startBtn.textContent = loading ? "Agent 正在协作..." : "启动 Agent 团队";
}

function formatTime(time) {
  if (!time) return "";
  return new Date(time).toLocaleString();
}

function escapeHTML(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeAttr(value) {
  return escapeHTML(value).replaceAll("`", "&#096;");
}
