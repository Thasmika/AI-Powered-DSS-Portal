import { execFile } from 'node:child_process';
import path from 'node:path';

/**
 * Virus check of uploaded files (I-04). VIRUS_SCANNER=defender uses Microsoft Defender's
 * command line; none skips the check and is refused in production.
 */

export type ScannerKind = 'defender' | 'none';

export interface ScanResult {
  status: 'CLEAN' | 'INFECTED' | 'SKIPPED';
  detail: string;
}

export interface VirusScanner {
  readonly kind: ScannerKind;
  /** Throws when the scanner itself fails, so the job is tried again later. */
  scan(filePath: string): Promise<ScanResult>;
}

/** Reads VIRUS_SCANNER. Defaults to none outside production; production must choose defender. */
export function scannerKindFrom(
  value: string | undefined,
  appEnv: string | undefined,
): ScannerKind {
  const kind = (value ?? '').trim().toLowerCase() || (appEnv === 'production' ? '' : 'none');
  if (kind !== 'defender' && kind !== 'none') {
    throw new Error('VIRUS_SCANNER must be defender or none');
  }
  if (kind === 'none' && appEnv === 'production') {
    throw new Error('VIRUS_SCANNER=none is not allowed in production');
  }
  return kind;
}

export const skippingScanner: VirusScanner = {
  kind: 'none',
  scan: () =>
    Promise.resolve({ status: 'SKIPPED', detail: 'Virus check switched off (VIRUS_SCANNER=none)' }),
};

type Runner = (file: string, args: string[]) => Promise<{ code: number; output: string }>;

const runProcess: Runner = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 120_000, windowsHide: true }, (error, stdout, stderr) => {
      const output = `${stdout}${stderr}`.trim();
      if (error && typeof error.code !== 'number') {
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      resolve({ code: typeof error?.code === 'number' ? error.code : 0, output });
    });
  });

export function defaultDefenderPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(env.ProgramFiles ?? 'C:\\Program Files', 'Windows Defender', 'MpCmdRun.exe');
}

/** MpCmdRun prints "found 1 threats" (or a "Threat" line) when it really found something. */
const THREAT_FOUND = /found\s+[1-9]\d*\s+threat|^\s*threat\s/im;

/**
 * MpCmdRun -Scan -ScanType 3 -File <path> -DisableRemediation:
 * exit code 0 means no threat. Exit code 2 is used both for "threat found" and for
 * "Defender is switched off" (hr = 0x80004005), so a threat is recorded only when the
 * output says so; anything else is a scanner failure and the file stays blocked.
 * -DisableRemediation leaves the file in place so the system can record and block it.
 */
export function defenderScanner(
  executable = defaultDefenderPath(),
  run: Runner = runProcess,
): VirusScanner {
  return {
    kind: 'defender',
    async scan(filePath) {
      const { code, output } = await run(executable, [
        '-Scan',
        '-ScanType',
        '3',
        '-File',
        filePath,
        '-DisableRemediation',
      ]);
      const detail = output.split(/\r?\n/).slice(-3).join(' ').slice(0, 500);
      if (code === 0) return { status: 'CLEAN', detail: 'Microsoft Defender: no threats found' };
      if (code === 2 && THREAT_FOUND.test(output)) {
        return { status: 'INFECTED', detail: detail || 'Microsoft Defender found a threat' };
      }
      throw new Error(`Microsoft Defender scan failed (exit code ${code}): ${detail}`);
    },
  };
}

export function createScanner(kind: ScannerKind): VirusScanner {
  return kind === 'defender' ? defenderScanner() : skippingScanner;
}
