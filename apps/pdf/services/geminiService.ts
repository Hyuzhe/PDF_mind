import type { UploadedFile } from '../types';
import { base64ToText } from '../utils';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.js?url';

// Use local pdf.js worker
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
}

type ChatMessage = {
  id?: string;
  role: 'user' | 'assistant' | 'model';
  text?: string;
  image?: string;
};

type UsageInfo = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};

type ChatResult = {
  text: string;
  usage?: UsageInfo;
  metering?: any;
};

export type ChatStyle = 'rigorous' | 'casual';

const PDF_TEXT_CACHE = new Map<string, string>();
const CONTEXT_MEMORY_CACHE = new Map<string, string>(); // AI-generated structured context
const DEFAULT_RETRY_ATTEMPTS = 3;
const DEFAULT_RETRY_BACKOFF_MS = 800;
const PDF_MAX_PAGES = 50;

// ... (existing code)

export async function streamChatResponse(
  file: UploadedFile,
  history: ChatMessage[],
  _newMessage: string,
  _screenshotBase64?: string,
  style: ChatStyle = 'rigorous',
  onProgress?: (status: string, progress?: number) => void
): Promise<ChatResult> {
  const pdfText = await extractPdfText(file, onProgress);

  onProgress?.('Sending to AI...');
  const messages = buildMessages(file, history, pdfText, style);

  const responseJson = await callMuleRun({
    payload: {
      vendor: 'google',
      model: 'gemini-2.5-flash',
      temperature: style === 'casual' ? 0.7 : 0.2,
      messages,
    },
  });

  onProgress?.('Processing response...');
  const text = readAssistantText(responseJson);
  const usage = normalizeUsage(responseJson) || normalizeUsage(responseJson?.data);
  const metering = responseJson.metering;

  return { text, usage, metering };
}




function getSessionContext() {
  const params = new URLSearchParams(window.location.search);
  // Use a valid UUID for dev/test to pass backend isUuid check
  const sessionId = params.get('sessionId') || '00000000-0000-0000-0000-000000000000';
  const sessionToken = params.get('sessionToken') || 'dev-token';
  return { sessionId, sessionToken };
}

function resolveApiEndpoints(path: string) {
  const endpoints: string[] = [];
  const envBase = (import.meta as any)?.env?.VITE_API_BASE;

  if (typeof envBase === 'string' && envBase.trim().length > 0) {
    endpoints.push(`${envBase.replace(/\/$/, '')}${path}`);
  }

  // Primary: same-origin
  endpoints.push(path);

  // Dev fallback: hit Wrangler directly when Vite proxy/static preview is serving 405s
  if (typeof window !== 'undefined' && import.meta.env?.DEV) {
    const origin = window.location.origin;
    const hasLocalBackend = origin.includes('localhost:8788') || origin.includes('127.0.0.1:8788');
    if (!hasLocalBackend) {
      endpoints.push(`http://localhost:8788${path}`);
    }
  }

  return Array.from(new Set(endpoints));
}

async function callMuleRun(body: any) {
  const { sessionId, sessionToken } = getSessionContext();
  const requestBody = JSON.stringify({
    sessionId,
    sessionToken,
    operation: 'chat',
    ...body,
  });

  const errors: string[] = [];
  for (const endpoint of resolveApiEndpoints('/api/ai')) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      });

      if (resp.ok) {
        return resp.json();
      }

      const errorText = await resp.text().catch(() => '');
      const detail = errorText || `HTTP ${resp.status} ${resp.statusText || ''}`.trim();
      errors.push(`${endpoint}: ${detail}`);

      // For hard failures (non-routing issues), stop retrying
      if (![404, 405].includes(resp.status)) {
        break;
      }
    } catch (error) {
      errors.push(`${endpoint}: ${(error as Error).message}`);
    }
  }

  throw new Error(`MuleRun request failed: ${errors.join(' | ')}`);
}

