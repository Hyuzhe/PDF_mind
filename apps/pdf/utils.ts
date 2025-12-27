import { UploadedFile } from './types';

// Helper to infer mime type from extension if system fails
const inferMimeType = (filename: string, originalType: string): string => {
  // Always favor explicit PDF type or extension
  if (originalType === 'application/pdf') return 'application/pdf';
  const ext = filename.split('.').pop()?.toLowerCase();
  if (ext === 'pdf') return 'application/pdf';
  
  // Default fallback for this app is PDF
  return 'application/pdf';
};

// Converts a File object to a base64 string
export const readFileAsBase64 = (file: File): Promise<UploadedFile> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // Remove the data URL prefix (e.g., "data:application/pdf;base64,")
      const base64Data = result.split(',')[1];
      resolve({
        name: file.name,
        type: inferMimeType(file.name, file.type), // Use inferred type
        data: base64Data,
        size: file.size,
      });
    };
    reader.onerror = (error) => reject(error);
    reader.readAsDataURL(file);
  });
};

// Formats bytes to human-readable string
export const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

// Generates a simple unique ID
export const generateId = (): string => {
  return Math.random().toString(36).substring(2, 9) + Date.now().toString(36);
};

// Converts Base64 string back to Blob URL for preview
export const base64ToBlobUrl = (base64: string, type: string): string => {
  try {
    const byteCharacters = atob(base64);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type });
    return URL.createObjectURL(blob);
  } catch (e) {
    console.error("Error converting base64 to blob", e);
    return '';
  }
};

// Decode Base64 to UTF-8 String (Handles Chinese characters correctly)
export const base64ToText = (base64: string): string => {
  try {
    const binaryString = atob(base64);
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch (e) {
    console.error("Error decoding base64 to text", e);
    return "Unable to read file content";
  }
};

// Trigger a browser download for text content
export const downloadFile = (content: string, filename: string, mimeType: string) => {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

import { marked } from 'marked';
import katex from 'katex';

// Helper to render markdown with LaTeX math support
export const renderMarkdownWithMath = (text: string) => {
  // 1. Protect math formulas
  const mathBlocks: string[] = [];
  const mathInlines: string[] = [];
  
  // Replace block math $$...$$ with placeholder
  // Use a placeholder that won't be interpreted as markdown (avoid underscores at start/end)
  let protectedText = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => {
    mathBlocks.push(tex);
    return `%%%MATH-BLOCK-${mathBlocks.length - 1}%%%`;
  });

  // Replace inline math $...$ with placeholder
  protectedText = protectedText.replace(/\$([^$\n]+?)\$/g, (_, tex) => {
    mathInlines.push(tex);
    return `%%%MATH-INLINE-${mathInlines.length - 1}%%%`;
  });

  // 2. Parse Markdown
  let rawHtml = marked.parse(protectedText, { breaks: true, gfm: true }) as string;

  // 3. Restore and render math
  // Restore blocks
  rawHtml = rawHtml.replace(/%%%MATH-BLOCK-(\d+)%%%/g, (_, index) => {
    const tex = mathBlocks[parseInt(index)];
    try {
      return katex.renderToString(tex, { displayMode: true, throwOnError: false });
    } catch (e) {
      return `<div class="text-red-500">Error rendering math: ${tex}</div>`;
    }
  });

  // Restore inlines
  rawHtml = rawHtml.replace(/%%%MATH-INLINE-(\d+)%%%/g, (_, index) => {
    const tex = mathInlines[parseInt(index)];
    try {
      return katex.renderToString(tex, { displayMode: false, throwOnError: false });
    } catch (e) {
      return `<span class="text-red-500" title="Error">${tex}</span>`;
    }
  });

  return rawHtml;
};
