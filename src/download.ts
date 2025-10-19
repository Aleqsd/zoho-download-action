import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import * as path from 'node:path';
import { info, warning } from './core';
import { ActionInputs } from './config';
import { ensureFileDoesNotExist, resolveTargetPath } from './file-system';
import { ZohoWorkDriveClient } from './zoho';

interface DownloadMetadata {
  fileName: string;
  contentType: string | null;
  size: number;
  targetPath: string;
}

function parseFileNameFromDisposition(disposition: string | null): string | null {
  if (!disposition) {
    return null;
  }

  const match = disposition.match(/filename\*?=(?:UTF-8''|"?)([^";]+)/i);
  if (!match) {
    return null;
  }

  try {
    return decodeURIComponent(match[1].replace(/^"|"$/g, ''));
  } catch (error) {
    warning(`Failed to decode filename from header: ${error}`);
    return match[1];
  }
}

function sleep(duration: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, duration));
}

export async function downloadFromZoho(inputs: ActionInputs): Promise<DownloadMetadata> {
  const client = new ZohoWorkDriveClient(inputs);
  let accessTokenResponse = await client.getAccessToken();

  for (let attempt = 0; attempt <= inputs.retries; attempt += 1) {
    try {
      return await performDownload(inputs, client, accessTokenResponse);
    } catch (error) {
      const isLastAttempt = attempt >= inputs.retries;
      if (isLastAttempt) {
        throw error;
      }

      const delay = Math.min(2 ** attempt * 1000, 10000);
      const message = (error as Error).message ?? String(error);
      warning(`Download attempt ${attempt + 1} failed: ${message}. Retrying in ${delay}ms`);
      await sleep(delay);
      accessTokenResponse = await client.getAccessToken();
    }
  }

  throw new Error('Download failed after all retry attempts.');
}

async function performDownload(
  inputs: ActionInputs,
  client: ZohoWorkDriveClient,
  accessTokenResponse: Awaited<ReturnType<ZohoWorkDriveClient['getAccessToken']>>,
): Promise<DownloadMetadata> {
  let downloadUrl = client.buildDownloadUrl(accessTokenResponse);

  const headers = new Headers();
  headers.set('Authorization', `Zoho-oauthtoken ${accessTokenResponse.access_token}`);
  headers.set('Accept', 'application/octet-stream');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), inputs.timeoutMs);

  let response: Response | undefined;

  try {
    response = await fetch(downloadUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') {
      throw new Error(`Download timed out after ${inputs.timeoutMs}ms`);
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 401) {
    info('Access token expired. Fetching a fresh token and retrying download.');
    const refreshedToken = await client.getAccessToken();
    headers.set('Authorization', `Zoho-oauthtoken ${refreshedToken.access_token}`);
    downloadUrl = client.buildDownloadUrl(refreshedToken);

    const retryController = new AbortController();
    const retryTimeout = setTimeout(() => retryController.abort(), inputs.timeoutMs);
    try {
      response = await fetch(downloadUrl, {
        method: 'GET',
        headers,
        signal: retryController.signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new Error(`Download timed out after ${inputs.timeoutMs}ms`);
      }

      throw error;
    } finally {
      clearTimeout(retryTimeout);
    }
  }

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Failed to download file: ${response.status} ${body}`);
  }

  const fileName =
    parseFileNameFromDisposition(response.headers.get('content-disposition')) ||
    inputs.resourceId ||
    'zoho-download.bin';
  const contentType = response.headers.get('content-type');
  const contentLengthHeader = response.headers.get('content-length');
  const size = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : NaN;

  const targetPath = await resolveTargetPath({
    destination: inputs.destination,
    fileName,
    followFolderStructure: inputs.followFolderStructure,
  });

  await ensureFileDoesNotExist(targetPath, inputs.overwrite);

  const fileStream = createWriteStream(targetPath);
  const nodeStream =
    response.body && typeof (response.body as unknown as ReadableStream<Uint8Array>).getReader === 'function'
      ? Readable.fromWeb(response.body as unknown as ReadableStream<Uint8Array>)
      : (response.body as unknown as NodeJS.ReadableStream);
  await pipeline(nodeStream, fileStream);

  return {
    fileName: path.basename(targetPath),
    contentType,
    size,
    targetPath,
  };
}
