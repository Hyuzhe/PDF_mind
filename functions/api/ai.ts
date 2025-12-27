import { Env, PagesFunctionWithEnv } from '../types';
import { calculateChatCost, calculateImageCost, getMarkupMultiplier } from '../pricing';
import { computeRequestFingerprint, ensureAuthorizedSession, isSessionValidationDisabled } from '../session-store';
import { deriveImageCount } from '../services/metering';
import { createLogger, Logger, getNoopLogger } from '../logger';

const DEFAULT_API_BASE = 'https://api.mulerun.com';
const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_POLL_TIMEOUT_MS = 240_000;

type Operation = 'chat' | 'image_generate' | 'image_edit' | 'doubao';

interface AiRequest {
  sessionId?: string;
  sessionToken?: string;
  operation?: Operation;
  payload?: Record<string, unknown>;
  options?: {
    pollIntervalMs?: number;
    pollTimeoutMs?: number;
  };
}

export const onRequestPost: PagesFunctionWithEnv = async (context) => {
  const logger = createLogger(context.env, 'api/ai');
  try {
    const apiToken = context.env.MULERUN_API_KEY;
    if (!apiToken) {
      return Response.json({ error: 'MULERUN_API_KEY not configured' }, { status: 500 });
    }

    const body = await context.request.json() as AiRequest;
    const bypassAuth = isSessionValidationDisabled(context.env);

    const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const sessionId = rawSessionId || (bypassAuth ? 'dev-session' : '');
    if (!sessionId) {
      return Response.json({ error: 'Missing sessionId' }, { status: 400 });
    }

    const rawToken = typeof body.sessionToken === 'string' ? body.sessionToken.trim() : '';
    const sessionToken = rawToken || (bypassAuth ? 'dev-token' : '');
    if (!sessionToken && !bypassAuth) {
      return Response.json({ error: 'Missing session token' }, { status: 401 });
    }

    const fingerprint = computeRequestFingerprint(context.request);
    const originCandidates = collectRequestOriginCandidates(context.request);
    if (!bypassAuth || sessionToken) {
      await ensureAuthorizedSession(context.env, sessionId, {
        token: sessionToken,
        fingerprint,
        origin: originCandidates[0] ?? null,
        originCandidates,
      });
    }

    const operation = body.operation ?? 'chat';
    const payload = body.payload ?? {};
    const pollIntervalMs = body.options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const pollTimeoutMs = body.options?.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;

    if (operation === 'chat') {
      const chatResult = await handleChatCompletion(context.env, payload);
      const metering = await maybeReportMetering(
        context.request.url,
        sessionId,
        sessionToken,
        {
          cost: chatResult.cost ?? 0,
          type: 'chat',
          model: chatResult.model,
          usage: chatResult.usage,
          markupMultiplier: chatResult.pricing?.markup ?? getMarkupMultiplier(context.env),
        },
        {
          fingerprint,
          logger,
          internalToken: context.env.INTERNAL_METERING_TOKEN,
        }
      );

      return Response.json({
        success: true,
        operation,
        data: chatResult.data,
        usage: chatResult.usage,
        cost: chatResult.cost,
        pricing: chatResult.pricing,
        metering,
      });
    }

    if (operation === 'image_generate') {
      const imageResult = await handleImageTask({
        env: context.env,
        kind: 'generation',
        payload,
        pollIntervalMs,
        pollTimeoutMs,
      });

      const metering = await maybeReportMetering(
        context.request.url,
        sessionId,
        sessionToken,
        {
          cost: imageResult.cost ?? 0,
          type: 'image',
          model: imageResult.pricing?.pricing?.modelKey,
          usage: imageResult.usage,
          images: imageResult.pricing?.images ?? imageResult.images.length,
          markupMultiplier: imageResult.pricing?.markup ?? getMarkupMultiplier(context.env),
        },
        {
          fingerprint,
          logger,
          internalToken: context.env.INTERNAL_METERING_TOKEN,
        }
      );

      return Response.json({
        success: true,
        operation,
        data: imageResult.data,
        images: imageResult.images,
        usage: imageResult.usage,
        cost: imageResult.cost,
        pricing: imageResult.pricing,
        metering,
      });
    }

    if (operation === 'image_edit') {
      const imageResult = await handleImageTask({
        env: context.env,
        kind: 'edit',
        payload,
        pollIntervalMs,
        pollTimeoutMs,
      });

      const metering = await maybeReportMetering(
        context.request.url,
        sessionId,
        sessionToken,
        {
          cost: imageResult.cost ?? 0,
          type: 'image',
          model: imageResult.pricing?.pricing?.modelKey,
          usage: imageResult.usage,
          images: imageResult.pricing?.images ?? imageResult.images.length,
          markupMultiplier: imageResult.pricing?.markup ?? getMarkupMultiplier(context.env),
        },
        {
          fingerprint,
          logger,
          internalToken: context.env.INTERNAL_METERING_TOKEN,
        }
      );

      return Response.json({
        success: true,
        operation,
        data: imageResult.data,
        images: imageResult.images,
        usage: imageResult.usage,
        cost: imageResult.cost,
        pricing: imageResult.pricing,
        metering,
      });
    }

    if (operation === 'doubao') {
      const doubaoResult = await handleDoubaoCompletion(context.env, payload, logger);
      return Response.json({
        success: true,
        operation,
        output: doubaoResult.output,
        usage: doubaoResult.usage,
      });
    }

    return Response.json({ error: `Unsupported operation: ${operation}` }, { status: 400 });
  } catch (error) {
    logger.error('Failed to call MuleRun API', error);
    return Response.json({ error: (error as Error).message }, { status: 500 });
  }
};

