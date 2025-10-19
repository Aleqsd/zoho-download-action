import { info, setFailed, setOutput } from './core';
import { getInputs } from './config';
import { downloadFromZoho } from './download';

async function run(): Promise<void> {
  try {
    const inputs = getInputs();
    info('Starting download from Zoho WorkDrive...');

    const metadata = await downloadFromZoho(inputs);

    info(`Download completed: ${metadata.targetPath}`);
    setOutput('file_name', metadata.fileName);
    setOutput('file_path', metadata.targetPath);
    setOutput('content_type', metadata.contentType ?? '');
    setOutput('file_size', Number.isNaN(metadata.size) ? '' : metadata.size.toString());
  } catch (error) {
    if (error instanceof Error) {
      setFailed(error.message);
    } else {
      setFailed(`Unexpected error: ${JSON.stringify(error)}`);
    }
  }
}

void run();
