# PdfMind (MuleRun PDF Assistant)

[![Try it on MuleRun](https://img.shields.io/badge/Try%20it-MuleRun-blue)](https://mulerun.com/@Aichimp/pdf)
[![Become a Creator](https://img.shields.io/badge/Become%20a-MuleRun%20Creator-orange)](https://mulerun.com/creator/invitation/D5TOZF1TTQ9MSU)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

PdfMind 是一个基于 MuleRun 平台的智能 PDF 助手应用。它允许用户上传 PDF 文档，并利用先进的 AI 模型（如 Gemini 2.5 Flash）进行文档问答、摘要生成、表格提取和截图分析。

## 核心功能

1.  **智能文档问答 (Q&A)**

    - 上传 PDF 文档（支持扫描件）。
    - 基于文档内容进行多轮对话。
    - 支持“严谨 (Professional)”和“简单 (Simple)”两种回答风格。
    - **AI 上下文记忆 (Context Memory)**：利用 Qwen 模型（通过 MuleRun 调用）生成文档的结构化记忆，大幅减少 Token 消耗并提高回答准确性。
    - **LaTeX 公式渲染**：完美支持数学公式的解析与显示。

2.  **截图提问 (Screenshot Question)**

    - 在左侧预览区框选任意区域（如复杂的图表、公式）。
    - AI 结合截图和文档上下文进行精准解答。

3.  **智能表格提取 (Table Extraction)**

    - 自动识别并提取文档中的表格数据。
    - 支持多模态提取（结合视觉和文本信息），处理复杂表头和合并单元格。
    - 提供 JSON 格式预览。

4.  **笔记与导出 (Notes & Export)**
    - 在对话中一键将有价值的问答添加到笔记。
    - 支持将笔记导出为 Word 文档 (`.docx`)。
    - 导出服务部署在 Google Cloud Run 上，使用 Pandoc 保证高质量格式。

## 技术架构

- **前端**: React + Vite + Tailwind CSS
- **后端**: Cloudflare Pages Functions (Serverless)
- **PDF 处理**: PDF.js (前端渲染), Python/Pandoc (后端导出)
- **AI 模型**:
  - Google Gemini 2.5 Flash (主对话、多模态分析)
  - Qwen (上下文压缩/记忆生成，通过 MuleRun OpenAI 兼容接口调用)
- **部署**:
  - Web 应用: Cloudflare Pages
  - Word 导出服务: Google Cloud Run

## 快速上手

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

复制 `.dev.vars.example` 到 `.dev.vars` 并填入以下关键变量：

```ini
# MuleRun 平台配置
MULERUN_API_KEY=sk-xxxxxxxxxxxx
AGENT_KEY=your-agent-key

# Word 导出服务配置 (Cloud Run)
WORD_FC_URL=https://your-cloud-run-service-url
WORD_FC_BEARER=your-secure-token

# MuleRun 配置 - 用于上下文压缩 (Qwen)
# 无需额外配置，直接使用 MULERUN_API_KEY 调用 OpenAI 兼容接口

# 其他
SESSION_VALIDATION_DISABLED=true # 本地开发时开启
```

### 3. 本地开发

```bash
npm run dev
```

访问 `http://localhost:5173` 即可看到应用。

### 4. 部署

**部署 Web 应用 (Cloudflare Pages):**

```bash
npm run build
npm run pages:deploy
```

**部署 Word 导出服务 (Google Cloud Run):**

请参考 `docs/word-export/README.md` 中的详细指南。

## 目录结构

```
mulerunpdf/
├── apps/
│   └── pdf/                  # 前端 React 应用
│       ├── components/       # UI 组件 (ChatView, DocumentPreview, etc.)
│       ├── services/         # 业务逻辑 (geminiService.ts)
│       └── utils.ts          # 工具函数
├── functions/                # Cloudflare Pages Functions (后端 API)
│   └── api/
│       ├── ai.ts             # AI 接口代理 (Gemini/Qwen)
│       ├── word.ts           # Word 导出接口代理
│       └── session.ts        # 会话管理
├── docs/
│   └── word-export/          # Word 导出服务源码 (Python/Flask)
└── ...
```

## 许可证

MIT