async function handleChatCompletion(env: Env, payload: Record<string, unknown>) {
  const { vendor: rawVendor, ...rest } = payload;
  const vendor = typeof rawVendor === 'string' ? rawVendor.toLowerCase() : 'openai';
  const vendorKey =
    vendor === 'google' ? 'google' : vendor === 'anthropic' ? 'anthropic' : 'openai';

  const defaultModels: Record<string, string> = {
    openai: 'gpt-5-mini',
    google: 'gemini-2.5-flash',
    anthropic: 'claude-sonnet-4-0',
  };

  const model = typeof rest.model === 'string' ? rest.model : defaultModels[vendorKey];
  const messages = Array.isArray(rest.messages) ? rest.messages : undefined;
  const prompt = typeof rest.prompt === 'string' ? rest.prompt : undefined;

  if (!messages && !prompt) {
    throw new Error('Chat invocation requires messages or prompt text.');
  }

  if (vendorKey === 'anthropic') {
    const anthropicMessages = normaliseAnthropicMessages(
      messages ?? [{ role: 'user', content: prompt ?? '' }]
    );

    const requestBody: Record<string, unknown> = {
      model,
      messages: anthropicMessages,
      max_output_tokens:
        typeof rest.max_output_tokens === 'number'
          ? rest.max_output_tokens
          : typeof rest.maxOutputTokens === 'number'
          ? rest.maxOutputTokens
          : 1024,
    };

    const responseJson = await callMuleRun(
      env,
      '/vendors/anthropic/v1/messages',
      'POST',
      requestBody
    );

    const usageInfo = extractUsageAndCost(responseJson as Record<string, unknown>);
    const pricing = calculateChatCost(env, model, usageInfo.usage);
    const cost = resolveCostWithMarkup(env, pricing.cost, usageInfo.cost);

    return {
      data: responseJson,
      usage: usageInfo.usage,
      cost,
      pricing,
      model,
    };
  }

  const requestBody = messages
    ? { ...rest, model, messages }
    : {
        ...rest,
        model,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      };

  const GOOGLE_DIRECT_CHAT_MODELS = new Set([
    'gemini-2.5-flash-image-preview',
    'gemini-2.5-flash',
    // Treat pro as direct to avoid vendor path 404
    'gemini-2.5-pro',
  ]);

  let endpoint = '/vendors/openai/v1/chat/completions';
  if (vendorKey === 'google') {
    endpoint = GOOGLE_DIRECT_CHAT_MODELS.has(model)
      ? '/v1/chat/completions'
      : '/vendors/google/v1/chat/completions';
  }

  const responseJson = await callMuleRun(env, endpoint, 'POST', requestBody);

  const usageInfo = extractUsageAndCost(responseJson as Record<string, unknown>);
  const pricing = calculateChatCost(env, model, usageInfo.usage);
  const cost = resolveCostWithMarkup(env, pricing.cost, usageInfo.cost);

  return {
    data: responseJson,
    usage: usageInfo.usage,
    cost,
    pricing,
    model,
  };
}