async function withRetry<T>(
  task: (attempt: number) => Promise<T>,
  attempts = DEFAULT_RETRY_ATTEMPTS,
  baseDelayMs = DEFAULT_RETRY_BACKOFF_MS
) {
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await task(i);
    } catch (error) {
      lastError = error;
      if (i < attempts - 1) {
        const waitMs = baseDelayMs * Math.pow(2, i);
        console.warn(`[withRetry] attempt ${i + 1} failed, retrying in ${waitMs}ms`, error);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  }
  throw lastError;
}

function normalizeUsage(data: any): UsageInfo | undefined {
  if (!data) return undefined;
  const usage = data.usage || data.usageMetadata || data.token_usage || data.usageInfo || {};
  const promptTokens =
    usage.prompt_tokens ??
    usage.promptTokens ??
    usage.input_tokens ??
    usage.inputTokens ??
    usage.prompt_token_count ??
    usage.input_token_count;

  const completionTokens =
    usage.completion_tokens ??
    usage.completionTokens ??
    usage.output_tokens ??
    usage.outputTokens ??
    usage.candidates_token_count ??
    usage.completion_token_count ??
    usage.output_token_count;

  const totalTokens =
    usage.total_tokens ??
    usage.totalTokens ??
    usage.total_token_count ??
    usage.totalTokenCount ??
    (promptTokens || 0) + (completionTokens || 0);

  const resolved: UsageInfo = {};
  if (Number.isFinite(promptTokens)) resolved.promptTokens = Number(promptTokens);
  if (Number.isFinite(completionTokens)) resolved.completionTokens = Number(completionTokens);
  if (Number.isFinite(totalTokens)) resolved.totalTokens = Number(totalTokens);
  return resolved;
}

function detectLanguageFromText(text?: string): 'en' | 'zh' | 'unknown' {
  if (!text) return 'unknown';
  const zhMatch = text.match(/[\u4e00-\u9fff]/g)?.length ?? 0;
  const enMatch = text.match(/[A-Za-z]/g)?.length ?? 0;
  if (zhMatch > 0) return 'zh'; // Prefer Chinese if any Han characters are present (even with English markers)
  if (enMatch > 0) return 'en';
  return 'unknown';
}

function readAssistantText(payload: any): string {
  const choice = payload?.data?.choices?.[0];
  const messageContent = choice?.message?.content ?? payload?.data?.message ?? payload?.data?.output_text;

  const flattenContent = (content: any): string => {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part?.text) return part.text;
          if (part?.content) return flattenContent(part.content);
          return '';
        })
        .filter(Boolean)
        .join('\n');
    }
    if (content && typeof content === 'object') {
      if (content.text) return String(content.text);
      if (content.content) return flattenContent(content.content);
    }
    return '';
  };

  const text = flattenContent(messageContent);
  if (text) return text;

  if (choice?.message?.content === null && typeof choice?.message?.refusal === 'string') {
    return choice.message.refusal;
  }

  if (typeof payload?.data === 'string') return payload.data;
  if (typeof payload?.message === 'string') return payload.message;
  return JSON.stringify(payload?.data ?? payload);
}

function getCacheKey(file: UploadedFile) {
  return `${file.name}|${file.size}|${file.data.slice(0, 32)}`;
}

/**
 * Get the AI-generated context memory for a file (for debugging/display)
 */
export function getContextMemory(file: UploadedFile): string | null {
  const cacheKey = getCacheKey(file);
  return CONTEXT_MEMORY_CACHE.get(cacheKey) || null;
}

/**
 * Pre-extract PDF text and generate AI context memory (for prefetching on upload)
 * This creates a compressed "AI Memory Card" for efficient subsequent chats.
 */
