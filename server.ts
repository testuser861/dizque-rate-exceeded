import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';
import { resolveRadioRoot, scanRadioDirectory } from './src/game/radioCatalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const SUPPORTED_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

const SUPPORTED_MIME_TYPES = new Set<string>(Object.values(SUPPORTED_MIME_BY_EXT));

function resolveMimeType(fileName: string, providedMime?: string): string | null {
  if (providedMime && SUPPORTED_MIME_TYPES.has(providedMime)) {
    return providedMime;
  }
  const ext = path.extname(fileName || '').toLowerCase();
  return SUPPORTED_MIME_BY_EXT[ext] ?? null;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));

  const radioRoot = resolveRadioRoot(__dirname);
  if (fs.existsSync(radioRoot)) {
    app.use('/Radio', express.static(radioRoot, { maxAge: '1h' }));
  }

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/radio/stations', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=60');
    const root = resolveRadioRoot(__dirname);
    res.json(scanRadioDirectory(root));
  });

  app.post('/api/documents/analyze', async (req, res) => {
    try {
      const body = req.body as {
        fileName?: string;
        mimeType?: string;
        dataBase64?: string;
        mode?: 'summary' | 'extract' | 'qa';
        question?: string;
      };

      const fileName = String(body.fileName ?? '').trim();
      const rawBase64 = String(body.dataBase64 ?? '').trim();
      const mode = body.mode === 'extract' || body.mode === 'qa' ? body.mode : 'summary';
      const question = String(body.question ?? '').trim();

      if (!fileName || !rawBase64) {
        res.status(400).json({ error: 'Debes adjuntar un documento PDF, DOCX, XLSX o PPTX válido.' });
        return;
      }

      const cleanBase64 = rawBase64.includes(',') ? rawBase64.split(',').pop() ?? '' : rawBase64;
      const mimeType = resolveMimeType(fileName, body.mimeType);
      if (!mimeType) {
        res.status(400).json({
          error: 'Formato no compatible. Sube un archivo .pdf, .docx, .xlsx o .pptx.',
        });
        return;
      }

      if (mode === 'qa' && !question) {
        res.status(400).json({ error: 'Escribe una pregunta específica sobre el documento.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'GEMINI_API_KEY no está configurada en el servidor.',
        });
        return;
      }

      const fileBuffer = Buffer.from(cleanBase64, 'base64');
      if (fileBuffer.byteLength === 0) {
        res.status(400).json({ error: 'El archivo cargado está vacío.' });
        return;
      }
      if (fileBuffer.byteLength > 25 * 1024 * 1024) {
        res.status(413).json({ error: 'El documento supera el límite de 25 MB.' });
        return;
      }

      const modeInstruction =
        mode === 'extract'
          ? 'Extrae todos los datos clave estructurados (fechas, cifras, tablas, responsables, ubicaciones o métricas) del archivo.'
          : mode === 'qa'
          ? `Responde de forma precisa y fundamentada exclusivamente en el contenido del documento a la pregunta: "${question}".`
          : 'Genera un resumen ejecutivo claro, los puntos clave principales y los datos estructurados más relevantes del documento.';

      const promptText = [
        `Archivo analizado: ${fileName}`,
        modeInstruction,
        question && mode !== 'qa' ? `Pregunta adicional del usuario: ${question}` : '',
        'Responde en español, sin inventar información que no esté en el documento.',
      ]
        .filter(Boolean)
        .join('\n');

      let uploadedFileName: string | null = null;
      let filePart:
        | { inlineData: { mimeType: string; data: string } }
        | { fileData: { fileUri: string; mimeType: string } };

      // Use inlineData for payloads up to 15 MB, and Files API for larger documents
      if (fileBuffer.byteLength <= 15 * 1024 * 1024) {
        filePart = {
          inlineData: {
            mimeType,
            data: cleanBase64,
          },
        };
      } else {
        const blob = new Blob([fileBuffer], { type: mimeType });
        const uploaded = await ai.files.upload({
          file: blob,
          config: { mimeType, displayName: fileName },
        });
        uploadedFileName = uploaded.name ?? null;
        if (!uploaded.uri) {
          throw new Error('No se pudo obtener la referencia del archivo cargado.');
        }
        filePart = {
          fileData: {
            fileUri: uploaded.uri,
            mimeType,
          },
        };
      }

      try {
        const response: GenerateContentResponse = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [filePart, { text: promptText }],
          },
          config: {
            systemInstruction:
              'Eres un analista documental preciso. Lee íntegramente el documento adjunto (PDF, Word, Excel o PowerPoint), extrae hechos verificables y responde en JSON estructurado en español sin inventar datos.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING, description: 'Título o asunto principal del documento.' },
                documentType: { type: Type.STRING, description: 'Tipo de documento detectado.' },
                summary: { type: Type.STRING, description: 'Resumen conciso y preciso del contenido.' },
                keyPoints: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Lista de entre 3 y 7 puntos clave extraídos del archivo.',
                },
                structuredData: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      value: { type: Type.STRING },
                    },
                  },
                  description: 'Pares clave-valor con cifras, fechas, nombres o métricas extraídas.',
                },
                answer: {
                  type: Type.STRING,
                  description: 'Respuesta directa fundamentada en el archivo si hubo pregunta; cadena vacía si no aplica.',
                },
              },
            },
          },
        });

        const rawJson = (response.text ?? '{}').trim();
        const parsed = JSON.parse(rawJson);
        res.json({
          title: typeof parsed.title === 'string' && parsed.title ? parsed.title : fileName,
          documentType: typeof parsed.documentType === 'string' ? parsed.documentType : mimeType,
          summary: typeof parsed.summary === 'string' ? parsed.summary : '',
          keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
          structuredData: Array.isArray(parsed.structuredData) ? parsed.structuredData : [],
          answer: typeof parsed.answer === 'string' ? parsed.answer : '',
        });
      } finally {
        if (uploadedFileName) {
          await ai.files.delete({ name: uploadedFileName }).catch(() => undefined);
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error al analizar el documento.';
      res.status(500).json({ error: message });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
