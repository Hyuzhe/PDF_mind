import React, { useRef, useState } from 'react';
import { UploadedFile } from '../types';
import { readFileAsBase64 } from '../utils';
import { Button } from './Button';
import * as pdfjsLib from 'pdfjs-dist';
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.js?url';

// Setup PDF.js worker
if (typeof window !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
}

const MAX_PAGES = 50; // Must match geminiService.ts PDF_MAX_PAGES

interface FileUploaderProps {
  onFileSelect: (file: UploadedFile) => void;
}

type ProcessingStatus =
  | 'idle'
  | 'reading'
  | 'checking_pages'
  | 'ready';

const statusMessages: Record<ProcessingStatus, string> = {
  idle: '',
  reading: 'Reading file...',
  checking_pages: 'Checking page count...',
  ready: 'Ready!',
};

export const FileUploader: React.FC<FileUploaderProps> = ({ onFileSelect }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<ProcessingStatus>('idle');

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const processFile = async (file: File) => {
    setError(null);
    setStatus('reading');

    // Strict PDF check
    const isPDF = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    if (!isPDF) {
      setError('Only PDF files are supported.');
      setStatus('idle');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError('File too large. Please upload files under 10MB.');
      setStatus('idle');
      return;
    }

    try {
      // Read file to check page count
      setStatus('checking_pages');
      const arrayBuffer = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

      if (pdf.numPages > MAX_PAGES) {
        setError(`PDF has ${pdf.numPages} pages. Maximum allowed is ${MAX_PAGES} pages.`);
        setStatus('idle');
        return;
      }

      // Read file as base64
      const fileData = await readFileAsBase64(file);

      setStatus('ready');

      // Small delay to show "Ready!" status
      setTimeout(() => {
        onFileSelect(fileData);
        setStatus('idle');
      }, 300);
    } catch (err) {
      console.error(err);
      setError('Failed to read file, please try again.');
      setStatus('idle');
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      processFile(e.dataTransfer.files[0]);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      processFile(e.target.files[0]);
    }
  };

  const isLoading = status !== 'idle' && status !== 'ready';

  return (
    <div className="w-full max-w-xl mx-auto mt-10">
      <div
        className={`
          relative border-2 border-dashed rounded-2xl p-12 text-center transition-all duration-300
          flex flex-col items-center justify-center gap-4
          ${isDragging
            ? 'border-red-500 bg-red-50/50 scale-[1.02]'
            : 'border-slate-300 bg-white hover:border-red-400 hover:bg-red-50/10'
          }
        `}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mb-2">
          {isLoading ? (
            <svg className="w-8 h-8 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
          ) : (
            <svg className="w-9 h-9" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
            </svg>
          )}
        </div>

        <div>
          <h3 className="text-lg font-semibold text-slate-800">Upload a PDF</h3>
          {status !== 'idle' ? (
            <p className="text-blue-600 mt-1 animate-pulse">{statusMessages[status]}</p>
          ) : (
            <p className="text-slate-500 mt-1">Supports standard PDFs and scanned files</p>
          )}
          <p className="text-xs text-slate-400 mt-1">Max: 10MB / {MAX_PAGES} pages</p>
        </div>

        <input
          type="file"
          ref={inputRef}
          onChange={handleInputChange}
          accept=".pdf,application/pdf"
          className="hidden"
          disabled={isLoading}
        />

        <Button
          onClick={() => inputRef.current?.click()}
          className="!bg-red-600 hover:!bg-red-700"
          disabled={isLoading}
        >
          {isLoading ? 'Processing...' : 'Choose File'}
        </Button>

        {error && (
          <div className="absolute bottom-4 left-0 right-0 text-center text-red-500 text-sm font-medium animate-pulse">
            {error}
          </div>
        )}


      </div>

      <div className="mt-8 text-center text-slate-400 text-sm">
      </div>
    </div>
  );
};