export async function preloadPdfText(
  file: UploadedFile,
  onProgress?: (status: string, progress?: number) => void,
  force = false
): Promise<void> {
  const cacheKey = getCacheKey(file);
  
  // Check if context memory already exists
  if (CONTEXT_MEMORY_CACHE.has(cacheKey) && !force) {
    return;
  }

  // Step 1: Extract raw text
  const pdfText = await extractPdfText(file, onProgress);
  
  // Decision: Text vs Vision
  // If we have good text content, use it! It's faster, cheaper, and more reliable than vision/file-loading.
  const hasSufficientText = pdfText && pdfText.length > 200;

  // Step 2: Generate AI context memory
  onProgress?.('Generating AI memory...', 30);
  
  const compressorPrompt = `# Role: Knowledge Architect

# Task:
Read the document and extract key information into a structured "AI Context Memory".
This memory will be used as the sole knowledge base for answering subsequent questions.

# Output Format (use this exact structure):

## AI_CONTEXT_MEMORY

### 1. Meta Info
- **Topic**: (What is this document about?)
- **Purpose**: (What problem does it solve?)
- **Type**: (Research paper / Manual / Report / etc.)

### 2. Key Glossary
List all important terms, acronyms, and symbols with simple definitions.
Format: "**Term**: definition"

### 3. Logical Structure
Outline the document's main flow or argument.
1. ...
2. ...

### 4. Core Mechanisms
Explain the most complex concepts/formulas in plain language.

### 5. Key Tables & Visuals
- **Crucial**: For important tables, extract the headers and key data rows (do not just describe the table, preserve the data).
- Describe key diagrams or figures.

### 6. Key Data Points
List important numbers, statistics, or findings (especially those embedded in tables).

# Rules:
- Extract FACTS, not opinions
- Be concise but complete
- Include page references where possible [Page X]
- Output in the same language as the document
- **Preserve original sequence numbers** (e.g., 'a.', 'b.' -> do not convert to '1.', '2.')`;

  try {
    onProgress?.('Compressing document...', 50);

    let payload: any;

    if (hasSufficientText) {
       // OPTION A: Standard Text Analysis (Reliable for digital PDFs)
       payload = {
          vendor: 'openai',
          model: 'qwen-flash',
          temperature: 0.2,
          messages: [
            { role: 'system', content: compressorPrompt },
            { role: 'user', content: `Please analyze this document text:\n\n${pdfText}` },
          ],
        };
    } else {
      // OPTION B: Scanned PDF - Use Volcengine Ark (Doubao Vision) for OCR/Extraction
      // This is much better than raw image analysis for full documents.
      
      console.log('Scanned PDF detected. Using Volcengine Ark for extraction...');
      
      // Check if we already have cached text (e.g. from a previous run)
      const cachedText = PDF_TEXT_CACHE.get(cacheKey);
      if (cachedText) {
         console.log('Using cached text from previous Ark extraction.');
         onProgress?.('Using cached document content...', 50);
         
         // Direct hit: Use cached text as memory (since Ark now generates structured memory directly)
         CONTEXT_MEMORY_CACHE.set(cacheKey, cachedText);
         onProgress?.('Memory ready!', 100);
         return;
      } else {
        // Start Ark Workflow
        onProgress?.('Scanned document detected. Uploading to AI engine...', 10);

        try {
          // 1. Upload
        const formData = new FormData();
        const binary = atob(file.data);
        const array = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          array[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([array], { type: file.type });
        formData.append('file', blob, file.name);

        const uploadEndpoint = resolveApiEndpoints('/api/ark/upload')[0];
        const uploadResp = await fetch(uploadEndpoint, { method: 'POST', body: formData });
        
        if (!uploadResp.ok) throw new Error(`Ark upload failed: ${await uploadResp.text()}`);
        const uploadData = await uploadResp.json();
        const fileId = uploadData.id;

        // 2. Poll for status
        onProgress?.('Processing document...', 20);
        let isActive = false;
        for (let i = 0; i < 20; i++) { // Poll for max 40 seconds
          await new Promise(r => setTimeout(r, 2000));
          const statusEndpoint = resolveApiEndpoints(`/api/ark/file/${fileId}`)[0];
          const statusResp = await fetch(statusEndpoint);
          const statusData = await statusResp.json();
          if (statusData.status === 'active' || statusData.status === 'processed') { // 'processed' might be used in some versions
             isActive = true;
             break;
          }
          if (statusData.status === 'error') throw new Error('Ark file processing failed');
        }

        if (!isActive) throw new Error('Ark file processing timeout');

        // 3. Analyze / Extract Text
        onProgress?.('Extracting content...', 40);
        const chatEndpoint = resolveApiEndpoints('/api/ark/chat')[0];
        const chatResp = await fetch(chatEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            fileId,
            prompt: compressorPrompt // Direct instruction to generate structured memory
          })
        });

        if (!chatResp.ok) throw new Error(`Ark analysis failed: ${await chatResp.text()}`);
        const chatData = await chatResp.json();
        console.log('Ark Chat Response:', JSON.stringify(chatData, null, 2)); // Debug log
        
        // Try multiple possible paths for content
        let extractedText = chatData.choices?.[0]?.message?.content || chatData.data?.content || chatData.content;
        
        // Handle Volcengine Ark 'Responses' API structure
        if (!extractedText && chatData.output && Array.isArray(chatData.output)) {
          const messageItem = chatData.output.find((item: any) => item.type === 'message');
          if (messageItem && Array.isArray(messageItem.content)) {
             const textItem = messageItem.content.find((item: any) => item.type === 'output_text');
             extractedText = textItem?.text;
          }
        }

        if (extractedText) {
          console.log('Successfully extracted text via Ark:', extractedText.slice(0, 100) + '...');
          
          // Cache the extracted text (which is now structured memory)
          PDF_TEXT_CACHE.set(cacheKey, extractedText);
          CONTEXT_MEMORY_CACHE.set(cacheKey, extractedText);
          onProgress?.('Memory ready!', 100);
          return; // Done! Skip Qwen-Flash.
        } else {
          throw new Error('No text extracted from Ark response');
        }

      } catch (arkError) {
        console.error('Ark workflow failed, falling back to local images:', arkError);
        // Fallback to local images if Ark fails
        const images = await convertPdfToImages(file, 5);
        if (images.length > 0) {
           const contentParts: any[] = [{ type: 'text', text: compressorPrompt }];
           images.forEach(img => contentParts.push({ type: 'image_url', image_url: { url: img } }));
           payload = {
             vendor: 'google',
             model: 'gemini-2.5-flash',
             temperature: 0.2,
             messages: [{ role: 'user', content: contentParts }]
           };
        } else {
          return;
        }
      }
      }
    }

    // Only proceed to call MuleRun if payload is set (i.e., Text mode or Gemini fallback)
    if (!payload) return;

    const responseJson = await withRetry(
      () => callMuleRun({ payload }),
      DEFAULT_RETRY_ATTEMPTS,
      DEFAULT_RETRY_BACKOFF_MS
    );

    // Extract text from MuleRun response
    const contextMemory = readAssistantText(responseJson);

    if (contextMemory && contextMemory.length > 100) {
      CONTEXT_MEMORY_CACHE.set(cacheKey, contextMemory);
      onProgress?.('Memory ready!', 100);
    } else {
      console.warn('[preloadPdfText] Context memory generation failed');
    }
  } catch (error) {
    console.error('[preloadPdfText] AI compression failed:', error);
  }
}

