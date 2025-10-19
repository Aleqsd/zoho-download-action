import { appendFileSync, writeFileSync } from 'node:fs';

function toCommandValue(input: unknown): string {
  if (input === null || input === undefined) {
    return '';
  }

  if (typeof input === 'string') {
    return input;
  }

  return JSON.stringify(input);
}

function toCommandProperties(properties: Record<string, string>): string {
  const keys = Object.keys(properties);
  if (keys.length === 0) {
    return '';
  }

  return ` ${keys.map((key) => `${key}=${escapeProperty(properties[key])}`).join(',')}`;
}

function escapeData(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(s: string): string {
  return s.replace(/%/g, '%25').replace(/:/g, '%3A').replace(/,/g, '%2C');
}

function issueCommand(command: string, properties: Record<string, string>, message: unknown): void {
  const cmd = `::${command}${toCommandProperties(properties)}::${escapeData(toCommandValue(message))}`;
  process.stdout.write(cmd + '\n');
}

export function getInput(name: string, options?: { required?: boolean }): string {
  const upperName = name.replace(/ /g, '_').toUpperCase();
  const value = process.env[`INPUT_${upperName}`] ?? '';
  if (options?.required && value.trim() === '') {
    throw new Error(`Input required and not supplied: ${name}`);
  }

  return value.trim();
}

export function info(message: string): void {
  issueCommand('notice', {}, message);
}

export function warning(message: string): void {
  issueCommand('warning', {}, message);
}

export function error(message: string): void {
  issueCommand('error', {}, message);
}

export function setFailed(message: string): void {
  error(message);
  process.exitCode = 1;
}

export function setOutput(name: string, value: unknown): void {
  const filePath = process.env.GITHUB_OUTPUT;
  if (filePath) {
    const output = `${name}=${toCommandValue(value)}\n`;
    appendFileSync(filePath, output, { encoding: 'utf8' });
  } else {
    issueCommand('set-output', { name }, value);
  }
}

export function addPath(inputPath: string): void {
  const filePath = process.env.GITHUB_PATH;
  if (filePath) {
    appendFileSync(filePath, `${inputPath}\n`, { encoding: 'utf8' });
  } else {
    issueCommand('add-path', {}, inputPath);
  }
}

export function saveState(name: string, value: unknown): void {
  const filePath = process.env.GITHUB_STATE;
  const encoded = toCommandValue(value);
  if (filePath) {
    appendFileSync(filePath, `${name}=${encoded}\n`, { encoding: 'utf8' });
  } else {
    issueCommand('save-state', { name }, encoded);
  }
}

export function exportVariable(name: string, value: unknown): void {
  const filePath = process.env.GITHUB_ENV;
  const converted = toCommandValue(value);
  if (filePath) {
    const delimiter = '_GitHubActionsFileCommandDelim_';
    writeFileSync(filePath, `${name}<<${delimiter}\n${converted}\n${delimiter}\n`, {
      encoding: 'utf8',
      flag: 'a',
    });
  } else {
    issueCommand('set-env', { name }, converted);
  }
}
