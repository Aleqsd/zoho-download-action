import { ActionInputs, ZohoRegion } from './config';

type AccessTokenResponse = {
  access_token: string;
  expires_in: number;
  api_domain: string;
};

const REGION_DOMAINS: Record<ZohoRegion, string> = {
  com: 'zoho.com',
  eu: 'zoho.eu',
  in: 'zoho.in',
  'com.cn': 'zoho.com.cn',
  'com.au': 'zoho.com.au',
  jp: 'zoho.jp',
};

export class ZohoWorkDriveClient {
  private readonly inputs: ActionInputs;

  constructor(inputs: ActionInputs) {
    this.inputs = inputs;
  }

  private getAccountsBaseUrl(): string {
    const domain = REGION_DOMAINS[this.inputs.region] ?? REGION_DOMAINS.com;
    return `https://accounts.${domain}`;
  }

  private getWorkDriveBaseUrl(): string {
    const domain = REGION_DOMAINS[this.inputs.region] ?? REGION_DOMAINS.com;
    return `https://workdrive.${domain}`;
  }

  async getAccessToken(): Promise<AccessTokenResponse> {
    const url = new URL('/oauth/v2/token', this.getAccountsBaseUrl());
    url.searchParams.set('refresh_token', this.inputs.refreshToken);
    url.searchParams.set('client_id', this.inputs.clientId);
    url.searchParams.set('client_secret', this.inputs.clientSecret);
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

    return (await response.json()) as AccessTokenResponse;
  }

  buildDownloadUrl(accessTokenResponse: AccessTokenResponse): URL {
    if (this.inputs.downloadUrl) {
      return new URL(this.inputs.downloadUrl);
    }

    if (!this.inputs.resourceId) {
      throw new Error('Missing resource_id input to build download URL.');
    }

    const baseUrl = accessTokenResponse.api_domain
      ? new URL(accessTokenResponse.api_domain).origin
      : this.getWorkDriveBaseUrl();

    const downloadUrl = new URL(`/api/v1/download/${this.inputs.resourceId}`, baseUrl);

    if (this.inputs.organizationId) {
      downloadUrl.searchParams.set('orgId', this.inputs.organizationId);
    }

    if (this.inputs.workspaceId) {
      downloadUrl.searchParams.set('wId', this.inputs.workspaceId);
    }

    if (this.inputs.versionId) {
      downloadUrl.searchParams.set('versionId', this.inputs.versionId);
    }

    return downloadUrl;
  }
}