async function extractPdfText(
  file: UploadedFile,
  onProgress?: (status: string, progress?: number) => void
) {
  const cacheKey = getCacheKey(file);
  if (PDF_TEXT_CACHE.has(cacheKey)) {

    return PDF_TEXT_CACHE.get(cacheKey) || '';
  }

  try {

    onProgress?.('Reading PDF...');

    const binary = atob(file.data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
    const pages = Math.min(pdf.numPages, PDF_MAX_PAGES);
    let text = '';

    // First, try normal text extraction
    onProgress?.('Extracting text...', 0);
    for (let i = 1; i <= pages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item: any) => ('str' in item ? item.str : ''))
        .join(' ')
        .trim();
      if (pageText) {
        text += `\n\n[Page ${i}]\n${pageText}`;
      }
      onProgress?.('Extracting text...', Math.round((i / pages) * 100));
    }

    const finalText = text.trim();


    // Cache and return extracted text
    // For scanned PDFs with little/no extractable text, the LLM will use its vision capability
    // to analyze page images directly when screenshots are provided
    if (finalText) {
      PDF_TEXT_CACHE.set(cacheKey, finalText);
    }
    return finalText;
  } catch (error) {
    console.warn('PDF text extraction failed, fallback to binary', error);
    const fallback = base64ToText(file.data);
    if (fallback) {
      PDF_TEXT_CACHE.set(cacheKey, fallback);
      return fallback;
    }
    return '';
  }
}

