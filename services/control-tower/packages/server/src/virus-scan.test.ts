import { describe, expect, it } from 'vitest';
import { defenderScanner, scannerKindFrom, skippingScanner } from './virus-scan.js';

describe('scannerKindFrom', () => {
  it('defaults to none outside production', () => {
    expect(scannerKindFrom(undefined, 'development')).toBe('none');
    expect(scannerKindFrom('Defender', 'test')).toBe('defender');
  });

  it('refuses none, an empty value and unknown scanners in production', () => {
    expect(() => scannerKindFrom('none', 'production')).toThrow(/not allowed in production/);
    expect(() => scannerKindFrom(undefined, 'production')).toThrow(/defender or none/);
    expect(() => scannerKindFrom('clamav', 'development')).toThrow(/defender or none/);
    expect(scannerKindFrom('defender', 'production')).toBe('defender');
  });
});

describe('defenderScanner', () => {
  const runs: string[][] = [];
  const fake = (code: number, output = '') =>
    defenderScanner('MpCmdRun.exe', (_file, args) => {
      runs.push(args);
      return Promise.resolve({ code, output });
    });

  it('runs a custom scan of one file without removing it', async () => {
    await fake(0).scan('C:\\store\\a.pdf');
    expect(runs.at(-1)).toEqual([
      '-Scan',
      '-ScanType',
      '3',
      '-File',
      'C:\\store\\a.pdf',
      '-DisableRemediation',
    ]);
  });

  it('reads exit code 0 as clean and 2 as infected', async () => {
    expect((await fake(0).scan('a')).status).toBe('CLEAN');
    const infected = await fake(2, 'Scanning...\nThreat Virus:DOS/EICAR_Test_File found').scan('a');
    expect(infected.status).toBe('INFECTED');
    expect(infected.detail).toContain('EICAR');
  });

  it('throws on any other exit code, so the job is retried', async () => {
    await expect(fake(5, 'Access denied').scan('a')).rejects.toThrow(/exit code 5/);
  });

  it('does not call a file infected when Defender is switched off (also exit code 2)', async () => {
    const off = fake(2, 'CmdTool: Failed with hr = 0x80004005. Check MpCmdRun.log');
    await expect(off.scan('a')).rejects.toThrow(/exit code 2.*0x80004005/);
    const counted = await fake(2, 'Scan finished.\nScanning a found 1 threats.').scan('a');
    expect(counted.status).toBe('INFECTED');
  });

  it('skips when switched off', async () => {
    expect((await skippingScanner.scan('a')).status).toBe('SKIPPED');
  });
});
