import { getInput } from './core';

export type ZohoRegion =
  | 'com'
  | 'eu'
  | 'in'
  | 'com.cn'
  | 'com.au'
  | 'jp';

export interface ActionInputs {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  resourceId?: string;
  downloadUrl?: string;
  destination: string;
  region: ZohoRegion;
  organizationId?: string;
  workspaceId?: string;
  versionId?: string;
  timeoutMs: number;
  retries: number;
  overwrite: boolean;
  followFolderStructure: boolean;
}

function toBoolean(input: string, defaultValue = false): boolean {
  if (!input) {
    return defaultValue;
  }

  const normalized = input.trim().toLowerCase();
  return ['1', 'true', 'yes', 'y', 'on'].includes(normalized);
}

function toInteger(input: string, defaultValue: number): number {
  if (!input) {
    return defaultValue;
  }

  const parsed = Number.parseInt(input, 10);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

export function getInputs(): ActionInputs {
  const clientId = getInput('client_id', { required: true });
  const clientSecret = getInput('client_secret', { required: true });
  const refreshToken = getInput('refresh_token', { required: true });
  const resourceId = getInput('resource_id');
  const downloadUrl = getInput('download_url');

  if (!resourceId && !downloadUrl) {
    throw new Error(
      'You must provide either "resource_id" or "download_url" input to identify the file to download.',
    );
  }

  const destination = getInput('destination') || 'zoho-downloads';
  const region = (getInput('region') || 'com').toLowerCase() as ZohoRegion;
  const organizationId = getInput('organization_id');
  const workspaceId = getInput('workspace_id');
  const versionId = getInput('version_id');
  const timeoutMs = toInteger(getInput('timeout_ms'), 120000);
  const retries = toInteger(getInput('retries'), 2);
  const overwrite = toBoolean(getInput('overwrite'), false);
  const followFolderStructure = toBoolean(getInput('follow_folder_structure'), true);

  return {
    clientId,
    clientSecret,
    refreshToken,
    resourceId: resourceId || undefined,
    downloadUrl: downloadUrl || undefined,
    destination,
    region,
    organizationId: organizationId || undefined,
    workspaceId: workspaceId || undefined,
    versionId: versionId || undefined,
    timeoutMs,
    retries,
    overwrite,
    followFolderStructure,
  };
}