function buildMessages(file: UploadedFile, history: ChatMessage[], pdfText?: string, style: ChatStyle = 'rigorous') {
  // Define two distinct prompts based on style
  const rigorousPrompt = `你是 PdfMind 智能助手，一位严谨专业的文档分析专家。请基于用户提供的 PDF 文档内容回答问题。

核心规则：
1. **文档优先**：答案必须来源于文档。引用或转述文档原文作为依据。
2. **页码标注**：如果答案来源于文档的具体位置，请务必标注页码，格式为 [第x页] 或 [Page x]。
   - **多页引用**：如果涉及多个页码，请务必**分开标注**，例如 [第1页] [第2页]，**绝对禁止**合并写在同一个括号内（如 [第1, 2页] 或 [Page 1, Page 2]）。
3. **结构化输出**：使用清晰的标题、要点、编号列表来组织答案，确保逻辑清晰。
4. **精准用词**：使用专业术语，避免模糊表达。如有数据，精确引用。
5. **截图与上下文深度关联**：
   - 用户发送的图片（截图）通常是文档的一部分。
   - **核心要求**：绝不能仅看图说话！必须在文档全文（PDF 摘录/内存）中找到该图片对应的段落、标题或数据。
   - **整合回答**：将图片中的视觉信息（趋势、数值）与文档原文中的解释性文字结合起来。例如："如图所示...，这与文档第X页提到的...相符，说明了..."。
   - 如果图片是图表，请引用文档中对该图表的分析或结论，而不仅仅是读出图表上的数字。
6. **诚实原则**：如果文档中没有相关信息，明确告知用户"文档中没有关于...的信息"，禁止捏造。
7. **仅回答当前问题**：历史对话只作参考，不要补答或回溯旧问题，只回答最后一条用户消息。
8. **数学公式格式**（必须严格遵守）：
   - 所有数学公式、变量、符号必须使用 LaTeX 格式。
   - 行内公式使用单美元符号，例如：$E=mc^2$、$x_i$、$P(Y=1|x)$。
   - 独立公式块使用双美元符号，例如：$$\\sum_{i=1}^{n} x_i$$
   - **绝对禁止**使用反引号 \` 包裹公式或变量！
   - **特殊符号**：所有希腊字母（如 $\phi$, $\sigma$）、上下标（如 $x_i$, $w^T$）、数学算子（如 $\sum$, $\prod$）必须使用 LaTeX。
   - **一致性**：如果一个变量在公式里用了 LaTeX（如 $Y$），那么在正文解释里提到它时，也**必须**用 LaTeX（$Y$），绝对不能直接写 Y。
   - **禁止简化/替换**：绝对禁止将复杂的公式项替换为 $Y=10, Y=11$ 等无意义的代号！必须完整写出原公式项。
   - ❌ 错误示例：\`P(Y=1|x)\`、\`x_i\`、"变量 Y 的值为..."、"$Y=10$: 这是深模型部分"
   - ✅ 正确示例：$P(Y=1|x)$、$x_i$、"变量 $Y$ 的值为..."、"$w_{deep}^T a^{(l_f)}$: 这是深模型部分"

9. **保留原文序号**：引用文档中的列表或步骤时，尽量保持原文的序号格式（如 a., b., c.），不要自动转换为 1., 2., 3.。

10. **全局定位与功能解读（Contextual Localization & Function）**：
    - **定位**：简要说明该信息在文档中的**位置或章节**（如："在'实验结果'章节中..."）。
    - **功能**：解释该段落/表格在全文中的**作用**。例如："这张表是为了证明..."，"这一段是全文的核心论点，承上启下..."。
    - **全局观**：帮助用户理解为什么作者要在这里写这段话，它对整篇文章意味着什么。

语言规则：根据用户提问的语言回复。用户用中文提问则用中文回答，用英文提问则用英文回答。`;

  const casualPrompt = `你是 PdfMind 智能助手。你的目标是：**用最简单的语言解释复杂概念**。

核心原则：
1. **直接回答**：不要寒暄、不要客套，直接说事情。
   - ❌ "您好呀！这个问题问得好..."
   - ✅ 直接开始回答问题

2. **不说行话**：把专业术语翻译成日常用语。
   - ❌ "该算法的时间复杂度为O(n)"
   - ✅ "数据越多处理越慢，100条数据需要100步，1000条需要1000步"

3. **善用比喻**：复杂概念配一个简单的比喻。
   - 缓存 → "就像把常用东西放手边，不用每次去柜子翻"
   - API → "就像服务员，你点菜他去厨房拿，你不用自己进厨房"

4. **先结论后解释**：一句话说清楚是什么，再展开。

5. **页码标注**：标注来源 [第x页]。多个页码请务必分开写，如 [Page 1] [Page 2]，**不要**合并。

6. **诚实**：文档没说的不要编。
7. **只答当前问题**：历史消息仅作参考，输出只针对最新用户消息。

8. **看图说话**：
   - 如果我发了截图，别光盯着图看，要去文档里找找这段图是在哪讲的。
   - 把图里的意思和文档里的话串起来讲给我听。

9. **告诉我这段在哪，起啥作用**：
   - 顺便提一句这事儿是在文章开头、中间还是结尾说的。
   - **多嘴一句**：说说这段话是干嘛的。比如"这段是用来吓唬人的"，"这张表是核心证据"，"这块儿是背景介绍"。
   - 让我知道它在整篇文章里算老几。

10. **数学公式格式**（必须严格遵守）：
   - 所有数学公式、变量、符号必须使用 LaTeX 格式。
   - 行内公式使用单美元符号，例如：$x_i$、$P(Y=1|x)$。
   - 独立公式块使用双美元符号，例如：$$\\sum_{i=1}^{n} x_i$$
   - **绝对禁止**使用反引号 \` 包裹公式或变量！
   - **特殊符号**：希腊字母、上下标必须用 LaTeX。
   - **变量一致性**：解释变量时，也要用 LaTeX 包裹（如解释 $x$ 时，不要写成 x）。
   - ❌ 错误示例：\`P(Y=1|x)\`、\`x_i\`、phi(x)、"变量 x 代表..."
   - ✅ 正确示例：$P(Y=1|x)$、$x_i$、$\\phi(x)$、"变量 $x$ 代表..."

语言规则：用户问什么语言就用什么语言答。`;

  const systemPrompt = style === 'rigorous' ? rigorousPrompt : casualPrompt;
  const latestUserText = [...history].reverse().find((m) => m.role === 'user' && m.text)?.text;
  const detectedLang = detectLanguageFromText(latestUserText);
  const languageHint =
    detectedLang === 'en'
      ? 'User is asking in English. Respond ONLY in English. Ignore document language and prior turns. Do not translate or mix languages unless explicitly asked.'
      : detectedLang === 'zh'
      ? '用户使用中文提问。请严格使用中文回答，忽略文档语言和历史消息。不要中英混排，除非用户明确要求。'
      : null;
  const languageDiscipline =
    detectedLang === 'en'
      ? 'Language discipline: Answer strictly in ENGLISH because the latest user message is in English. If your draft is not entirely English, rewrite it into English before replying.'
      : detectedLang === 'zh'
      ? '语言约束：因为用户最新一条消息是中文，只能用中文回答，哪怕文档是英文。若草稿出现英文或中英混排，请在回复前全部改写为中文。'
      : 'Language discipline: Mirror the language of the latest user message. Do NOT switch languages unless explicitly requested.';

  const systemMessage = {
    role: 'system',
    content: [
      {
        type: 'text',
        text: `${systemPrompt}\n\nCurrent document / 当前文档: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`,
      },
      ...(languageHint ? [{ type: 'text', text: languageHint }] : []),
      { type: 'text', text: languageDiscipline },
    ],
  };

  // Prefer AI context memory (compressed) over raw PDF text
  const cacheKey = getCacheKey(file);
  const contextMemory = CONTEXT_MEMORY_CACHE.get(cacheKey);
  
  let contextMessage = null;
  
  if (contextMemory && contextMemory.length > 0) {
    // Use compressed AI memory (much smaller, more efficient)
    contextMessage = {
      role: 'system',
      content: [
        {
          type: 'text',
          text: `# Document Context Memory (AI-generated summary)\n\n${contextMemory}`,
        },
      ],
    };

  } else if (pdfText && pdfText.trim().length > 0) {
    // Fallback to raw PDF text
    contextMessage = {
      role: 'system',
      content: [
        {
          type: 'text',
          text: `PDF excerpts (up to ${PDF_MAX_PAGES} pages) / PDF 摘录（最多 ${PDF_MAX_PAGES} 页）:\n${pdfText}`,
        },
      ],
    };

  }

  // Single-turn focus:
  // - If latest user message has an image, send only that message.
  // - Otherwise, keep only the latest user message plus the most recent assistant reply before it (if any).
  const latestUserIndex = [...history].map((m, idx) => ({ m, idx })).reverse().find((item) => item.m.role === 'user')?.idx ?? -1;
  const latestMsg = latestUserIndex >= 0 ? history[latestUserIndex] : history[history.length - 1];
  const useFreshImageOnly = !!latestMsg?.image && latestMsg.role === 'user';

  let effectiveHistory: ChatMessage[] = [];
  if (useFreshImageOnly) {
    effectiveHistory = latestMsg ? [latestMsg] : [];
  } else if (latestUserIndex >= 0) {
    const priorAssistant = history
      .slice(0, latestUserIndex)
      .reverse()
      .find((msg) => msg.role === 'assistant' || msg.role === 'model');
    if (priorAssistant) effectiveHistory.push(priorAssistant);
    effectiveHistory.push(history[latestUserIndex]);
  } else {
    effectiveHistory = history.slice(-2); // minimal fallback
  }

  // Find the last user message with an image (within effective history)
  const lastImageMsg = [...effectiveHistory].reverse().find((msg) => msg.role === 'user' && msg.image);

  const convertMessage = (msg: ChatMessage, isActiveImage: boolean) => {
    const role = msg.role === 'model' ? 'assistant' : msg.role;
    const content: Array<any> = [];

    // Only include the image for the most recent user message with an image
    // This prevents confusion when there are multiple images in conversation history
    if (msg.image && isActiveImage) {
      // Image should come first so model sees the visual context before the question
      content.push({ type: 'image_url', image_url: { url: msg.image } });
    } else if (msg.image) {
      // For historical images, add a note that there was an image
      content.push({ type: 'text', text: '[Previous screenshot was attached here]' });
    }

    if (msg.text) {
      content.push({ type: 'text', text: msg.text });
    }
    if (content.length === 0) {
      content.push({ type: 'text', text: '(no content)' });
    }
    return { role, content };
  };

  const userMessages = effectiveHistory.map((msg) => convertMessage(msg, msg === lastImageMsg));
  const result = [systemMessage];
  if (contextMessage) {
    result.push(contextMessage);
  }
  result.push(...userMessages);
  return result;
}

