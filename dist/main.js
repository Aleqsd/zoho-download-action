const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');

function toCommandValue(input) {
  if (input === null || input === undefined) {
    return '';
  }

  if (typeof input === 'string') {
    return input;
  }

  return JSON.stringify(input);
}

function toCommandProperties(properties) {
  const keys = Object.keys(properties);
  if (keys.length === 0) {
    return '';
  }

  return ` ${keys.map((key) => `${key}=${escapeProperty(properties[key])}`).join(',')}`;
}

function escapeData(s) {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(s) {
  return s.replace(/%/g, '%25').replace(/:/g, '%3A').replace(/,/g, '%2C');
}

function issueCommand(command, properties, message) {
  const cmd = `::${command}${toCommandProperties(properties)}::${escapeData(toCommandValue(message))}`;
  process.stdout.write(cmd + '\n');
}

function getInput(name, options) {
  const upperName = name.replace(/ /g, '_').toUpperCase();
  const value = process.env[`INPUT_${upperName}`] || '';
  if (options && options.required && value.trim() === '') {
    throw new Error(`Input required and not supplied: ${name}`);
  }

  return value.trim();
}

function info(message) {
  issueCommand('notice', {}, message);
}

function warning(message) {
  issueCommand('warning', {}, message);
}

function error(message) {
  issueCommand('error', {}, message);
}

function setFailed(message) {
  error(message);
  process.exitCode = 1;
}

function setOutput(name, value) {
  const filePath = process.env.GITHUB_OUTPUT;
  if (filePath) {
    fs.appendFileSync(filePath, `${name}=${toCommandValue(value)}\n`, { encoding: 'utf8' });
  } else {
    issueCommand('set-output', { name }, value);
  }
}

function toBoolean(input, defaultValue = false) {
  if (!input) {
    return defaultValue;
  }

  const normalized = input.trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'on'].includes(normalized);
}

