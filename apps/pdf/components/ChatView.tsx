import React, { useState, useRef, useEffect } from 'react';
import { UploadedFile, ChatMessage, Note } from '../types';
import { streamChatResponse, getContextMemory } from '../services/geminiService';
import type { ChatStyle } from '../services/geminiService';
import { Button } from './Button';
import { generateId, renderMarkdownWithMath } from '../utils';
import 'katex/dist/katex.min.css';

interface ChatViewProps {
  file: UploadedFile;
  screenshot?: string; // Base64 Data URL
  quote?: string | null;
  onScreenshotUsed?: () => void;
  onReattachScreenshot?: (img: string) => void;
  onQuoteUsed?: () => void;
  onJumpToPage?: (page: number) => void;
  onAddToNotes?: (content: string, sourceMessageId?: string) => void; // Updated signature
  notes?: Note[]; // New Prop
  style?: ChatStyle;
  onStyleChange?: (style: ChatStyle) => void;
  isPreloading?: boolean;
  preloadStatus?: string;
  preloadProgress?: number;
  onManualPreload?: () => Promise<void>;
}

// Quick prompts
const QUICK_ACTIONS = ['Generate full summary'];

export const ChatView: React.FC<ChatViewProps> = ({
  file,
  screenshot,
  quote,
  onScreenshotUsed,
  onQuoteUsed,
  onJumpToPage,
  onAddToNotes,
  notes = [], // Default to empty array
  style = 'rigorous',
  onStyleChange,
  isPreloading = false,
  preloadStatus = '',
  preloadProgress = 0,
  onManualPreload,
  onReattachScreenshot,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [processingStatus, setProcessingStatus] = useState<string>('');
  // Removed local addedNotes state
  const [errorMessage, setErrorMessage] = useState<string | null>(null); // Error notification
  const [showMemory, setShowMemory] = useState(false); // Show AI memory modal

  // New state for handling quotes visually
  const [pendingQuote, setPendingQuote] = useState<string | null>(null);
  const [lastMetering, setLastMetering] = useState<any>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-scroll to bottom
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  // Handle incoming screenshot
  useEffect(() => {
    if (screenshot) {
      // Auto focus input when screenshot is received
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 100);
    }
  }, [screenshot]);

  // Handle incoming quote
  useEffect(() => {
    if (quote) {
      setPendingQuote(quote);
      // Clear the quote in parent to allow re-quoting same text if needed
      if (onQuoteUsed) onQuoteUsed();

      setTimeout(() => {
        textareaRef.current?.focus();
      }, 100);
    }
  }, [quote, onQuoteUsed]);

  const handleManualPreload = async () => {
    if (!onManualPreload || isPreloading) return;
    await onManualPreload();
  };

  const shouldShowRebuild =
    !!onManualPreload &&
    !isPreloading &&
    typeof preloadStatus === 'string' &&
    preloadStatus.toLowerCase().includes('failed');

  const executeSubmit = async (textToSubmit: string) => {
    // Determine if we have content to send (Text OR Screenshot OR Quote)
    const hasContent = textToSubmit.trim() || screenshot || pendingQuote;

    if (!hasContent || isStreaming) return;

    // Construct user message text
    // 1. Start with pending quote if exists
    let finalUserText = '';
    if (pendingQuote) {
      finalUserText += `> ${pendingQuote}\n\n`;
    }

    // 2. Add user input
    finalUserText += textToSubmit;

    // 3. Handle screenshot - set default message if empty
    if (!finalUserText.trim() && screenshot) {
      finalUserText = 'Please analyze the content in this image.';
    }

    // Capture screenshot for history before clearing it
    const currentScreenshot = screenshot;

    // Text for display in UI (clean, user-friendly)
    const displayText = finalUserText.trim();

    // Text for API (with markers to help model identify current image)
    let apiText = displayText;

    // Enhance specific quick actions with better prompts
    if (displayText === 'Generate full summary') {
      apiText = `Please provide a comprehensive and structured summary of this document. 
Structure the response as follows:
1. **Executive Summary**: A concise overview of the document's purpose and main topic.
2. **Key Concepts/Methodology**: The core ideas, methods, or arguments presented.
3. **Key Findings/Results**: The most important outcomes or data points.
4. **Conclusion**: The final takeaways or implications.

IMPORTANT: When writing mathematical formulas, you MUST use LaTeX formatting:
- Use single dollar signs for inline math: $E = mc^2$
- Use double dollar signs for block math: $$E = mc^2$$
- DO NOT use markdown code blocks (backticks) for formulas.
- Ensure all variables in formulas are properly formatted.

Please use clear headings, bullet points, and professional language.

IMPORTANT: Citation Format
- When citing pages, use [Page X].
- If citing multiple pages, use separate brackets: [Page 1] [Page 2].
- DO NOT merge them like [Page 1, 2].`;
    }

    if (currentScreenshot) {
      apiText = `[Regarding the attached screenshot] ${apiText}`;
    }

    const userMsg: ChatMessage = {
      id: generateId(),
      role: 'user',
      text: displayText, // Show clean text in UI
      image: currentScreenshot, // Store image in message history
      timestamp: Date.now(),
    };

    // For API history, we need to include the marker
    const apiUserMsg: ChatMessage = {
      ...userMsg,
      text: apiText, // Use text with marker for API
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setPendingQuote(null); // Clear pending quote
    setIsStreaming(true);

    // Clear the attached screenshot preview immediately (will reattach on failure)
    if (onScreenshotUsed) onScreenshotUsed();

    const modelMsgId = generateId();
    // Add placeholder for model response
    setMessages((prev) => [
      ...prev,
      {
        id: modelMsgId,
        role: 'model',
        text: '',
        timestamp: Date.now(),
      },
    ]);

    let succeeded = false;
    try {
      // Merge current history + this user message (with API marker), send to backend
      // Note: historical messages in 'messages' use clean display text, but their images are handled in geminiService
      const apiHistory = [...messages.filter((m) => !m.isError), apiUserMsg];
      const result = await streamChatResponse(
        file,
        apiHistory,
        apiText,
        currentScreenshot,
        style,
        (status, _progress) => {
          setProcessingStatus(status);
        }
      );

      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === modelMsgId
            ? {
              ...msg,
              text: result.text,
              usage: result.usage || msg.usage,
            }
            : msg
        )
      );
      if (result.metering) {
        setLastMetering(result.metering);
      }
      succeeded = true;
    } catch (error) {
      console.error(error);
      // Remove the failed user message and the placeholder model message so they don't clutter the history
      setMessages((prev) => prev.filter((msg) => msg.id !== userMsg.id && msg.id !== modelMsgId));

      // Restore user input
      setInput(textToSubmit);

      // Restore quote if it was used
      if (pendingQuote) {
        setPendingQuote(pendingQuote);
      }

      // Show error message
      setErrorMessage('Request failed. Your message has been restored - please try again.');
      // Auto-dismiss error after 4 seconds
      setTimeout(() => setErrorMessage(null), 4000);
    } finally {
      setIsStreaming(false);
      setProcessingStatus('');
      if (!succeeded && currentScreenshot && onReattachScreenshot) {
        onReattachScreenshot(currentScreenshot);
      }
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    executeSubmit(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  // Click handler for citations
  const handleMessageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    // Check if the clicked element is a citation button
    if (target.classList.contains('citation-btn') || target.closest('.citation-btn')) {
      const btn = target.classList.contains('citation-btn') ? target : (target.closest('.citation-btn') as HTMLElement);
      const page = btn.getAttribute('data-page');
      if (page && onJumpToPage) {
        onJumpToPage(parseInt(page, 10));
      }
    }
  };

  const handleAddNoteClick = (msgId: string, text: string) => {
    if (onAddToNotes) {
      onAddToNotes(text, msgId);
    }
  };

  // Helper to render message content
  const renderMessageContent = (msg: ChatMessage, index: number) => {
    // Render sent image if exists
    const imageContent = msg.image ? (
      <div className="mb-2">
        <img src={msg.image} alt="Screenshot" className="max-h-60 rounded-lg border border-slate-200 shadow-sm" />
      </div>
    ) : null;

    if (msg.role === 'user') {
      return (
        <div>
          {imageContent}
          <div className="whitespace-pre-wrap">{msg.text}</div>
        </div>
      );
    }

    // For model, parse markdown
    try {
      // Show progress status if message is empty and we're streaming
      if (!msg.text && isStreaming) {
        return (
          <div className="flex items-center gap-2 text-slate-500">
            <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <span className="animate-pulse">{processingStatus || 'Processing...'}</span>
          </div>
        );
      }

      // Parse markdown with Math support
      let rawHtml = renderMarkdownWithMath(msg.text);

      // 1. Ensure links open in new tab
      rawHtml = rawHtml.replace(/<a /g, '<a target="_blank" rel="noopener noreferrer" ');

      // 2. Replace citations [Page x] (and zh variant) with clickable spans
      // Matches: [Page 1], [Page 12], [第1页], [1页]
      const citationRegex = /\[(?:Page\s*(\d+)|(?:第)?(\d+)页)\]/gi;
      rawHtml = rawHtml.replace(
        citationRegex,
        (_match, p1, p2) => {
          const pageNum = p1 || p2;
          return `<span class="inline-flex items-center justify-center px-1.5 py-0.5 ml-1 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded cursor-pointer hover:bg-red-100 hover:text-red-800 citation-btn select-none transition-colors" data-page="${pageNum}" title="Jump to page ${pageNum}">📄 Page ${pageNum}</span>`;
        }
      );

      // Check if this message is already added to notes
      const isAdded = notes.some(note => note.sourceMessageId === msg.id);

      return (
        <div className="relative group">
          <div
            className="prose prose-sm max-w-none prose-slate prose-p:my-1 prose-headings:my-2 prose-ul:my-1 prose-li:my-0 prose-pre:bg-slate-200 prose-pre:text-slate-800 prose-a:text-red-600 prose-a:underline hover:prose-a:text-red-800"
            dangerouslySetInnerHTML={{ __html: rawHtml }}
            onClick={handleMessageClick}
          />

          {/* Footer Metadata & Actions for Model Messages */}
          {!isStreaming && (
            <div className="mt-3 pt-2 border-t border-slate-200/50 flex justify-between items-center">
              {/* Token Usage Stats */}
              <div className="text-[10px] text-slate-400 flex items-center gap-2">
                {msg.usage ? (
                  (() => {
                    const prompt = msg.usage?.promptTokens ?? 0;
                    const completion = msg.usage?.completionTokens ?? 0;
                    const computedTotal = prompt + completion;
                    const total = computedTotal > 0 ? computedTotal : (msg.usage?.totalTokens ?? 0);
                    return (
                      <span title="Total Tokens">Tokens: {total}</span>
                    );
                  })()
                ) : (
                  <span>AI generated</span>
                )}
              </div>

              {/* Action Toolbar */}
              <button
                onClick={() => {
                  // Construct enriched note content
                  let noteContent = '';
                  // Find related user message (usually the one before)
                  if (index > 0 && messages[index - 1].role === 'user') {
                    const userMsg = messages[index - 1];
                    noteContent += `**Question:**\n${userMsg.text}\n\n`;
                    if (userMsg.image) {
                      noteContent += `![Screenshot](${userMsg.image})\n\n`;
                    }
                  }
                  noteContent += `**Answer:**\n${msg.text}`;

                  handleAddNoteClick(msg.id, noteContent);
                }}
                className={`
                  flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-md transition-all
                  ${isAdded ? 'text-green-600 bg-green-50 cursor-default' : 'text-slate-500 hover:text-red-600 hover:bg-red-50'}
                `}
                disabled={isAdded}
              >
                {isAdded ? (
                  <>
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                    Added!
                  </>
                ) : (
                  <>
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                    </svg>
                    Add to notes
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      );
    } catch (e) {
      return <div className="whitespace-pre-wrap">{msg.text}</div>;
    }
  };

  return (
    <div className="flex flex-col h-full bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
      {/* AI Memory Viewer Modal */}
      {showMemory && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setShowMemory(false)}>
          <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between p-4 border-b border-slate-200">
              <h3 className="text-lg font-semibold text-slate-800 flex items-center gap-2">
                <span className="text-xl">🧠</span> AI Context Memory
              </h3>
              <button onClick={() => setShowMemory(false)} className="text-slate-400 hover:text-slate-600 p-1">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <pre className="text-sm text-slate-700 whitespace-pre-wrap font-mono bg-slate-50 p-4 rounded-lg">
                {getContextMemory(file) || 'No context memory generated yet. Upload a PDF and wait for processing.'}
              </pre>
            </div>
            <div className="p-4 border-t border-slate-200 text-xs text-slate-500">
              This compressed memory is used instead of the full document text to save tokens and improve response quality.
            </div>
          </div>
        </div>
      )}



      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-6 flex flex-col relative">
        {/* Error Toast - Centered in messages area */}
        {errorMessage && (
          <div className="absolute inset-0 flex items-center justify-center z-20 pointer-events-none">
            <div className="pointer-events-auto p-4 bg-red-50 border border-red-200 rounded-xl shadow-lg flex items-center gap-3 animate-in zoom-in-95 fade-in max-w-md">
              <svg className="w-6 h-6 text-red-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="text-sm text-red-700 flex-1">{errorMessage}</span>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-red-400 hover:text-red-600 p-1"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>
        )}
        {messages.length === 0 && (
          <div className="flex-1 flex flex-col items-center justify-center">
            {isPreloading ? (
              /* Beautiful centered loading indicator */
              <div className="bg-white rounded-2xl shadow-lg border border-slate-100 p-8 max-w-sm w-full mx-4">
                <div className="flex flex-col items-center">
                  {/* Animated icon */}
                  <div className="relative mb-6">
                    <div className="w-16 h-16 rounded-full bg-gradient-to-br from-red-100 to-orange-100 flex items-center justify-center">
                      <svg className="w-8 h-8 text-red-500 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                      </svg>
                    </div>
                    {/* Rotating ring */}
                    <div className="absolute inset-0 w-16 h-16">
                      <svg className="w-full h-full animate-spin" viewBox="0 0 64 64" fill="none" style={{ animationDuration: '2s' }}>
                        <circle cx="32" cy="32" r="30" stroke="currentColor" strokeWidth="3" className="text-slate-100" />
                        <path d="M32 2 A30 30 0 0 1 62 32" stroke="currentColor" strokeWidth="3" strokeLinecap="round" className="text-red-500" />
                      </svg>
                    </div>
                  </div>

                  {/* Status text */}
                  <h3 className="text-lg font-semibold text-slate-700 mb-1">Preparing Document</h3>
                  <p className="text-sm text-slate-500 mb-4 text-center">{preloadStatus || 'Loading...'}</p>

                  {/* Progress bar */}
                  {preloadProgress > 0 && (
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-red-500 to-orange-500 transition-all duration-300 ease-out"
                        style={{ width: `${preloadProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Original welcome message */
              <div className="text-slate-400 opacity-60 text-center">
                <svg className="w-16 h-16 mb-4 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
                </svg>
                <p className="text-lg font-medium mb-2">Start a PDF conversation</p>
                <p className="text-sm text-slate-500 mb-6">Ask with text or screenshots—capture exactly what you need.</p>
                <div className="flex flex-wrap justify-center gap-2 max-w-md">
                  {QUICK_ACTIONS.map((action) => (
                    <button
                      key={action}
                      onClick={() => executeSubmit(action)}
                      className="px-4 py-2 bg-white border border-slate-200 rounded-full text-sm text-red-600 hover:bg-red-50 hover:border-red-200 hover:shadow-sm transition-all"
                    >
                      ➜ {action}
                    </button>
                  ))}
                </div>
                {shouldShowRebuild && (
                  <div className="mt-6">
                    <button
                      onClick={handleManualPreload}
                      disabled={isPreloading}
                      className={`px-4 py-2 rounded-lg text-sm font-medium border transition-colors ${
                        isPreloading
                          ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                          : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                      }`}
                      title="Retry initializing document memory"
                    >
                      ↻ Retry initializing document memory
                      {isPreloading && preloadStatus ? ` · ${preloadStatus}` : ''}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {messages.map((msg, index) => (
          <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`\n                max-w-[90%] rounded-2xl px-5 py-3.5 text-sm leading-relaxed shadow-sm\n                ${msg.role === 'user'
                ? 'bg-red-50 text-slate-900 border border-red-200 rounded-br-none'
                : 'bg-slate-50 text-slate-800 border border-slate-200 rounded-bl-none'
                }\n                ${msg.isError ? 'bg-red-50 text-red-600 border border-red-200' : ''}\n              `}
            >
              {renderMessageContent(msg, index)}
            </div>
          </div>
        ))}
        {isStreaming && (
          <div className="flex justify-start">
            <div className="bg-slate-50 border border-slate-200 px-4 py-3 rounded-2xl rounded-bl-none flex items-center space-x-1 shadow-sm">
              <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></div>
              <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></div>
              <div className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input Area */}
      <div className="p-4 border-t border-slate-100 bg-white">
        <form onSubmit={handleSubmit} className="relative">
          {/* Screenshot Preview */}
          {screenshot && (
            <div className="absolute bottom-full left-0 mb-3 ml-1 animate-in slide-in-from-bottom-2 fade-in z-10">
              <div className="relative group inline-block">
                <img src={screenshot} alt="Screenshot" className="h-20 w-auto rounded-lg border-2 border-red-200 shadow-md bg-white" />
                <button
                  type="button"
                  onClick={onScreenshotUsed}
                  className="absolute -top-2 -right-2 bg-slate-800 text-white rounded-full p-1 shadow-sm hover:bg-red-500 transition-colors"
                >
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          )}

          {/* Pending Quote Preview Card */}
          {pendingQuote && (
            <div className="mb-3 animate-in slide-in-from-bottom-2 fade-in">
              <div className="relative bg-slate-50 border-l-4 border-red-500 rounded-r-lg p-3 pr-8 shadow-sm">
                <div className="text-xs font-bold text-red-600 mb-1 flex items-center gap-1">
                  <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" />
                  </svg>
                  Quoted text
                </div>
                <p className="text-sm text-slate-600 italic line-clamp-3 leading-relaxed">"{pendingQuote}"</p>
                <button
                  type="button"
                  onClick={() => setPendingQuote(null)}
                  className="absolute top-2 right-2 text-slate-400 hover:text-red-500 p-1 rounded-md transition-colors"
                  title="Remove quote"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          )}

          <div className="flex items-end gap-2 relative">
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={screenshot ? 'Ask about the screenshot...' : pendingQuote ? 'Ask based on the quote...' : 'Type your question...'}
              className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 pt-3 pb-10 pl-4 pr-12 text-sm text-slate-800 placeholder-slate-400 focus:border-red-500 focus:bg-white focus:outline-none focus:ring-1 focus:ring-red-500 max-h-48 shadow-sm"
              rows={3}
              style={{ minHeight: '80px' }}
            />
            {onStyleChange && (
              <div className="absolute left-2 bottom-2 flex items-center gap-2 z-10">
                <div className="flex items-center bg-slate-50 p-1 rounded-full border border-slate-200 gap-1">
                  <button
                    type="button"
                    onClick={() => onStyleChange('casual')}
                    title="Simple: Explain in plain language with analogies"
                    className={`px-3 py-1.5 text-xs rounded-full font-medium transition-all ${style === 'casual'
                      ? 'bg-orange-500 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white'
                      }`}
                  >
                    Simple
                  </button>
                  <button
                    type="button"
                    onClick={() => onStyleChange('rigorous')}
                    title="Professional: Structured, precise, with citations"
                    className={`px-3 py-1.5 text-xs rounded-full font-medium transition-all ${style === 'rigorous'
                      ? 'bg-red-600 text-white shadow-sm'
                      : 'text-slate-600 hover:bg-white'
                      }`}
                  >
                    Professional
                  </button>
                </div>
              </div>
            )}
            <Button
              type="submit"
              disabled={(!input.trim() && !screenshot && !pendingQuote) || isStreaming}
              className="absolute right-2 bottom-2 !p-2 !h-8 !w-8 rounded-lg"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h14M12 5l7 7-7 7" />
              </svg>
            </Button>
          </div>
        </form>
      </div>

      <div className="px-4 pb-3 text-center text-xs text-slate-400 bg-white flex items-center justify-center gap-3">
        <span>AI-generated responses. Please verify important information.</span>
        {getContextMemory(file) && (
          <button
            onClick={() => setShowMemory(true)}
            className="text-slate-300 hover:text-slate-500 transition-colors"
            title="View AI Context Memory"
          >
            Memory
          </button>
        )}
      </div>
    </div>
  );
};
