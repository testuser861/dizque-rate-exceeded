import fs from 'node:fs';
import path from 'node:path';
import {
  extractTrackTitleFromFilename,
  naturalCompare,
  type RadioCatalog,
  type RadioStation,
  type RadioTrack,
} from './radio.ts';

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.webm']);
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const SUBTITLE_EXTENSIONS = new Set(['.lrc', '.vtt', '.srt']);

function encodeUrlSegments(segments: string[]): string {
  return '/' + segments.map((s) => encodeURIComponent(s)).join('/');
}

export function resolveRadioRoot(baseDir: string): string {
  const publicRadio = path.join(baseDir, 'public', 'Radio');
  if (fs.existsSync(publicRadio)) {
    return publicRadio;
  }
  const rootRadio = path.join(baseDir, 'Radio');
  if (fs.existsSync(rootRadio)) {
    return rootRadio;
  }
  return publicRadio;
}

export function scanRadioDirectory(radioRoot: string): RadioCatalog {
  if (!fs.existsSync(radioRoot)) {
    return { stations: [] };
  }

  const stationEntries = fs
    .readdirSync(radioRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .map((d) => d.name)
    .sort(naturalCompare);

  const stations: RadioStation[] = [];

  for (const stationName of stationEntries) {
    const stationDir = path.join(radioRoot, stationName);
    const songEntries = fs
      .readdirSync(stationDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort(naturalCompare);

    const tracks: RadioTrack[] = [];

    for (const songFolder of songEntries) {
      const songDir = path.join(stationDir, songFolder);
      const files = fs
        .readdirSync(songDir, { withFileTypes: true })
        .filter((f) => f.isFile() && !f.name.startsWith('.'))
        .map((f) => f.name)
        .sort(naturalCompare);

      let audioFile: string | null = null;
      let coverFile: string | null = null;
      let subtitleFile: string | null = null;

      for (const fileName of files) {
        const ext = path.extname(fileName).toLowerCase();
        if (!audioFile && AUDIO_EXTENSIONS.has(ext)) {
          audioFile = fileName;
        } else if (!coverFile && IMAGE_EXTENSIONS.has(ext)) {
          coverFile = fileName;
        } else if (!subtitleFile && SUBTITLE_EXTENSIONS.has(ext)) {
          subtitleFile = fileName;
        }
      }

      if (!audioFile) continue;

      tracks.push({
        id: `${stationName}/${songFolder}`,
        folderName: songFolder,
        title: extractTrackTitleFromFilename(audioFile),
        audioFileName: audioFile,
        audioUrl: encodeUrlSegments(['Radio', stationName, songFolder, audioFile]),
        coverUrl: coverFile
          ? encodeUrlSegments(['Radio', stationName, songFolder, coverFile])
          : null,
        subtitleUrl: subtitleFile
          ? encodeUrlSegments(['Radio', stationName, songFolder, subtitleFile])
          : null,
      });
    }

    stations.push({
      id: stationName,
      name: stationName,
      tracks,
    });
  }

  return { stations };
}
