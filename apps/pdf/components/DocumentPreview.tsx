import React, { useEffect, useState, useRef } from 'react';
import { UploadedFile } from '../types';
import { base64ToBlobUrl, formatFileSize } from '../utils';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.js?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';

// Use locally bundled PDF.js worker instead of CDN
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
}

interface DocumentPreviewProps {
  file: UploadedFile;
  onScreenshot: (imageData: string) => void;
  onQuote?: (text: string) => void;
  onReset: () => void;
  jumpToPage?: number | null;
}

export const DocumentPreview: React.FC<DocumentPreviewProps> = ({ file, onScreenshot, onQuote, onReset, jumpToPage }) => {
  const [blobUrl, setBlobUrl] = useState<string>('');
  const [isScreenshotMode, setIsScreenshotMode] = useState(false);
  
  // PDF State
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  // Track which page currently has the active selection to clear others
  const [activeSelectionPage, setActiveSelectionPage] = useState<number | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  // Scroll handler for page jumping
  useEffect(() => {
    if (jumpToPage && jumpToPage > 0 && pdfDoc) {
      const pageElement = document.getElementById(`pdf-page-${jumpToPage}`);
      if (pageElement) {
        pageElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
        pageElement.classList.add('ring-4', 'ring-red-400');
        setTimeout(() => {
          pageElement.classList.remove('ring-4', 'ring-red-400');
        }, 2000);
      }
    }
  }, [jumpToPage, pdfDoc]);

  useEffect(() => {
    // Reset state
    setBlobUrl('');
    setPdfDoc(null);
    setNumPages(0);
    setPdfError(null);
    setPdfLoading(false);
    setIsScreenshotMode(false);
    setActiveSelectionPage(null);

    // Force PDF check logic
    const isPDF = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    if (isPDF) {
      const url = base64ToBlobUrl(file.data, file.type);
      setBlobUrl(url);
      setPdfLoading(true);
      const loadPdf = () => {
        const loadingTask = pdfjsLib.getDocument(url);
        loadingTask.promise.then((pdf: PDFDocumentProxy) => {
          setPdfDoc(pdf);
          setNumPages(pdf.numPages);
          setPdfLoading(false);
        }, (reason: any) => {
          console.error('PDF load error:', reason);
          setPdfError('Unable to parse PDF: ' + (reason?.message || 'Unknown error'));
          setPdfLoading(false);
        });
      };
      loadPdf();
    } else {
        setPdfError('Only PDF files can be previewed');
    }

    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [file]);

  // Handle capture from child page
  const handleCapture = (dataUrl: string) => {
    onScreenshot(dataUrl);
    setIsScreenshotMode(false); // Exit mode after capture
  };

  // Zoom State
  const [zoomScale, setZoomScale] = useState(1.0);

  const handleZoomIn = () => setZoomScale(prev => Math.min(prev + 0.05, 3.0));
  const handleZoomOut = () => setZoomScale(prev => Math.max(prev - 0.05, 0.5));
  const handleZoomReset = () => setZoomScale(1.0);

  // Page Tracking
  const [currentPage, setCurrentPage] = useState(1);
  const observerRef = useRef<IntersectionObserver | null>(null);

  useEffect(() => {
    // Setup IntersectionObserver to track current page
    const options = {
      root: containerRef.current,
      rootMargin: '-40% 0px -40% 0px', // Trigger when page is in middle 20% of viewport
      threshold: 0.1
    };

    observerRef.current = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          const pageNum = parseInt(entry.target.id.replace('pdf-page-', ''));
          if (!isNaN(pageNum)) {
            setCurrentPage(pageNum);
          }
        }
      });
    }, options);

    // Observe all pages
    if (pdfDoc && !pdfLoading) {
      for (let i = 1; i <= numPages; i++) {
        const el = document.getElementById(`pdf-page-${i}`);
        if (el) observerRef.current.observe(el);
      }
    }

    return () => observerRef.current?.disconnect();
  }, [pdfDoc, pdfLoading, numPages]);

  const scrollToPage = (page: number) => {
    if (page < 1 || page > numPages) return;
    const el = document.getElementById(`pdf-page-${page}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setCurrentPage(page);
    }
  };

  const handleFitWidth = () => {
    if (containerRef.current) {
      const containerWidth = containerRef.current.clientWidth - 48; // -48 for padding
      const baseWidth = 896; // 56rem = 896px (max-w-4xl)
      const newScale = containerWidth / baseWidth;
      setZoomScale(Math.min(Math.max(newScale, 0.5), 3.0));
    }
  };

  return (
    <div className="h-full w-full bg-[#eeeeee] flex flex-col relative group" ref={containerRef}>
      {/* Toolbar */}
      <div className="h-14 bg-white text-slate-800 flex items-center px-4 justify-between shrink-0 z-30 shadow-sm border-b border-slate-200">
        
        {/* Left Side: File Info Pill */}
        <div className="flex items-center gap-4 bg-slate-50 px-4 py-1.5 rounded-full border border-slate-200">
           <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
           <span className="text-sm font-medium text-slate-700 truncate max-w-[150px] md:max-w-[200px]" title={file.name}>{file.name}</span>
           <span className="text-xs text-slate-400 border-l border-slate-300 pl-3 whitespace-nowrap">{formatFileSize(file.size)}</span>
           <button 
             type="button"
             onClick={onReset} 
             className="ml-2 p-1 rounded-full text-slate-400 hover:text-red-500 hover:bg-slate-200 transition-colors"
             title="Close / switch file"
           >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
           </button>
        </div>
        
        {/* Right Side: Actions */}
        <div className="flex items-center gap-4">
          {pdfDoc && (
            <button
              onClick={() => setIsScreenshotMode(!isScreenshotMode)}
              className={`px-3 py-1.5 text-xs rounded-full transition-all flex items-center gap-1.5 font-medium border shadow-sm ${
                isScreenshotMode 
                  ? 'bg-red-600 text-white border-red-600' 
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 hover:text-red-600 hover:border-red-300'
              }`}
            >
              {isScreenshotMode ? (
                <>
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                  Exit screenshot
                </>
              ) : (
                <>
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                  Screenshot question
                </>
              )}
            </button>
          )}
        </div>
      </div>
      
      {/* Content Area */}
      <div className="flex-1 overflow-auto relative bg-[#eeeeee] p-4 scroll-smooth">
        <div className="flex flex-col items-center gap-4 min-h-full">
          
          {/* PDF RENDERER */}
            <>
                {pdfLoading && (
                    <div className="flex flex-col items-center justify-center mt-20 text-slate-500">
                    <svg className="animate-spin h-8 w-8 mb-2 text-red-500" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none"></circle>
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    <p>Rendering PDF...</p>
                    </div>
                )}
                
                {pdfError && (
                    <div className="text-red-500 mt-10 bg-white p-4 rounded-lg shadow-sm text-center max-w-md border border-red-100">
                    <p className="font-bold mb-1">Preview error</p>
                    <p className="text-sm">{pdfError}</p>
                    </div>
                )}

                {!pdfLoading && !pdfError && pdfDoc && (
                    Array.from({ length: numPages }, (_, index) => (
                    <PdfPage 
                        key={index} 
                        pageNumber={index + 1} 
                        pdfDoc={pdfDoc} 
                        isScreenshotMode={isScreenshotMode}
                        onCapture={handleCapture}
                        activeSelectionPage={activeSelectionPage}
                        setActiveSelectionPage={setActiveSelectionPage}
                        scale={zoomScale}
                    />
                    ))
                )}
            </>
        </div>
      </div>
      
      {/* Floating Toolbar (Light Capsule Style) */}
      {pdfDoc && !pdfLoading && (
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-4 bg-white/90 backdrop-blur shadow-lg border border-slate-200 rounded-full px-4 py-2 z-40 text-slate-600">
          
          {/* Pagination */}
          <div className="flex items-center gap-2 border-r border-slate-200 pr-4">
            <button 
              onClick={() => scrollToPage(currentPage - 1)}
              disabled={currentPage <= 1}
              className="p-1 hover:text-slate-900 hover:bg-slate-100 rounded-full disabled:opacity-30 transition-colors"
              title="Previous Page"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <span className="text-sm font-mono min-w-[3rem] text-center select-none">
              <span className="text-slate-900 font-bold">{currentPage}</span>
              <span className="text-slate-400 mx-1">/</span>
              <span className="text-slate-500">{numPages}</span>
            </span>
            <button 
              onClick={() => scrollToPage(currentPage + 1)}
              disabled={currentPage >= numPages}
              className="p-1 hover:text-slate-900 hover:bg-slate-100 rounded-full disabled:opacity-30 transition-colors"
              title="Next Page"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>

          {/* Zoom Controls */}
          <div className="flex items-center gap-2">
            <button 
              onClick={handleZoomOut}
              className="p-1 hover:text-slate-900 hover:bg-slate-100 rounded-full transition-colors"
              title="Zoom Out"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 12H4" /></svg>
            </button>
            
            <span className="text-xs font-mono w-10 text-center select-none text-slate-500">{Math.round(zoomScale * 100)}%</span>
            
            <button 
              onClick={handleZoomIn}
              className="p-1 hover:text-slate-900 hover:bg-slate-100 rounded-full transition-colors"
              title="Zoom In"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
            </button>

            {/* Separator */}
            <div className="w-px h-4 bg-slate-200 mx-1"></div>

            {/* Fit Width Button */}
            <button 
              onClick={handleFitWidth}
              className="p-1 hover:text-slate-900 hover:bg-slate-100 rounded-full transition-colors flex items-center justify-center"
              title="Fit Width"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 8h16M4 16h16M10 8v8m4-8v8" /> 
              </svg>
            </button>
          </div>
        </div>
      )}

      {isScreenshotMode && (
         <div className="absolute top-16 left-1/2 -translate-x-1/2 bg-slate-800 text-white text-xs px-4 py-2 rounded-full shadow-lg z-50 pointer-events-none animate-in fade-in slide-in-from-top-4">
            Drag to select; move/resize is supported
         </div>
      )}
    </div>
  );
};

// --- Sub-components & Types for Advanced Cropping ---

type HandleType = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';
type InteractionMode = 'idle' | 'drawing' | 'moving' | 'resizing';

interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const PdfPage: React.FC<{ 
  pageNumber: number; 
  pdfDoc: PDFDocumentProxy;
  isScreenshotMode: boolean;
  onCapture: (dataUrl: string) => void;
  activeSelectionPage: number | null;
  setActiveSelectionPage: (page: number | null) => void;
  scale: number;
}> = ({ pageNumber, pdfDoc, isScreenshotMode, onCapture, activeSelectionPage, setActiveSelectionPage, scale }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<any>(null);
  const renderIdRef = useRef(0);
  
  // Advanced Selection State
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [interactionMode, setInteractionMode] = useState<InteractionMode>('idle');
  const [activeHandle, setActiveHandle] = useState<HandleType | null>(null);
  
  // Refs for drag calculations to avoid closure staleness
  const dragStartRef = useRef<{ clientX: number, clientY: number } | null>(null);
  const initialRectRef = useRef<CropRect | null>(null);

  useEffect(() => {
    let cancelled = false;
    const currentRenderId = ++renderIdRef.current;

    const renderPage = async () => {
      const container = containerRef.current;
      if (!container) return;

      // Always use a fresh canvas element per render to avoid overlapping render on same canvas.
      const canvas = document.createElement('canvas');
      canvas.className = 'block w-full h-auto pointer-events-none';
      const existingCanvas = container.querySelector('canvas');
      if (existingCanvas) {
        existingCanvas.replaceWith(canvas);
      } else {
        container.insertBefore(canvas, container.firstChild || null);
      }
      canvasRef.current = canvas;

      try {
      // If previous render is not finished, cancel and wait to avoid concurrent render on same canvas
        if (renderTaskRef.current) {
          try {
            renderTaskRef.current.cancel();
            await renderTaskRef.current.promise.catch(() => null);
          } catch {
            /* ignore cancel error */
          } finally {
            renderTaskRef.current = null;
          }
        }

        const page = await pdfDoc.getPage(pageNumber);
        // Abort if a newer render started while awaiting.
        if (cancelled || currentRenderId !== renderIdRef.current) return;

        // High quality scale - increased to 2.5 for sharper text
        const viewportRaw = page.getViewport({ scale: 2.5 });

        const context = canvas.getContext('2d');
        if (!context) return;

        canvas.height = viewportRaw.height;
        canvas.width = viewportRaw.width;

        const renderContext = {
          canvasContext: context,
          viewport: viewportRaw,
        };

        const task = page.render(renderContext as any);
        renderTaskRef.current = task;
        await task.promise;
        if (!cancelled && currentRenderId === renderIdRef.current) {
          renderTaskRef.current = null;
        }
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') {
          console.error('Page render error:', err);
        }
      }
    };

    renderPage();

    return () => {
      cancelled = true;
      // Invalidate any in-flight awaits for this render.
      renderIdRef.current += 1;
      if (renderTaskRef.current && typeof renderTaskRef.current.cancel === 'function') {
        try {
          renderTaskRef.current.cancel();
        } catch {
          /* ignore */
        } finally {
          renderTaskRef.current = null;
        }
      }
    };
  }, [pageNumber, pdfDoc]);

  // Reset selection when mode changes or another page is selected
  useEffect(() => {
    if (!isScreenshotMode) {
      setCropRect(null);
      setInteractionMode('idle');
    } else if (activeSelectionPage !== pageNumber) {
      setCropRect(null); // Clear selection if another page is active
    }
  }, [isScreenshotMode, activeSelectionPage, pageNumber]);

  const getContainerRect = () => containerRef.current?.getBoundingClientRect();

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!isScreenshotMode || !containerRef.current) return;
    
    // Check if clicking on a handle (via data attribute)
    const target = e.target as HTMLElement;
    const handleType = target.getAttribute('data-handle') as HandleType | null;
    const isInsideBox = target.closest('.crop-box');

    e.preventDefault();
    e.stopPropagation();

    const rect = getContainerRect();
    if (!rect) return;

    // Set this page as active, clearing others
    setActiveSelectionPage(pageNumber);

    dragStartRef.current = { clientX: e.clientX, clientY: e.clientY };
    
    if (handleType && cropRect) {
      // START RESIZING
      setInteractionMode('resizing');
      setActiveHandle(handleType);
      initialRectRef.current = { ...cropRect };
    } else if (isInsideBox && cropRect) {
      // START MOVING
      setInteractionMode('moving');
      initialRectRef.current = { ...cropRect };
    } else {
      // START NEW DRAWING (Clears existing if clicking outside)
      setInteractionMode('drawing');
      const startX = e.clientX - rect.left;
      const startY = e.clientY - rect.top;
      
      // Initialize zero-size rect
      const newRect = { x: startX, y: startY, width: 0, height: 0 };
      setCropRect(newRect);
      initialRectRef.current = newRect;
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (interactionMode === 'idle' || !dragStartRef.current || !initialRectRef.current || !containerRef.current) return;

    const container = containerRef.current.getBoundingClientRect();
    const deltaX = e.clientX - dragStartRef.current.clientX;
    const deltaY = e.clientY - dragStartRef.current.clientY;
    const initial = initialRectRef.current;

    if (interactionMode === 'moving') {
      // Calculate new position
      let newX = initial.x + deltaX;
      let newY = initial.y + deltaY;

      // Clamp to boundaries
      newX = Math.max(0, Math.min(newX, container.width - initial.width));
      newY = Math.max(0, Math.min(newY, container.height - initial.height));

      setCropRect({ ...initial, x: newX, y: newY });
    } 
    else if (interactionMode === 'drawing') {
      const currentX = e.clientX - container.left;
      const currentY = e.clientY - container.top;

      // Calculate new rect based on start point (initial.x/y) and current point
      const x = Math.min(initial.x, currentX);
      const y = Math.min(initial.y, currentY);
      const width = Math.abs(currentX - initial.x);
      const height = Math.abs(currentY - initial.y);

      // Clamp to container
      const clampedX = Math.max(0, x);
      const clampedY = Math.max(0, y);
      const clampedW = Math.min(width, container.width - clampedX);
      const clampedH = Math.min(height, container.height - clampedY);

      setCropRect({ x: clampedX, y: clampedY, width: clampedW, height: clampedH });
    }
    else if (interactionMode === 'resizing' && activeHandle) {
      let { x, y, width, height } = initial;

      // Adjust based on handle
      if (activeHandle.includes('e')) width += deltaX;
      if (activeHandle.includes('s')) height += deltaY;
      if (activeHandle.includes('w')) {
        width -= deltaX;
        x += deltaX;
      }
      if (activeHandle.includes('n')) {
        height -= deltaY;
        y += deltaY;
      }

      // Flip correction if dimensions go negative
      if (width < 0) {
        x += width;
        width = Math.abs(width);
      }
      if (height < 0) {
        y += height;
        height = Math.abs(height);
      }

      setCropRect({ x, y, width, height });
    }
  };

  const handleMouseUp = () => {
    setInteractionMode('idle');
    setActiveHandle(null);
    dragStartRef.current = null;
    initialRectRef.current = null;
  };

  const confirmCapture = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!cropRect || !canvasRef.current) return;

    if (cropRect.width < 5 || cropRect.height < 5) return;

    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    const sourceX = cropRect.x * scaleX;
    const sourceY = cropRect.y * scaleY;
    const sourceW = cropRect.width * scaleX;
    const sourceH = cropRect.height * scaleY;

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = sourceW;
    tempCanvas.height = sourceH;
    const ctx = tempCanvas.getContext('2d');
    
    if (ctx) {
      ctx.drawImage(canvas, sourceX, sourceY, sourceW, sourceH, 0, 0, sourceW, sourceH);
      const dataUrl = tempCanvas.toDataURL('image/png');
      onCapture(dataUrl);
    }
  };

  return (
    <div 
      id={`pdf-page-${pageNumber}`}
      ref={containerRef}
      className={`bg-white shadow-md rounded-sm overflow-hidden mx-auto mb-4 last:mb-0 relative select-none transition-all duration-300 ${isScreenshotMode ? 'cursor-crosshair' : ''}`}
      style={{ width: `calc(56rem * ${scale})`, maxWidth: 'none' }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* canvas is dynamically created in effect to avoid pdf.js concurrency issues */}
      
      {/* Crop Overlay */}
      {isScreenshotMode && cropRect && cropRect.width > 0 && cropRect.height > 0 && (
        <div 
          className="crop-box absolute border-2 border-red-600 bg-red-500/10 z-10 group cursor-move"
          style={{ 
            left: cropRect.x, 
            top: cropRect.y, 
            width: cropRect.width, 
            height: cropRect.height 
          }}
        >
          {/* Resize Handles */}
          {/* Corners */}
          <div data-handle="nw" className="absolute -top-1.5 -left-1.5 w-3 h-3 bg-white border border-red-600 cursor-nw-resize z-20" />
          <div data-handle="ne" className="absolute -top-1.5 -right-1.5 w-3 h-3 bg-white border border-red-600 cursor-ne-resize z-20" />
          <div data-handle="sw" className="absolute -bottom-1.5 -left-1.5 w-3 h-3 bg-white border border-red-600 cursor-sw-resize z-20" />
          <div data-handle="se" className="absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-white border border-red-600 cursor-se-resize z-20" />
          
          {/* Edges */}
          <div data-handle="n" className="absolute -top-1 left-1/2 -translate-x-1/2 w-4 h-2 bg-transparent cursor-n-resize z-20" />
          <div data-handle="s" className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-4 h-2 bg-transparent cursor-s-resize z-20" />
          <div data-handle="w" className="absolute top-1/2 -translate-y-1/2 -left-1 h-4 w-2 bg-transparent cursor-w-resize z-20" />
          <div data-handle="e" className="absolute top-1/2 -translate-y-1/2 -right-1 h-4 w-2 bg-transparent cursor-e-resize z-20" />

          {/* Action Toolbar (Attached to bottom right of selection) */}
          <div 
             className="absolute -bottom-12 right-0 flex gap-2 z-30 animate-in fade-in zoom-in-95 duration-200"
             onMouseDown={(e) => e.stopPropagation()} 
          >
             <button
               onClick={() => { setCropRect(null); setActiveSelectionPage(null); }} // Cancel Selection
               className="bg-white text-slate-600 p-1.5 rounded-full shadow-lg border border-slate-200 hover:text-red-600 hover:bg-slate-50"
               title="Cancel selection"
             >
               <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
             </button>
             <button
               onClick={confirmCapture}
               className="bg-red-600 text-white text-xs font-bold px-4 py-1.5 rounded-full shadow-lg hover:bg-red-700 transition-colors flex items-center gap-1 whitespace-nowrap"
             >
               <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
               Send screenshot
             </button>
          </div>
        </div>
      )}
    </div>
  );
};
