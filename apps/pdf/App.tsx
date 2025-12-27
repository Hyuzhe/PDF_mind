import React, { useState } from 'react';
import { FileUploader } from './components/FileUploader';
import { ChatView } from './components/ChatView';
import { ExtractView } from './components/ExtractView';
import { NotesView } from './components/NotesView';
import { DocumentPreview } from './components/DocumentPreview';
import { UploadedFile, AppMode, Note } from './types';
import { generateId } from './utils';
import type { ChatStyle } from './services/geminiService';
import { preloadPdfText } from './services/geminiService';

const App: React.FC = () => {
  const [currentFile, setCurrentFile] = useState<UploadedFile | null>(null);
  const [mode, setMode] = useState<AppMode>(AppMode.UPLOAD);

  // Preloading state
  const [isPreloading, setIsPreloading] = useState(false);
  const [preloadStatus, setPreloadStatus] = useState<string>('');
  const [preloadProgress, setPreloadProgress] = useState<number>(0);

  // State to hold screenshot image data (base64) selected in the preview
  const [screenshot, setScreenshot] = useState<string | undefined>(undefined);

  // State for page navigation from citations
  const [jumpToPage, setJumpToPage] = useState<number | null>(null);

  // State for text quotes from the document
  const [quote, setQuote] = useState<string | null>(null);

  // State for Notes
  const [notes, setNotes] = useState<Note[]>([]);

  // State for chat style selection (rigorous vs casual)
  // Default to rigorous
  const [chatStyle, setChatStyle] = useState<ChatStyle>('casual');

  const runPreload = async (file: UploadedFile, force = false) => {
    setIsPreloading(true);
    setPreloadStatus(force ? 'Rebuilding memory...' : 'Preparing document...');
    setPreloadProgress(0);

    try {
      await preloadPdfText(
        file,
        (status, progress) => {
          setPreloadStatus(status);
          if (progress !== undefined) {
            setPreloadProgress(progress);
          }
        },
        force
      );
      setPreloadStatus('Ready!');
    } catch (error) {
      console.error('Preload failed:', error);
      setPreloadStatus('Preload failed, will extract on first query');
    } finally {
      setTimeout(() => {
        setIsPreloading(false);
        setPreloadStatus('');
        setPreloadProgress(0);
      }, 1500);
    }
  };

  const handleFileSelect = async (file: UploadedFile) => {
    setCurrentFile(file);
    setMode(AppMode.CHAT);

    // Start preloading text extraction in background
    await runPreload(file);
  };

  const handleReset = () => {
    setCurrentFile(null);
    setMode(AppMode.UPLOAD);
    setScreenshot(undefined);
    setJumpToPage(null);
    setQuote(null);
    setNotes([]); // Clear notes on file reset
  };

  const handleScreenshotCapture = (imageData: string) => {
    setMode(AppMode.CHAT);
    setScreenshot(imageData);
  };

  const handleQuote = (text: string) => {
    setMode(AppMode.CHAT);
    setQuote(text);
  };

  const handleJumpToPage = (page: number) => {
    setJumpToPage(page);
    // Optional: Auto switch to chat mode if not already (though usually we are in chat when clicking citations)
  };

  const handleAddToNotes = (content: string, sourceMessageId?: string) => {
    const newNote: Note = {
      id: generateId(),
      content,
      timestamp: Date.now(),
      sourceMessageId
    };
    setNotes(prev => [...prev, newNote]);
  };

  const handleUpdateNote = (id: string, newContent: string) => {
    setNotes(prev => prev.map(note =>
      note.id === id ? { ...note, content: newContent } : note
    ));
  };

  const handleDeleteNote = (id: string) => {
    setNotes(prev => prev.filter(n => n.id !== id));
  };

  const handleManualPreload = async () => {
    if (!currentFile || isPreloading) return;
    await runPreload(currentFile, true);
  };

  // Resizing state
  const [sidebarWidth, setSidebarWidth] = useState<number>(50); // Percentage
  const [isResizing, setIsResizing] = useState(false);

  const startResizing = React.useCallback(() => {
    setIsResizing(true);
  }, []);

  const stopResizing = React.useCallback(() => {
    setIsResizing(false);
  }, []);

  const resize = React.useCallback(
    (mouseMoveEvent: MouseEvent) => {
      if (isResizing) {
        const newWidth = (mouseMoveEvent.clientX / window.innerWidth) * 100;
        if (newWidth > 20 && newWidth < 80) {
          setSidebarWidth(newWidth);
        }
      }
    },
    [isResizing]
  );

  React.useEffect(() => {
    window.addEventListener("mousemove", resize);
    window.addEventListener("mouseup", stopResizing);
    return () => {
      window.removeEventListener("mousemove", resize);
      window.removeEventListener("mouseup", stopResizing);
    };
  }, [resize, stopResizing]);

  return (
    <div className="h-screen w-full flex flex-col bg-slate-50 relative">

      {/* Main Content */}
      <main className="flex-1 overflow-hidden relative">
        {mode === AppMode.UPLOAD || !currentFile ? (
          <div className="h-full flex flex-col items-center justify-center p-6 bg-slate-50">
            <div className="text-center mb-8">
              <h2 className="text-3xl font-bold text-slate-900 mb-3">PdfMind: Intelligent PDF Copilot</h2>
              <p className="text-slate-600 max-w-lg mx-auto">
                Upload your PDF (scans supported). We’ll show a split view: left for preview, right for deep Q&A, screenshot analysis, and data extraction.
              </p>
            </div>
            <FileUploader onFileSelect={handleFileSelect} />
          </div>
        ) : (
          <div className="flex flex-col md:flex-row w-full h-full">
            {/* LEFT COLUMN: Document Preview */}
            <div 
              className="w-full md:h-full border-b md:border-b-0 md:border-r border-slate-200 bg-slate-100 flex flex-col relative"
              style={{ width: window.innerWidth >= 768 ? `${sidebarWidth}%` : '100%' }}
            >
              <DocumentPreview
                file={currentFile}
                onScreenshot={handleScreenshotCapture}
                onQuote={handleQuote}
                onReset={handleReset}
                jumpToPage={jumpToPage}
              />
            </div>

            {/* RESIZER HANDLE (Desktop only) */}
            <div
              className="hidden md:flex w-1 bg-slate-200 hover:bg-blue-400 cursor-col-resize items-center justify-center z-50 transition-colors"
              onMouseDown={startResizing}
            >
              <div className="h-8 w-1 bg-slate-300 rounded-full" />
            </div>

            {/* RIGHT COLUMN: AI Interaction */}
            <div className="flex-1 h-1/2 md:h-full flex flex-col bg-white overflow-hidden">
              {/* Tabs (match left toolbar height) */}
              <div className="h-14 flex items-center justify-center border-b border-slate-100 px-4 shrink-0 bg-white z-10">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setMode(AppMode.CHAT)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${mode === AppMode.CHAT
                      ? 'bg-red-50 text-red-700 ring-1 ring-red-200'
                      : 'text-slate-600 hover:bg-slate-50'
                      }`}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z" />
                    </svg>
                    Q&A
                  </button>
                  <button
                    onClick={() => setMode(AppMode.NOTES)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${mode === AppMode.NOTES
                      ? 'bg-red-50 text-red-700 ring-1 ring-red-200'
                      : 'text-slate-600 hover:bg-slate-50'
                      }`}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>
                    Notes
                    {notes.length > 0 && (
                      <span className="bg-red-100 text-red-700 text-[10px] px-1.5 py-0.5 rounded-full">{notes.length}</span>
                    )}
                  </button>
                  <button
                    onClick={() => setMode(AppMode.EXTRACT)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${mode === AppMode.EXTRACT
                      ? 'bg-red-50 text-red-700 ring-1 ring-red-200'
                      : 'text-slate-600 hover:bg-slate-50'
                      }`}
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                    </svg>
                    Table Extraction
                  </button>
                </div>
              </div>

              {/* View Content */}
              <div className="flex-1 overflow-hidden p-4 bg-slate-50 relative">
                <div className={`h-full w-full flex flex-col ${mode === AppMode.CHAT ? 'block' : 'hidden'}`}>
                  <ChatView
                    file={currentFile}
                    screenshot={screenshot}
                    quote={quote}
                    onScreenshotUsed={() => setScreenshot(undefined)}
                    onReattachScreenshot={(img) => setScreenshot(img)}
                    onQuoteUsed={() => setQuote(null)}
                    onJumpToPage={handleJumpToPage}
                    onAddToNotes={handleAddToNotes}
                    notes={notes}
                    style={chatStyle}
                    onStyleChange={setChatStyle}
                    isPreloading={isPreloading}
                    preloadStatus={preloadStatus}
                    preloadProgress={preloadProgress}
                    onManualPreload={handleManualPreload}
                  />
                </div>

                <div className={`h-full w-full flex flex-col ${mode === AppMode.NOTES ? 'block' : 'hidden'}`}>
                  <NotesView
                    notes={notes}
                    onDeleteNote={handleDeleteNote}
                    onUpdateNote={handleUpdateNote}
                  />
                </div>

                <div className={`h-full w-full flex flex-col ${mode === AppMode.EXTRACT ? 'block' : 'hidden'}`}>
                  <ExtractView file={currentFile} />
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default App;
