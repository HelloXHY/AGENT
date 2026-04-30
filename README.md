# AI 多角色项目经理 + 自动开发 Agent

这是一个可直接运行的 MVP：输入一个项目想法，系统会让多个 Agent 协作生成：

- 产品经理 Agent：需求拆解、用户故事、验收标准
- 架构师 Agent：技术架构、数据结构、接口
- UI/UX Agent：页面结构、交互方案
- 前端 Agent：生成 `index.html`、`style.css`、`app.js`
- 后端 Agent：生成 `server.js`、API 设计
- 测试 Agent：测试清单、风险点、下一步建议

## 运行

```bash
npm install
npm start
```

打开：

```text
http://localhost:3000
```

## 可选：接入真实大模型

复制 `.env.example` 为 `.env`，填入：

```env
OPENAI_API_KEY=你的key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-4o-mini
```

也可以填任何 OpenAI 兼容接口。

## 文件说明

```text
server.js          后端服务与 Agent 编排
public/index.html  前端页面
public/style.css   页面样式
public/app.js      前端逻辑
data/text.json     本地项目数据
```
