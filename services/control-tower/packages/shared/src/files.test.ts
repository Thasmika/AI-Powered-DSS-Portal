import { describe, expect, it } from 'vitest';
import {
  fileExtension,
  fileProblem,
  isDownloadable,
  isDownloadableKind,
  looksLikeProgram,
  opensInBrowser,
} from './files.js';

const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

const PDF = text('%PDF-1.7\n%made-up\n');
const ZIP = bytes(0x50, 0x4b, 0x03, 0x04, 0x14, 0x00);
const OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const EXE = bytes(0x4d, 0x5a, 0x90, 0x00, 0x03);

const file = (name: string, head: Uint8Array, size = 1000) => ({ name, head, size });

describe('opening and downloading', () => {
  it('opens PDFs and pictures in the browser, and downloads everything else', () => {
    expect(opensInBrowser('Procedure.PDF')).toBe(true);
    expect(opensInBrowser('signature.jpeg')).toBe(true);
    expect(opensInBrowser('Procedure.docx')).toBe(false);
    expect(opensInBrowser('mail.msg')).toBe(false);
  });

  it('never downloads a signature', () => {
    expect(isDownloadableKind('SIGNATURE')).toBe(false);
    expect(isDownloadableKind('SOP_DOCUMENT')).toBe(true);
    expect(isDownloadableKind('EVIDENCE')).toBe(true);
  });
});

describe('fileProblem (C-09)', () => {
  it('accepts a PDF and a DOCX as SOP documents', () => {
    expect(fileProblem(file('WH01-ABC.pdf', PDF), 'SOP_DOCUMENT', 25)).toBeNull();
    expect(fileProblem(file('Draft.DOCX', ZIP), 'SOP_DOCUMENT', 25)).toBeNull();
  });

  it('refuses Excel, old Word and images as SOP documents', () => {
    expect(fileProblem(file('list.xlsx', ZIP), 'SOP_DOCUMENT', 25)).toMatch(/\.pdf, \.docx/);
    expect(fileProblem(file('old.doc', OLE), 'SOP_DOCUMENT', 25)).not.toBeNull();
    expect(fileProblem(file('photo.png', PNG), 'SOP_DOCUMENT', 25)).not.toBeNull();
  });

  it('accepts the wider evidence list, including e-mails', () => {
    expect(fileProblem(file('confirmation.msg', OLE), 'EVIDENCE', 25)).toBeNull();
    expect(
      fileProblem(file('reply.eml', text('From: a@example.com\r\n')), 'EVIDENCE', 25),
    ).toBeNull();
    expect(fileProblem(file('rates.xls', OLE), 'EVIDENCE', 25)).toBeNull();
    expect(fileProblem(file('site.png', PNG), 'EVIDENCE', 25)).toBeNull();
  });

  it('always refuses a program, whatever its name', () => {
    expect(fileProblem(file('setup.exe', EXE), 'EVIDENCE', 25)).toBe('Programs cannot be uploaded');
    expect(fileProblem(file('invoice.pdf', EXE), 'SOP_DOCUMENT', 25)).toBe(
      'Programs cannot be uploaded',
    );
  });

  it('refuses a file whose content does not match its extension', () => {
    expect(fileProblem(file('fake.pdf', ZIP), 'SOP_DOCUMENT', 25)).toMatch(/not a real \.pdf/);
    expect(fileProblem(file('binary.eml', bytes(0x41, 0x00, 0x42)), 'EVIDENCE', 25)).not.toBeNull();
  });

  it('refuses empty files and files over the size limit', () => {
    expect(fileProblem(file('a.pdf', PDF, 0), 'SOP_DOCUMENT', 25)).toBe('The file is empty');
    expect(fileProblem(file('a.pdf', PDF, 2 * 1024 * 1024), 'SOP_DOCUMENT', 1)).toBe(
      'The file is larger than 1 MB',
    );
    expect(fileProblem(file('a.pdf', PDF, 1024 * 1024), 'SOP_DOCUMENT', 1)).toBeNull();
  });
});

describe('file helpers', () => {
  it('reads the extension in lower case', () => {
    expect(fileExtension('Report.Final.PDF')).toBe('pdf');
    expect(fileExtension('README')).toBe('');
    expect(fileExtension('.hidden')).toBe('');
  });

  it('recognises Windows and Linux programs', () => {
    expect(looksLikeProgram(EXE)).toBe(true);
    expect(looksLikeProgram(bytes(0x7f, 0x45, 0x4c, 0x46))).toBe(true);
    expect(looksLikeProgram(PDF)).toBe(false);
  });

  it('allows downloads only after a passed or switched-off scan', () => {
    expect(isDownloadable('CLEAN')).toBe(true);
    expect(isDownloadable('SKIPPED')).toBe(true);
    expect(isDownloadable('PENDING')).toBe(false);
    expect(isDownloadable('INFECTED')).toBe(false);
  });
});