/**
 * Handle Volcengine Doubao model completion for context compression
 */
async function handleDoubaoCompletion(
  env: Env,
  payload: Record<string, unknown>,
  logger: Logger
) {
  const arkApiKey = env.ARK_API_KEY;
  if (!arkApiKey) {
    throw new Error('ARK_API_KEY not configured');
  }

  const arkModel = env.ARK_MODEL || 'ep-20251219224235-p9xm8';
  const input = Array.isArray(payload.input) ? payload.input : [];

  if (input.length === 0) {
    throw new Error('Doubao requires input array');
  }

  const requestBody = {
    model: arkModel,
    input,
  };

  logger.debug('Calling Doubao API', { model: arkModel, inputLength: input.length });

  const response = await fetch('https://ark.cn-beijing.volces.com/api/v3/responses', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${arkApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    logger.error('Doubao API failed', { status: response.status, error: errorText });
    throw new Error(`Doubao API failed: ${response.status} ${errorText}`);
  }

  const responseJson = await response.json() as Record<string, unknown>;
  logger.debug('Doubao API response received', { hasOutput: !!responseJson.output });

  return {
    output: responseJson.output,
    usage: responseJson.usage,
  };
}

interface ImageTaskOptions {
  env: Env;
  kind: 'generation' | 'edit';
  payload: Record<string, unknown>;
  pollIntervalMs: number;
  pollTimeoutMs: number;
}

async function handleImageTask(options: ImageTaskOptions) {
  const { env, kind, payload, pollIntervalMs, pollTimeoutMs } = options;
  const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';

  if (!prompt) {
    throw new Error('Image tasks require a prompt.');
  }

  const submitPath =
    kind === 'generation'
      ? '/vendors/google/v1/nano-banana/generation'
      : '/vendors/google/v1/nano-banana/edit';

  const pollPathBuilder =
    kind === 'generation'
      ? (taskId: string) => `/vendors/google/v1/nano-banana/generation/${encodeURIComponent(taskId)}`
      : (taskId: string) => `/vendors/google/v1/nano-banana/edit/${encodeURIComponent(taskId)}`;

  const requestBody: Record<string, unknown> = { prompt };

  if (kind === 'edit') {
    const imageBase64 = typeof payload.imageBase64 === 'string' ? payload.imageBase64 : undefined;
    const maskBase64 = typeof payload.maskBase64 === 'string' ? payload.maskBase64 : undefined;
    const imageUrls = Array.isArray(payload.images)
      ? payload.images.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      : undefined;

    const images: string[] = [];
    if (imageUrls && imageUrls.length > 0) {
      images.push(...imageUrls);
    }
    if (imageBase64) {
      images.push(`data:image/png;base64,${imageBase64}`);
    }

    if (images.length === 0) {
      throw new Error('Image edit requires at least one base image or remote URL.');
    }

    requestBody.images = images;
    if (maskBase64) {
      requestBody.mask = `data:image/png;base64,${maskBase64}`;
    }
  }

  const submitResponse = await callMuleRun(env, submitPath, 'POST', requestBody);
  const taskInfo = extractTaskInfo(submitResponse);
  if (!taskInfo?.taskId) {
    throw new Error('Failed to obtain task ID');
  }

  const finalTask = await pollTaskResult(
    env,
    pollPathBuilder,
    taskInfo.taskId,
    pollIntervalMs,
    pollTimeoutMs
  );
  const images = extractImages(finalTask);
  const usageInfo = extractUsageAndCost(finalTask);
  const pricing = calculateImageCost(env, images.length);
  const cost = resolveCostWithMarkup(env, pricing.cost, usageInfo.cost);

  return {
    data: finalTask,
    images,
    usage: usageInfo.usage,
    cost,
    unitPrice: pricing.unitCost,
    pricing,
  };
}

async function callMuleRun(
  env: Env,
  path: string,
  method: 'GET' | 'POST',
  body?: unknown
) {
  const apiBase = (env.MULERUN_API_BASE || DEFAULT_API_BASE).replace(/\/$/, '');
  const url = `${apiBase}${path}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${env.MULERUN_API_KEY.trim()}`,
    Accept: 'application/json',
  };

  const init: RequestInit = { method, headers };

  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body ?? {});
  }

  const response = await fetch(url, init);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`MuleRun API request failed: ${response.status} ${errorText}`);
  }

  if (response.status === 204) {
    return {};
  }

  return response.json();
}

