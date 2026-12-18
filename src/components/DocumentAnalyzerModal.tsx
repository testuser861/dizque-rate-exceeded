import React, { useRef, useState } from 'react';
import { FileSpreadsheet, FileText, Loader2, Search, Sparkles, Upload, X } from 'lucide-react';

interface DocumentAnalyzerModalProps {
  open: boolean;
  onClose: () => void;
}

type AnalysisMode = 'summary' | 'extract' | 'qa';

interface AnalysisResult {
  title: string;
  documentType: string;
  summary: string;
  keyPoints: string[];
  structuredData: Array<{ label: string; value: string }>;
  answer: string;
}

const ACCEPTED_EXTENSIONS = ['.pdf', '.docx', '.xlsx', '.pptx'];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',').pop() ?? '' : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export const DocumentAnalyzerModal: React.FC<DocumentAnalyzerModalProps> = ({ open, onClose }) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mode, setMode] = useState<AnalysisMode>('summary');
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);

  if (!open) return null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const lower = file.name.toLowerCase();
    const validExt = ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
    if (!validExt) {
      setSelectedFile(null);
      setError('Formato no compatible. Selecciona un archivo PDF, DOCX, XLSX o PPTX.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setSelectedFile(null);
      setError('El archivo supera el máximo permitido de 25 MB.');
      return;
    }
    setSelectedFile(file);
    setResult(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!selectedFile) {
      setError('Primero selecciona un documento PDF, Word, Excel o PowerPoint.');
      return;
    }
    if (mode === 'qa' && !question.trim()) {
      setError('Escribe la pregunta que deseas consultar sobre el documento.');
      return;
    }

    setLoading(true);
    try {
      const dataBase64 = await fileToBase64(selectedFile);
      const res = await fetch('/api/documents/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: selectedFile.name,
          mimeType: selectedFile.type,
          dataBase64,
          mode,
          question: question.trim(),
        }),
      });
      const payload = (await res.json()) as Partial<AnalysisResult> & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Error al analizar el documento.');
      }
      setResult({
        title: payload.title || selectedFile.name,
        documentType: payload.documentType || 'Documento',
        summary: payload.summary || '',
        keyPoints: Array.isArray(payload.keyPoints) ? payload.keyPoints : [],
        structuredData: Array.isArray(payload.structuredData) ? payload.structuredData : [],
        answer: payload.answer || '',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar el análisis.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ backgroundColor: 'rgba(6, 10, 15, 0.88)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Analizador de documentos y archivos"
    >
      <div className="w-full max-w-2xl max-h-[90vh] rounded-lg border border-white/15 bg-[#0f151e] shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <FileText className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <h2 className="font-display text-2xl font-bold text-[#f4f1ea] leading-none">
                Analizar documentos y archivos
              </h2>
              <p className="text-xs text-[#f4f1ea]/65 mt-1">
                Sube archivos PDF, Word (.docx), Excel (.xlsx) o PowerPoint (.pptx) para resumir, extraer datos o hacer preguntas.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded border border-white/15 flex items-center justify-center text-[#f4f1ea] hover:border-amber-400 cursor-pointer"
            aria-label="Cerrar analizador de documentos"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 flex flex-col gap-3 overflow-y-auto">
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              id="doc-upload-input"
              type="file"
              accept=".pdf,.docx,.xlsx,.pptx"
              onChange={handleFileChange}
              className="sr-only"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-2 rounded border border-dashed border-amber-400/55 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold text-amber-300 flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>{selectedFile ? 'Cambiar archivo' : 'Seleccionar archivo'}</span>
            </button>

            {selectedFile ? (
              <div className="flex items-center gap-2 text-xs text-[#f4f1ea] bg-white/[0.05] px-3 py-1.5 rounded border border-white/10 min-w-0">
                <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="truncate max-w-[260px] font-medium">{selectedFile.name}</span>
                <span className="text-[#f4f1ea]/55 font-mono-num shrink-0">
                  {(selectedFile.size / 1024).toFixed(0)} KB
                </span>
              </div>
            ) : (
              <span className="text-xs text-[#f4f1ea]/55">
                Formatos admitidos: .pdf, .docx, .xlsx, .pptx (máx. 25 MB)
              </span>
            )}
          </div>

          {/* Analysis Mode Tabs */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'summary', label: 'Resumir puntos clave' },
                { id: 'extract', label: 'Extraer datos estructurados' },
                { id: 'qa', label: 'Preguntar al documento' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`px-3 py-1.5 rounded text-xs font-semibold border transition-colors cursor-pointer ${
                  mode === opt.id
                    ? 'bg-amber-500 text-[#0b0f14] border-amber-400'
                    : 'bg-white/[0.03] text-[#f4f1ea]/80 border-white/15 hover:border-white/30'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Question Input */}
          <div>
            <label htmlFor="doc-question-input" className="block text-[11px] font-medium text-[#f4f1ea]/75 mb-1">
              {mode === 'qa'
                ? 'Pregunta sobre el archivo (obligatoria)'
                : 'Pregunta específica opcional'}
            </label>
            <div className="flex gap-2">
              <input
                id="doc-question-input"
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ej. ¿Cuál es el total presupuestado o las fechas clave?"
                className="flex-1 rounded border border-white/15 bg-[#0b0f14] px-3 py-2 text-xs text-[#f4f1ea] placeholder:text-[#f4f1ea]/40 focus:outline-none focus:border-amber-400"
              />
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 rounded bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#061810] text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Analizando...</span>
                  </>
                ) : (
                  <>
                    {mode === 'qa' ? <Search className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                    <span>Analizar</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded border border-red-500/45 bg-red-950/50 px-3 py-2 text-xs text-red-200"
            >
              {error}
            </div>
          )}

          {result && (
            <div className="mt-1 rounded-md border border-white/12 bg-[#0b0f14] p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                <h3 className="text-sm font-bold text-[#f4f1ea] truncate">{result.title}</h3>
                <span className="text-[10px] font-mono-num uppercase px-2 py-0.5 rounded bg-white/10 text-amber-300 shrink-0">
                  {result.documentType}
                </span>
              </div>

              {result.answer && (
                <div className="rounded border border-sky-400/35 bg-sky-950/35 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-sky-300 mb-1">
                    Respuesta fundamentada
                  </div>
                  <p className="text-xs text-[#f4f1ea] leading-relaxed">{result.answer}</p>
                </div>
              )}

              {result.summary && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400 mb-1">
                    Resumen
                  </div>
                  <p className="text-xs text-[#f4f1ea]/90 leading-relaxed">{result.summary}</p>
                </div>
              )}

              {result.keyPoints.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 mb-1">
                    Puntos clave
                  </div>
                  <ul className="list-disc list-inside space-y-1 text-xs text-[#f4f1ea]/85">
                    {result.keyPoints.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.structuredData.length > 0 && (
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#f4f1ea]/65 mb-1.5">
                    Datos extraídos
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {result.structuredData.map((row, idx) => (
                      <div
                        key={idx}
                        className="rounded border border-white/10 bg-white/[0.03] px-2.5 py-1.5 flex items-baseline justify-between gap-2"
                      >
                        <span className="text-[11px] text-[#f4f1ea]/65 truncate">{row.label}</span>
                        <span className="text-[11px] font-mono-num font-semibold text-[#f4f1ea] shrink-0">
                          {row.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
};
