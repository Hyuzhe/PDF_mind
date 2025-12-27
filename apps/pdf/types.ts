
// Supported file types for the application
export interface UploadedFile {
  name: string;
  type: string;
  data: string; // Base64 string without the data URL prefix
  size: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  image?: string; // Optional base64 image data (e.g. screenshot)
  isError?: boolean;
  timestamp: number;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export interface Note {
  id: string;
  content: string;
  timestamp: number;
  sourceMessageId?: string;
}

// Defines the structure of the extraction schema request
export interface ExtractionSchema {
  description: string; // Natural language description of what to extract
}

// Available application modes
export enum AppMode {
  UPLOAD = 'UPLOAD',
  CHAT = 'CHAT',
  NOTES = 'NOTES',
  EXTRACT = 'EXTRACT'
}