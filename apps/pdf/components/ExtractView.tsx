import React, { useState, useMemo, useEffect } from 'react';
import { UploadedFile } from '../types';
import { generateStructuredData } from '../services/geminiService';
import { Button } from './Button';
import { downloadFile } from '../utils';
import * as XLSX from 'xlsx';

interface ExtractViewProps {
  file: UploadedFile;
}

type ViewMode = 'json' | 'table';

interface TableDataset {
  data: any[];
  explicitHeaders?: string[];
}

export const ExtractView: React.FC<ExtractViewProps> = ({ file }) => {
  const [resultStr, setResultStr] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>('table');

  // State for multi-table support
  const [activeTab, setActiveTab] = useState<string>('');

  const handleExtract = async () => {
    setIsLoading(true);
    setResultStr(null);
    setActiveTab('');

    try {
      // Always extract independent tables (one-click extract all tables)
      const jsonStr = await generateStructuredData(file, '', 'multiple_independent');
      setResultStr(jsonStr);

      // Heuristic to switch view mode
      if (jsonStr.trim().startsWith('[') || jsonStr.trim().startsWith('{')) {
        setViewMode('table');
      } else {
        setViewMode('json');
      }
    } catch (error) {
      console.error(error);
      setResultStr(JSON.stringify({ error: "Extraction failed, please retry" }, null, 2));
    } finally {
      setIsLoading(false);
    }
  };

  // Parse result safely
  const parsedResult = useMemo(() => {
    if (!resultStr) return null;
    try {
      return JSON.parse(resultStr);
    } catch (e) {
      return null;
    }
  }, [resultStr]);

  // Analyze structure to find tables (arrays of objects)
  const datasets = useMemo(() => {
    if (!parsedResult) return {};

    const sets: Record<string, TableDataset> = {};

    // Pattern 1: Array of Table Definitions (Explicit table_name, headers, data)
    // Example: [{ table_name: "A", headers: ["c1", "c2"], data: [...] }]
    if (Array.isArray(parsedResult) && parsedResult.length > 0) {
      const isTableDef = parsedResult.every(item =>
        typeof item === 'object' &&
        item !== null &&
        // 'table_name' in item && // Allow missing table_name, fallback to index
        'data' in item &&
        Array.isArray(item.data)
      );

      if (isTableDef) {
        parsedResult.forEach((def, index) => {
          const name = def.table_name || `Table ${index + 1}`;
          sets[name] = {
            data: def.data,
            explicitHeaders: Array.isArray(def.headers) ? def.headers : undefined
          };
        });
        return sets;
      }
    }

    // Pattern 2: Root is a simple array of objects (Fallback for Single Merged if Prompt fails partially)
    if (Array.isArray(parsedResult) && parsedResult.length > 0 && typeof parsedResult[0] === 'object') {
      sets['Sheet1'] = { data: parsedResult };
    }
    // Pattern 3: Root is an object containing arrays (e.g. { users: [...], orders: [...] })
    else if (typeof parsedResult === 'object' && parsedResult !== null) {
      let foundArray = false;
      Object.entries(parsedResult).forEach(([key, value]) => {
        if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'object') {
          sets[key] = { data: value };
          foundArray = true;
        }
      });

      // Pattern 4: Single object fallback
      if (!foundArray) {
        sets['Extraction Result'] = { data: [parsedResult] };
      }
    }

    return sets;
  }, [parsedResult]);

  const tabs = Object.keys(datasets);
  const hasTables = tabs.length > 0;

  // Pretty JSON for display
  const prettyJson = useMemo(() => {
    if (parsedResult) {
      try {
        return JSON.stringify(parsedResult, null, 2);
      } catch {
        /* fall through */
      }
    }
    return resultStr ?? '';
  }, [parsedResult, resultStr]);

  // Auto-select first tab
  useEffect(() => {
    if (tabs.length > 0 && (!activeTab || !tabs.includes(activeTab))) {
      setActiveTab(tabs[0]);
    }
  }, [tabs, activeTab]);

  const currentDataset = activeTab ? datasets[activeTab] : null;
  const currentTableData = currentDataset?.data || [];

  // Calculate Headers: Union of explicit headers + all keys from data
  const tableHeaders = useMemo(() => {
    if (!currentDataset) return [];

    // Start with explicit headers if available
    const headerSet = new Set<string>(currentDataset.explicitHeaders || []);

    // Add any other keys found in data rows (in case explicit headers missed some)
    // If no explicit headers, this will discover all keys
    if (currentTableData.length > 0) {
      currentTableData.forEach(row => {
        if (row && typeof row === 'object') {
          Object.keys(row).forEach(k => headerSet.add(k));
        }
      });
    }

    // Convert to array
    // If explicit headers exist, we want to respect their order. 
    // New keys found in data will be appended at the end.
    if (currentDataset.explicitHeaders) {
      const explicit = currentDataset.explicitHeaders;
      const others = Array.from(headerSet).filter(h => !explicit.includes(h));
      return [...explicit, ...others];
    }

    return Array.from(headerSet);
  }, [currentDataset, currentTableData]);



  const handleDownloadExcel = () => {
    if (!datasets || Object.keys(datasets).length === 0) return;

    const wb = XLSX.utils.book_new();

    Object.entries(datasets).forEach(([sheetName, ds]) => {
      const dataset = ds as TableDataset;
      // 1. Calculate Headers for this sheet (same logic as tableHeaders)
      const headerSet = new Set<string>(dataset.explicitHeaders || []);
      if (dataset.data && dataset.data.length > 0) {
        dataset.data.forEach(row => {
          if (row && typeof row === 'object') {
            Object.keys(row).forEach(k => headerSet.add(k));
          }
        });
      }

      let finalHeaders: string[] = [];
      if (dataset.explicitHeaders) {
        const explicit = dataset.explicitHeaders;
        const others = Array.from(headerSet).filter(h => !explicit.includes(h));
        finalHeaders = [...explicit, ...others];
      } else {
        finalHeaders = Array.from(headerSet);
      }

      // 2. Prepare Data (Stringify objects)
      const safeData = dataset.data.map(row => {
        const newRow: any = {};
        finalHeaders.forEach(h => {
          const val = row[h];
          if (typeof val === 'object' && val !== null) {
            newRow[h] = JSON.stringify(val);
          } else {
            newRow[h] = val;
          }
        });
        return newRow;
      });

      // 3. Create Sheet
      const ws = XLSX.utils.json_to_sheet(safeData, { header: finalHeaders });

      // 4. Append to Workbook (limit name length to 31 chars for Excel)
      const safeName = sheetName.replace(/[\\/?*[\]]/g, '').slice(0, 31) || "Sheet";
      XLSX.utils.book_append_sheet(wb, ws, safeName);
    });

    XLSX.writeFile(wb, 'table_extraction.xlsx');
  };

  return (
    <div className="h-full flex flex-col gap-4">
      {/* Top: Control Panel (Horizontal Layout) */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm shrink-0">
        <div className="flex flex-col gap-3">

          {/* Description Column */}
          <div className="w-full flex flex-col gap-2">
            <label className="block text-sm font-semibold text-slate-800 mb-1 flex items-center gap-2">
              <svg className="w-4 h-4 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" /></svg>
              Extraction notes
            </label>
            <div className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg p-3">
              One-click to extract all tables. Each table is exported as its own dataset; switch below to view. Excel export supports multiple sheets.
            </div>

            <Button
              onClick={handleExtract}
              isLoading={isLoading}
              className="!py-2 !px-4 text-sm shadow-md !bg-red-600 hover:!bg-red-700 w-full"
            >
              Extract all tables
            </Button>
          </div>

        </div>
      </div>

      {/* Bottom: Result Panel (Excel Style) */}
      <div className="flex-1 bg-white rounded-xl border border-slate-300 shadow-sm flex flex-col overflow-hidden min-h-0">

        {/* Toolbar */}
        <div className="bg-slate-100 border-b border-slate-300 p-2 flex justify-between items-center shrink-0">
          <div className={`flex bg-slate-200 p-0.5 rounded-md ${!resultStr ? 'opacity-50 pointer-events-none' : ''}`}>
            <button
              onClick={() => setViewMode('table')}
              disabled={!hasTables}
              className={`px-3 py-1 text-xs font-medium rounded-sm transition-all ${viewMode === 'table'
                  ? 'bg-white text-slate-800 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700 ' + (!hasTables ? 'opacity-50 cursor-not-allowed' : '')
                }`}
            >
              <span className="flex items-center gap-1"><span className="opacity-50">📅</span> Table view</span>
            </button>
            <button
              onClick={() => setViewMode('json')}
              className={`px-3 py-1 text-xs font-medium rounded-sm transition-all ${viewMode === 'json'
                  ? 'bg-white text-slate-800 shadow-sm'
                  : 'text-slate-500 hover:text-slate-700'
                }`}
            >
              <span className="flex items-center gap-1"><span className="opacity-50">{'{ }'}</span> JSON</span>
            </button>
          </div>

          <div className="flex gap-2">
            {hasTables && viewMode === 'table' && (
              <button
                onClick={handleDownloadExcel}
                className="flex items-center gap-1 px-3 py-1 bg-white text-green-700 hover:bg-green-50 border border-slate-300 hover:border-green-300 rounded text-xs font-medium transition-colors shadow-sm"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" /></svg>
                Export Excel
              </button>
            )}

            {resultStr && viewMode === 'json' && (
              <button
                onClick={() => navigator.clipboard.writeText(resultStr)}
                className="flex items-center gap-1 px-3 py-1 bg-white text-blue-600 hover:bg-blue-50 border border-slate-300 hover:border-blue-300 rounded text-xs font-medium transition-colors shadow-sm"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                Copy
              </button>
            )}
          </div>
        </div>

        {/* Content Area */}
        <div className="flex-1 overflow-hidden relative bg-slate-200">
          {isLoading ? (
            <div className="absolute inset-0 flex items-center justify-center bg-white/80 z-10 backdrop-blur-sm">
              <div className="flex flex-col items-center gap-3">
                <svg className="animate-spin h-8 w-8 text-green-600" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                <span className="text-slate-600 text-sm font-medium animate-pulse">Extracting table data...</span>
              </div>
            </div>
          ) : resultStr ? (
            viewMode === 'table' && currentTableData ? (
              <div className="h-full flex flex-col bg-white">
                <div className="flex-1 overflow-auto">
                  <table className="min-w-full border-collapse border border-slate-300">
                    <thead className="bg-slate-100 sticky top-0 z-10">
                      <tr>
                        {/* Row Index Header */}
                        <th className="w-10 px-1 py-1 bg-slate-200 border border-slate-300 text-center text-xs font-bold text-slate-500 select-none">
                          #
                        </th>
                        {tableHeaders.map(key => (
                          <th key={key} className="px-3 py-1.5 text-left text-xs font-bold text-slate-700 bg-slate-100 border border-slate-300 whitespace-nowrap min-w-[100px]">
                            {key}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="bg-white">
                      {currentTableData.map((row: any, i: number) => (
                        <tr key={i} className="hover:bg-red-50 transition-colors">
                          {/* Row Index */}
                          <td className="bg-slate-50 border border-slate-300 text-center text-xs text-slate-500 select-none">
                            {i + 1}
                          </td>
                          {tableHeaders.map((key, j) => {
                            const val = row[key];
                            let displayVal = val;
                            if (typeof val === 'object' && val !== null) {
                              displayVal = JSON.stringify(val);
                            } else if (val === undefined || val === null) {
                              displayVal = '';
                            }
                            return (
                              <td key={j} className="px-3 py-1 border border-slate-300 whitespace-nowrap text-sm text-slate-800 max-w-xs truncate" title={String(displayVal)}>
                                {String(displayVal)}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Bottom Sheet Tabs (Excel Style) */}
                <div className="h-9 bg-slate-200 border-t border-slate-300 flex items-end px-1 gap-1 overflow-x-auto no-scrollbar shrink-0">
                  {tabs.length > 1 && (
                    <div className="flex items-center gap-1 h-full pb-0.5">
                      <button
                        className="w-6 h-6 flex items-center justify-center text-slate-500 hover:text-slate-800 disabled:opacity-30"
                        disabled
                      >
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M15 19l-7-7 7-7" /></svg>
                      </button>
                      <button
                        className="w-6 h-6 flex items-center justify-center text-slate-500 hover:text-slate-800 disabled:opacity-30"
                        disabled
                      >
                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M9 5l7 7-7 7" /></svg>
                      </button>
                    </div>
                  )}

                  {tabs.map(tab => (
                    <button
                      key={tab}
                      onClick={() => setActiveTab(tab)}
                      className={`
                         px-4 py-1 text-xs font-medium rounded-t border-t border-x min-w-[80px] text-center transition-all relative top-[1px]
                         ${activeTab === tab
                          ? 'bg-white text-green-700 border-slate-300 shadow-sm z-10'
                          : 'bg-slate-300 text-slate-600 border-slate-300 hover:bg-slate-100 hover:text-slate-800'
                        }
                       `}
                    >
                      {tab}
                      {activeTab === tab && <div className="absolute top-0 left-0 right-0 h-0.5 bg-green-500"></div>}
                    </button>
                  ))}

                  <div className="ml-2 flex-1 flex items-center justify-end pr-2 text-[10px] text-slate-500">
                    {currentTableData.length} rows
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-full w-full bg-white overflow-auto p-4 border border-slate-200 m-2 rounded-lg shadow-sm">
                <pre className="text-slate-800 font-mono text-sm leading-relaxed whitespace-pre-wrap">
                  {prettyJson}
                </pre>
              </div>
            )
          ) : (
            <div className="h-full flex flex-col items-center justify-center bg-slate-50 text-slate-400">
              <div className="w-16 h-16 bg-white border border-slate-200 rounded-lg shadow-sm flex items-center justify-center mb-4 rotate-3">
                <svg className="w-8 h-8 text-green-500 opacity-60" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
              </div>
              <p className="text-sm font-medium text-slate-600">Table data extraction</p>
              <p className="text-xs mt-2 text-slate-400 max-w-xs text-center">Choose extract mode; PdfMind will scan the document and generate Excel-style tables.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