interface TaskInfo {
  taskId: string;
  status?: string;
}

function extractTaskInfo(payload: Record<string, unknown>): TaskInfo | null {
  const directId = readString(payload, ['task_id', 'taskId', 'id']);
  if (directId) {
    return { taskId: directId, status: readString(payload, ['status']) ?? undefined };
  }

  const taskInfo = readObject(payload, ['task', 'task_info', 'taskInfo']);
  if (!taskInfo) {
    return null;
  }

  return {
    taskId: readString(taskInfo, ['task_id', 'taskId', 'id']) ?? '',
    status: readString(taskInfo, ['status', 'state']) ?? undefined,
  };
}

async function pollTaskResult(
  env: Env,
  pathBuilder: (taskId: string) => string,
  taskId: string,
  pollIntervalMs: number,
  pollTimeoutMs: number
) {
  const deadline = Date.now() + pollTimeoutMs;

  while (Date.now() <= deadline) {
    await delay(pollIntervalMs);

    const result = await callMuleRun(env, pathBuilder(taskId), 'GET');

    const taskInfo =
      readObject(result, ['task_info', 'taskInfo', 'task']) ?? {};
    const status =
      readString(result, ['status', 'state']) ??
      readString(taskInfo, ['status', 'state']);

    if (isTaskCompleted(status)) {
      if (!result.task_info && typeof taskInfo === 'object') {
        (result as Record<string, unknown>).task_info = taskInfo;
      }
      return result;
    }

    if (isTaskFailed(status)) {
      throw new Error(`Task execution failed (${status ?? 'unknown'})`);
    }
  }

  throw new Error('Task did not complete within the specified timeout');
}

function isTaskCompleted(status?: string | null) {
  if (!status) return false;
  const normalized = status.toLowerCase();
  return (
    normalized.includes('success') ||
    normalized.includes('complete') ||
    normalized.includes('finished') ||
    normalized.includes('done')
  );
}

function isTaskFailed(status?: string | null) {
  if (!status) return false;
  const normalized = status.toLowerCase();
  return (
    normalized.includes('fail') ||
    normalized.includes('error') ||
    normalized.includes('cancel')
  );
}

type MeteringDetail = {
  cost?: number;
  type?: 'chat' | 'image' | 'combined';
  model?: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  images?: number | unknown[] | { length?: number };
  markupMultiplier?: number;
};

type MeteringOptions = {
  fingerprint?: string;
  logger?: Logger;
  internalToken?: string;
};

