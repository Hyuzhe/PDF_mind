import './styles.css';

const params = new URLSearchParams(window.location.search);

const session = {
  userId: params.get('userId') ?? 'dev-user-123',
  sessionId: params.get('sessionId') ?? 'dev-session-456',
  agentId: params.get('agentId') ?? 'dev-agent-789',
};

const userIdField = document.getElementById('userIdField');
const sessionIdField = document.getElementById('sessionIdField');
const agentIdField = document.getElementById('agentIdField');

if (!userIdField || !sessionIdField || !agentIdField) {
  throw new Error('模版缺少会话展示元素');
}

userIdField.textContent = abbreviate(session.userId);
sessionIdField.textContent = abbreviate(session.sessionId);
agentIdField.textContent = abbreviate(session.agentId);

const form = document.getElementById('promptForm');
const input = document.getElementById('promptInput');
const submitButton = document.getElementById('submitButton');
const logList = document.getElementById('logList');
const template = document.getElementById('logItemTemplate');

if (!form || !input || !submitButton || !logList || !template) {
  throw new Error('模版缺少交互元素');
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const prompt = input.value.trim();
  if (!prompt) return;

  appendLog('USER', prompt);
  toggleForm(true);

  try {
    const response = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.sessionId, prompt }),
    });

    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.error || '调用失败');
    }

    appendLog('ASSISTANT', String(result.response ?? result.message ?? ''));
  } catch (error) {
    const message = error instanceof Error ? error.message : JSON.stringify(error);
    appendLog('ERROR', message);
  } finally {
    input.value = '';
    toggleForm(false);
  }
});

function appendLog(type, content) {
  const fragment = template.content.cloneNode(true);
  const article = fragment.querySelector('.log-item');
  const badge = fragment.querySelector('.badge');
  const time = fragment.querySelector('time');
  const text = fragment.querySelector('p');

  if (!article || !badge || !time || !text) {
    throw new Error('渲染日志失败');
  }

  badge.textContent = type;
  badge.dataset.type = type.toLowerCase();
  time.textContent = new Date().toLocaleTimeString();
  text.textContent = content;

  logList.prepend(article);
}

function toggleForm(disabled) {
  input.disabled = disabled;
  submitButton.disabled = disabled;
  submitButton.textContent = disabled ? '处理中…' : '发送';
}

function abbreviate(value) {
  if (!value) return '--';
  if (value.length <= 10) return value;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}
