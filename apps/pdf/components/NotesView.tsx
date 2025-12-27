import React, { useState } from 'react';
import { Note } from '../types';

import { downloadFile, renderMarkdownWithMath } from '../utils';
import { Button } from './Button';
import 'katex/dist/katex.min.css';

interface NotesViewProps {
  notes: Note[];
  onDeleteNote: (id: string) => void;
  onUpdateNote: (id: string, newContent: string) => void;
}

export const NotesView: React.FC<NotesViewProps> = ({ notes, onDeleteNote, onUpdateNote }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState("");
  // Store extracted images (markdown strings) separately to keep textarea clean
  const [editImages, setEditImages] = useState<string[]>([]);
  const [isExportingWord, setIsExportingWord] = useState(false);

  const startEditing = (note: Note) => {
    setEditingId(note.id);
    
    // Regex to find markdown images: ![alt](url)
    // We capture the entire image markdown string
    const imgRegex = /!\[.*?\]\(.*?\)/g;
    
    const images = note.content.match(imgRegex) || [];
    // Remove images from text for easier editing
    const textOnly = note.content.replace(imgRegex, '').trim();

    setEditImages(images);
    setEditContent(textOnly);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditContent("");
    setEditImages([]);
  };

  const saveEditing = () => {
    if (!editingId) return;

    // Recombine images and text. We put images at the top by default.
    const imageBlock = editImages.length > 0 ? editImages.join('\n\n') + '\n\n' : '';
    const finalContent = imageBlock + editContent;
    
    onUpdateNote(editingId, finalContent);
    setEditingId(null);
    setEditImages([]);
    setEditContent("");
  };

  const removeImageFromEdit = (index: number) => {
    setEditImages(prev => prev.filter((_, i) => i !== index));
  };

  // Render markdown for a specific note
  const renderMarkdown = (content: string) => {
    try {
      return renderMarkdownWithMath(content);
    } catch (e) {
      return content;
    }
  };

  const handleExportMarkdown = () => {
    if (notes.length === 0) return;
    const content = notes.map(n => `### Note - ${new Date(n.timestamp).toLocaleString()}\n\n${n.content}`).join('\n\n---\n\n');
    downloadFile(content, 'pdf_notes.md', 'text/markdown');
  };

  const handleExportWord = async () => {
    if (notes.length === 0 || isExportingWord) return;

    const markdown = notes
      .map((n) => `### Note - ${new Date(n.timestamp).toLocaleString()}\n\n${n.content}`)
      .join('\n\n---\n\n');

    const params = new URLSearchParams(window.location.search);
    const sessionId = params.get('sessionId') || 'dev-session';
    const sessionToken = params.get('sessionToken') || 'dev-token';

    setIsExportingWord(true);
    try {
      const resp = await fetch('/api/word', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          sessionToken,
          markdown,
          filename: 'pdf_notes.docx',
        }),
      });

      if (!resp.ok) {
        const errorText = await resp.text();
        throw new Error(errorText || 'Export failed');
      }

      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'pdf_notes.docx';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error(error);
      alert('Failed to export Word, please retry');
    } finally {
      setIsExportingWord(false);
    }
  };

  return (
    <div className="h-full flex flex-col bg-slate-50 relative">
      {/* Toolbar */}
      <div className="bg-white border-b border-slate-200 p-4 flex justify-between items-center shrink-0 shadow-sm z-10">
        <div>
          <h2 className="text-lg font-bold text-slate-800">My Notes</h2>
          <p className="text-xs text-slate-500">{notes.length} entries</p>
        </div>
        <div className="flex gap-2">
          <Button 
            variant="secondary" 
            onClick={handleExportMarkdown}
            disabled={notes.length === 0}
            className="!py-1.5 !text-xs"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
            Export Markdown
          </Button>
          <Button 
            onClick={handleExportWord}
            disabled={notes.length === 0 || isExportingWord}
            className="!py-1.5 !text-xs bg-blue-700 hover:bg-blue-800 text-white border-transparent"
          >
            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
            {isExportingWord ? 'Exporting…' : 'Export Word'}
          </Button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto p-4 md:p-8 space-y-6">
        {notes.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-slate-400">
            <div className="w-16 h-16 bg-white border border-slate-200 rounded-full flex items-center justify-center mb-4 shadow-sm">
              <svg className="w-8 h-8 text-red-200" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
            </div>
            <p className="font-medium">No notes yet</p>
            <p className="text-sm mt-1">In chat, click <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-red-100 text-red-800">Add to notes</span> to save content</p>
          </div>
        ) : (
          notes.map((note) => (
            <div key={note.id} className="group relative bg-white p-6 rounded-xl border border-slate-200 shadow-sm hover:shadow-md transition-all">
              <div className="flex justify-between items-start mb-4 pb-4 border-b border-slate-100">
                <div className="text-xs text-slate-400 font-mono flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-red-500"></span>
                  {new Date(note.timestamp).toLocaleString()}
                </div>
                
                <div className="flex items-center gap-1">
                  <button 
                    onClick={() => startEditing(note)}
                    className="text-slate-400 hover:text-red-600 transition-colors p-1.5 rounded hover:bg-red-50"
                    title="Edit note"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
                  </button>
                  <button 
                    onClick={() => onDeleteNote(note.id)}
                    className="text-slate-400 hover:text-red-500 transition-colors p-1.5 rounded hover:bg-red-50"
                    title="Delete this note"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                  </button>
                </div>
              </div>

              <div 
                className="prose prose-sm max-w-none prose-slate prose-headings:text-slate-800 prose-p:text-slate-600 prose-a:text-red-600 prose-img:rounded-xl prose-img:shadow-sm"
                dangerouslySetInnerHTML={{ __html: renderMarkdown(note.content) }}
              />
            </div>
          ))
        )}
      </div>

      {/* FULL SCREEN EDITOR OVERLAY */}
      {editingId && (
        <div className="absolute inset-0 z-50 bg-white flex flex-col animate-in slide-in-from-bottom-5">
           {/* Editor Header */}
           <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-white shadow-sm shrink-0">
               <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                  <span className="w-1.5 h-6 bg-red-600 rounded-full"></span>
                  Edit note
               </h3>
               <div className="flex gap-3">
                 <Button variant="secondary" onClick={cancelEditing}>Cancel</Button>
                 <Button onClick={saveEditing}>Save changes</Button>
               </div>
           </div>

           {/* Editor Body */}
           <div className="flex-1 overflow-y-auto p-6 md:p-8 bg-white">
               <div className="max-w-5xl mx-auto h-full flex flex-col gap-6">
                   {/* Images Section */}
                   {editImages.length > 0 && (
                       <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm shrink-0">
                          <div className="flex items-center justify-between mb-3">
                             <p className="text-xs text-slate-500 font-bold uppercase tracking-wider">Images / screenshots</p>
                             <span className="text-xs text-slate-400">{editImages.length} images</span>
                          </div>
                          <div className="flex flex-wrap gap-4">
                            {editImages.map((imgMd, index) => (
                              <div key={index} className="relative group inline-block">
                                 {/* Render the markdown image string to show visual preview */}
                                 <div 
                                    className="h-32 w-auto overflow-hidden rounded-md border border-slate-300 bg-slate-50 shadow-sm [&_img]:object-contain [&_img]:h-full [&_img]:w-auto"
                                    dangerouslySetInnerHTML={{ __html: renderMarkdown(imgMd) }}
                                 />
                                 <button
                                   onClick={() => removeImageFromEdit(index)}
                                   className="absolute -top-2 -right-2 bg-red-500 text-white p-1 rounded-full shadow-md opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-600 hover:scale-110"
                                   title="Delete this image"
                                 >
                                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                 </button>
                              </div>
                            ))}
                          </div>
                       </div>
                   )}

                   {/* Text Editor */}
                   <div className="flex-1 flex flex-col min-h-[400px] bg-white rounded-xl border border-red-200 shadow-sm overflow-hidden relative group">
                       <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-red-500/20 to-transparent opacity-0 group-focus-within:opacity-100 transition-opacity"></div>
                       <textarea 
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          className="flex-1 w-full h-full p-6 text-base text-slate-800 bg-white leading-relaxed resize-none focus:outline-none"
                          placeholder="Enter note content (Markdown supported)..."
                       />
                       <div className="bg-slate-50 px-4 py-2 text-xs text-slate-400 border-t border-slate-100 flex justify-between shrink-0">
                           <span>Markdown supported</span>
                           <span className="font-mono">{editContent.length} chars</span>
                       </div>
                   </div>
               </div>
           </div>
        </div>
      )}
    </div>
  );
};