function toInteger(input, defaultValue) {
  if (!input) {
    return defaultValue;
  }

  const parsed = Number.parseInt(input, 10);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

const REGION_DOMAINS = {
  com: 'zoho.com',
  eu: 'zoho.eu',
  in: 'zoho.in',
  'com.cn': 'zoho.com.cn',
  'com.au': 'zoho.com.au',
  jp: 'zoho.jp',
};

async function getAccessToken(inputs) {
  const domain = REGION_DOMAINS[inputs.region] || REGION_DOMAINS.com;
  const url = new URL('/oauth/v2/token', `https://accounts.${domain}`);
  url.searchParams.set('refresh_token', inputs.refreshToken);
  url.searchParams.set('client_id', inputs.clientId);
  url.searchParams.set('client_secret', inputs.clientSecret);
  url.searchParams.set('grant_type', 'refresh_token');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to fetch access token: ${response.status} ${errorText}`);
  }

  return response.json();
}

function buildDownloadUrl(inputs, tokenResponse) {
  if (inputs.downloadUrl) {
    return new URL(inputs.downloadUrl);
  }

  if (!inputs.resourceId) {
    throw new Error('Missing resource_id input to build download URL.');
  }

  const defaultDomain = REGION_DOMAINS[inputs.region] || REGION_DOMAINS.com;
  const base = tokenResponse.api_domain ? new URL(tokenResponse.api_domain).origin : `https://workdrive.${defaultDomain}`;
  const url = new URL(`/api/v1/download/${inputs.resourceId}`, base);

  if (inputs.organizationId) {
    url.searchParams.set('orgId', inputs.organizationId);
  }

  if (inputs.workspaceId) {
    url.searchParams.set('wId', inputs.workspaceId);
  }

  if (inputs.versionId) {
    url.searchParams.set('versionId', inputs.versionId);
  }

  return url;
}

async function resolveTargetPath(destination, fileName, followFolderStructure) {
  const absoluteDestination = path.resolve(destination);
  const hasExplicitFileName = Boolean(path.extname(destination));

  if (hasExplicitFileName) {
    const dir = path.dirname(absoluteDestination);
    await fsp.mkdir(dir, { recursive: true });
    return absoluteDestination;
  }

  await fsp.mkdir(absoluteDestination, { recursive: true });

  const segments = followFolderStructure ? normalizeSegments(fileName) : [path.basename(fileName)];
  const targetPath = path.join(absoluteDestination, ...segments);
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  return targetPath;
}

function normalizeSegments(value) {
  return value
    .split(/[\\/]+/g)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

async function ensureFileDoesNotExist(filePath, overwrite) {
  if (overwrite) {
    return;
  }

  try {
    await fsp.access(filePath);
    throw new Error(`File already exists at ${filePath} and overwrite option is disabled.`);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return;
    }

    throw error;
  }
}

function parseFileNameFromDisposition(disposition) {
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

function sleep(duration) {
  return new Promise((resolve) => setTimeout(resolve, duration));
}

async function performDownload(inputs, tokenResponse) {
  let downloadUrl = buildDownloadUrl(inputs, tokenResponse);
  const headers = new Headers();
  headers.set('Authorization', `Zoho-oauthtoken ${tokenResponse.access_token}`);
  headers.set('Accept', 'application/octet-stream');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), inputs.timeoutMs);
  let response;

  try {
    response = await fetch(downloadUrl, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error(`Download timed out after ${inputs.timeoutMs}ms`);
    }

    throw err;
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 401) {
    info('Access token expired. Fetching a fresh token and retrying download.');
    const refreshedToken = await getAccessToken(inputs);
    headers.set('Authorization', `Zoho-oauthtoken ${refreshedToken.access_token}`);
    downloadUrl = buildDownloadUrl(inputs, refreshedToken);

    const retryController = new AbortController();
    const retryTimeout = setTimeout(() => retryController.abort(), inputs.timeoutMs);
    try {
      response = await fetch(downloadUrl, {
        method: 'GET',
        headers,
        signal: retryController.signal,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Download timed out after ${inputs.timeoutMs}ms`);
      }

      throw err;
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

  const targetPath = await resolveTargetPath(inputs.destination, fileName, inputs.followFolderStructure);
  await ensureFileDoesNotExist(targetPath, inputs.overwrite);

  const fileStream = fs.createWriteStream(targetPath);
  const readable = response.body && typeof response.body.getReader === 'function'
    ? Readable.fromWeb(response.body)
    : response.body;
  await pipeline(readable, fileStream);

  return {
    fileName: path.basename(targetPath),
    contentType,
    size,
    targetPath,
  };
}

async function downloadFromZoho(inputs) {
  let tokenResponse = await getAccessToken(inputs);

  for (let attempt = 0; attempt <= inputs.retries; attempt += 1) {
    try {
      return await performDownload(inputs, tokenResponse);
    } catch (err) {
      if (attempt >= inputs.retries) {
        throw err;
      }

      const delay = Math.min(2 ** attempt * 1000, 10000);
      const message = err && err.message ? err.message : String(err);
      warning(`Download attempt ${attempt + 1} failed: ${message}. Retrying in ${delay}ms`);
      await sleep(delay);
      tokenResponse = await getAccessToken(inputs);
    }
  }

  throw new Error('Download failed after all retry attempts.');
}

function getInputs() {
  const clientId = getInput('client_id', { required: true });
  const clientSecret = getInput('client_secret', { required: true });
  const refreshToken = getInput('refresh_token', { required: true });
  const resourceId = getInput('resource_id');
  const downloadUrl = getInput('download_url');

  if (!resourceId && !downloadUrl) {
    throw new Error('You must provide either "resource_id" or "download_url" input to identify the file to download.');
  }

  return {
    clientId,
    clientSecret,
    refreshToken,
    resourceId: resourceId || undefined,
    downloadUrl: downloadUrl || undefined,
    destination: getInput('destination') || 'zoho-downloads',
    region: (getInput('region') || 'com').toLowerCase(),
    organizationId: getInput('organization_id') || undefined,
    workspaceId: getInput('workspace_id') || undefined,
    versionId: getInput('version_id') || undefined,
    timeoutMs: toInteger(getInput('timeout_ms'), 120000),
    retries: toInteger(getInput('retries'), 2),
    overwrite: toBoolean(getInput('overwrite'), false),
    followFolderStructure: toBoolean(getInput('follow_folder_structure'), true),
  };
}

async function run() {
  try {
    const inputs = getInputs();
    info('Starting download from Zoho WorkDrive...');

    const metadata = await downloadFromZoho(inputs);

    info(`Download completed: ${metadata.targetPath}`);
    setOutput('file_name', metadata.fileName);
    setOutput('file_path', metadata.targetPath);
    setOutput('content_type', metadata.contentType || '');
    setOutput('file_size', Number.isNaN(metadata.size) ? '' : String(metadata.size));
  } catch (err) {
    if (err instanceof Error) {
      setFailed(err.message);
    } else {
      setFailed(`Unexpected error: ${JSON.stringify(err)}`);
    }
  }
}

run();