async function maybeReportMetering(
  requestUrl: string,
  sessionId: string,
  sessionToken: string,
  detail: MeteringDetail,
  options: MeteringOptions = {}
) {
  const { fingerprint, logger, internalToken } = options;
  const log = logger ?? getNoopLogger();
  const usage = detail.usage;
  const hasUsage = usage ? hasPositiveUsage(usage) : false;
  const imageCount = deriveImageCount(detail.images);
  const hasImages = imageCount > 0;

  if (!hasUsage && !hasImages) {
    const explicitCost = Number(detail.cost);
    if (!Number.isFinite(explicitCost) || explicitCost <= 0) {
      return { success: false, skipped: true };
    }
  }

  if (!isUuid(sessionId)) {
    log.warn('Skipping metering report: sessionId is not a UUID', { sessionId });
    return { success: false, skipped: true };
  }

  if (!sessionToken) {
    log.warn('Skipping metering report: missing session token', { sessionId });
    return { success: false, skipped: true };
  }

  const resolvedType =
    detail.type ??
    (hasUsage && hasImages ? 'combined' : hasImages ? 'image' : hasUsage ? 'chat' : undefined);

  try {
    const origin = new URL(requestUrl).origin;

    const payload: Record<string, unknown> = {
      sessionId,
      sessionToken,
      isFinal: false,
      model: detail.model,
      markupMultiplier: detail.markupMultiplier,
    };
    if (fingerprint) {
      payload.fingerprint = fingerprint;
    }

    if (resolvedType) {
      payload.type = resolvedType;
    }

    if (hasUsage) {
      payload.usage = usage;
    }

    if (hasImages) {
      payload.images = imageCount;
    }

    if (!hasUsage && !hasImages) {
      const explicitCost = Number(detail.cost);
      payload.cost = Math.ceil(explicitCost);
    }

    log.debug('Prepared metering payload', {
      sessionId,
      hasUsage,
      hasImages,
      type: payload.type,
      cost: payload.cost,
      model: payload.model,
    });

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (internalToken) {
      headers['X-Internal-Metering'] = internalToken;
    }

    const response = await fetch(`${origin}/api/metering`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errorText = await response.text();
      log.warn('Metering report failed', { sessionId, error: errorText });
      return { success: false, error: errorText };
    }

    const result = await response.json();
    log.info('Metering report success', {
      sessionId,
      meteringId: result?.meteringId,
      finalCost: result?.finalCost,
    });
    return { success: true, ...result };
  } catch (error) {
    log.warn('Metering report error', { sessionId, error });
    return { success: false, error: (error as Error).message };
  }
}

function hasPositiveUsage(usage: NonNullable<MeteringDetail['usage']>) {
  const values = [usage.promptTokens, usage.completionTokens, usage.totalTokens];
  return values.some((value) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0;
  });
}

export function normaliseUsage(raw: any) {
  if (!raw || typeof raw !== 'object') {
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }

  const promptTokens =
    raw.prompt_tokens ??
    raw.promptTokens ??
    raw.prompt_token_count ??
    raw.promptTokenCount ??
    raw.input_tokens ??
    raw.inputTokens ??
    raw.input_token_count ??
    raw.inputTokenCount ??
    0;

  const completionTokens =
    raw.completion_tokens ??
    raw.completionTokens ??
    raw.completion_token_count ??
    raw.completionTokenCount ??
    raw.candidates_token_count ??
    raw.candidatesTokenCount ??
    raw.output_tokens ??
    raw.outputTokens ??
    raw.output_token_count ??
    raw.outputTokenCount ??
    0;

  const totalTokens =
    raw.total_tokens ??
    raw.totalTokens ??
    raw.total_token_count ??
    raw.totalTokenCount ??
    promptTokens + completionTokens;

  return {
    promptTokens,
    completionTokens,
    totalTokens,
  };
}

function extractImages(payload: unknown) {
  const images: Array<{ type: 'base64' | 'url'; data: string }> = [];

  if (!payload || typeof payload !== 'object') {
    return images;
  }

  traverse(payload, (value) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();

    if (isHttpUrl(trimmed)) {
      images.push({ type: 'url', data: trimmed });
      return;
    }

    if (looksLikeBase64(trimmed)) {
      images.push({ type: 'base64', data: trimmed });
    }
  });

  return images;
}

function traverse(value: unknown, visitor: (value: unknown) => void) {
  visitor(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      traverse(item, visitor);
    }
    return;
  }

  if (value && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      traverse((value as Record<string, unknown>)[key], visitor);
    }
  }
}

function isHttpUrl(value: string) {
  return /^https?:\/\//i.test(value);
}

function looksLikeBase64(value: string) {
  if (value.length < 200) return false;
  return /^[A-Za-z0-9+/=\r\n]+$/.test(value);
}

export function resolveCostWithMarkup(env: Env, preferredCost: number, fallbackCost: number) {
  if (Number.isFinite(preferredCost) && preferredCost > 0) {
    return Math.ceil(preferredCost);
  }
  const fallbackValue = Number(fallbackCost);
  const fallbackCents = Number.isFinite(fallbackValue) ? Math.ceil(fallbackValue * 100) : 0;
  return applyMarkupToCost(env, fallbackCents);
}

