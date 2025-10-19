import { promises as fs } from 'node:fs';
import * as path from 'node:path';

export interface TargetFileOptions {
  destination: string;
  fileName: string;
  followFolderStructure: boolean;
}

export async function resolveTargetPath({
  destination,
  fileName,
  followFolderStructure,
}: TargetFileOptions): Promise<string> {
  const absoluteDestination = path.resolve(destination);
  const hasExplicitFileName = Boolean(path.extname(destination));

  if (hasExplicitFileName) {
    const dir = path.dirname(absoluteDestination);
    await fs.mkdir(dir, { recursive: true });
    return absoluteDestination;
  }

  await fs.mkdir(absoluteDestination, { recursive: true });

  const segments = followFolderStructure ? normalizeSegments(fileName) : [path.basename(fileName)];
  const targetPath = path.join(absoluteDestination, ...segments);
  const targetDir = path.dirname(targetPath);
  await fs.mkdir(targetDir, { recursive: true });
  return targetPath;
}

function normalizeSegments(value: string): string[] {
  return value
    .split(/[\\/]+/g)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

export async function ensureFileDoesNotExist(filePath: string, overwrite: boolean): Promise<void> {
  if (overwrite) {
    return;
  }

  try {
    await fs.access(filePath);
    throw new Error(`File already exists at ${filePath} and overwrite option is disabled.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }

    throw error;
  }
}