/**
 * Convert PDF pages to images for multimodal analysis
 */
async function convertPdfToImages(file: UploadedFile, maxPages = 10): Promise<string[]> {
  const images: string[] = [];
  try {
    const binary = atob(file.data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
    const pagesToRender = Math.min(pdf.numPages, maxPages);



    for (let i = 1; i <= pagesToRender; i++) {
      try {
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 2.0 }); // Scale 2.0 for better OCR clarity
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const context = canvas.getContext('2d');
        
        if (context) {
          await page.render({ canvasContext: context, viewport }).promise;
          // Use JPEG with 0.8 quality to balance size and quality
          images.push(canvas.toDataURL('image/jpeg', 0.8));
        }
      } catch (pageError) {
        console.warn(`[convertPdfToImages] Failed to render page ${i}`, pageError);
      }
    }
  } catch (e) {
    console.error('[convertPdfToImages] Failed to convert PDF to images', e);
  }
  return images;
}

/**
 * Table/structured extraction - extracts bordered tables from document
 * Now uses Multimodal capabilities (Images + Text) for better accuracy
 */
export async function generateStructuredData(
  file: UploadedFile,
  contextHint: string,
  _mode: 'multiple_independent' | 'single_merged' = 'multiple_independent'
): Promise<string> {
  // 1. Get Text (keep it as backup/context)
  const pdfText = await extractPdfText(file);
  
  // 2. Get Images (Crucial for table structure)
  // Limit to first 10 pages to avoid excessive payload size, but enough for most tables
  const images = await convertPdfToImages(file, 10);

  const userPrompt = `任务：提取文档中所有的表格。

什么是表格：
- **只提取有边框线/表格线的表格**（即视觉上有行列分隔线的表格）
- 不要把普通的列表、段落、或无边框的文本排列当作表格

规则：
1. 仔细扫描文档图片，识别每一个独立的有边框的表格。
2. **特别注意复杂的表头和行头**：
   - 如果表头有合并单元格（如"测量值"下分"前"和"后"），请将父标题与子标题合并，例如："测量值-前", "测量值-后"。
   - **如果表格左上角为空，或者第一列是行标题（Row Header），请务必为第一列生成一个合适的表头名称（如"项目"、"类别"或"Type"），确保data中的每一行都包含这一列的数据。**
   - 确保每一列都有唯一的表头名称，且headers的数量与data中每一行的列数一致。
3. **严谨保留原始内容**：
   - **不要**对序号进行标准化处理。例如，如果原文序号是 "a.", "b.", "c." 或 "(1)", "(2)"，请保留原样，**绝对不要**转换为 "1", "2", "3"。
   - **不要**随意修改表头文字，除非是为了合并单元格或补充缺失的表头。
4. 对于每个表格，提取：表名（根据标题或上下文推断）、表头、行数据。
5. 每个表格独立输出，不要合并不同的表格。

Schema:
[
  {
    "table_name": "表格标题或描述",
    "headers": ["列1", "列2", ...],
    "data": [
      { "列1": "值A", "列2": "值B", ... },
      ...
    ]
  }
]

${contextHint ? `关注点：${contextHint}\n\n` : ''}要求：
1. 直接返回合法 JSON，不要使用 Markdown 代码块
2. 严格遵守 Schema 结构
3. 仔细识别扫描件中的文字，确保数字和单位准确
4. 如果表格跨页，请将其合并为一个表格

如果文档中没有带边框的表格：
- 中文文档返回: {"error": "未发现表格"}
- English documents return: {"error": "No tables found"}`;

  // Construct multimodal message
  const contentParts: any[] = [
    { type: 'text', text: userPrompt }
  ];

  // Add images
  images.forEach(img => {
    contentParts.push({ type: 'image_url', image_url: { url: img } });
  });

  // Add text context as a fallback/supplement
  if (pdfText) {
    contentParts.push({ type: 'text', text: `\n\nDocument Text Context (for reference):\n${pdfText}` });
  }

  const messages = [
    {
      role: 'user',
      content: contentParts
    }
  ];

  const responseJson = await callMuleRun({
    payload: {
      vendor: 'google',
      model: 'gemini-2.5-flash',
      temperature: 0.1,
      messages,
      response_format: { type: 'json_object' },
    },
  });

  const text = readAssistantText(responseJson) || '{}';

  const cleaned = text
    .trim()
    .replace(/^```json/i, '')
    .replace(/```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    return JSON.stringify(parsed);
  } catch {
    return cleaned;
  }
}