export function applyMarkupToCost(env: Env, baseCost: number) {
  const value = Number(baseCost);
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const markup = getMarkupMultiplier(env);
  return Math.ceil(value * markup);
}

export function extractUsageAndCost(payload: Record<string, unknown>) {
  const usageSource =
    findUsageSource(payload, ['usage', 'usageMetadata', 'usage_meta', 'token_usage', 'usageInfo']) ??
    findUsageSource(payload, ['task_info']) ??
    {};

  const usage = normaliseUsage(usageSource);

  if (!usage.totalTokens) {
    const totalTokensCandidate = Number(
      (usageSource as any)?.total_tokens ??
        (usageSource as any)?.totalTokens ??
        (usageSource as any)?.tokens ??
        0
    );
    if (Number.isFinite(totalTokensCandidate) && totalTokensCandidate > 0) {
      usage.totalTokens = totalTokensCandidate;
    }
  }

  let costCandidates: Array<unknown> = [];
  costCandidates = costCandidates.concat(
    (payload as any)?.cost,
    (payload as any)?.total_cost,
    (payload as any)?.totalCost,
    (payload as any)?.billing?.total_cost,
    (payload as any)?.billing?.totalCost,
    (payload as any)?.task_info?.cost,
    (usageSource as any)?.cost
  );

  let cost = costCandidates.find(
    (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0
  ) as number | undefined;

  if (typeof cost !== 'number' || !Number.isFinite(cost)) {
    cost = 0;
  }

  return { usage, cost };
}

export function findUsageSource(
  source: Record<string, unknown>,
  keys: string[]
): Record<string, unknown> | null {
  const stack: Array<Record<string, unknown>> = [source];
  const visited = new Set<Record<string, unknown>>();

  while (stack.length) {
    const current = stack.pop();
    if (!current || visited.has(current)) {
      continue;
    }

    visited.add(current);

    for (const key of keys) {
      const value = current[key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
    }

    for (const value of Object.values(current)) {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        stack.push(value as Record<string, unknown>);
      }
    }
  }

  return null;
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function readString(
  source: Record<string, unknown>,
  keys: string[]
): string | null {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

function readObject(
  source: Record<string, unknown>,
  keys: string[]
): Record<string, unknown> | null {
  for (const key of keys) {
    const value = source[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  }
  return null;
}

function collectRequestOriginCandidates(request: Request) {
  const candidates = new Set<string>();

  const originHeader = request.headers.get('Origin');
  if (originHeader) {
    candidates.add(originHeader);
  }

  const referer = request.headers.get('Referer');
  if (referer) {
    try {
      const refererUrl = new URL(referer);
      candidates.add(refererUrl.origin);

      const originParam = refererUrl.searchParams.get('origin');
      if (originParam) {
        candidates.add(originParam);
      }

      const parentOrigin = refererUrl.searchParams.get('parentOrigin');
      if (parentOrigin) {
        candidates.add(parentOrigin);
      }
    } catch {
      // ignore malformed referer values
    }
  }

  return Array.from(candidates);
}

function delay(durationMs: number) {
  if (durationMs <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

type AnthropicMessage = {
  role: string;
  content: Array<{ type: string; text?: string }>;
};

function normaliseAnthropicMessages(messages: Array<Record<string, unknown>>): AnthropicMessage[] {
  return messages.map((message) => {
    const role = typeof message.role === 'string' && message.role === 'assistant' ? 'assistant' : 'user';
    const content = toAnthropicContentParts(message.content ?? '');
    return { role, content };
  });
}

function toAnthropicContentParts(content: unknown) {
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') {
        return { type: 'text', text: part };
      }
      if (part && typeof part === 'object' && 'type' in part) {
        return part as { type: string; text?: string };
      }
      return { type: 'text', text: JSON.stringify(part) };
    });
  }

  if (typeof content === 'string') {
    return [{ type: 'text', text: content }];
  }

  return [{ type: 'text', text: JSON.stringify(content) }];
}
