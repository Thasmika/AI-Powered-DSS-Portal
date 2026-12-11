import { z } from 'zod';

/**
 * The module registry (PLT-02). Each business module of the Control Tower has one row in the
 * modules table and one entry in the web app's module list. SOP Workflow Management is the
 * first; later modules add their own key here and their own pages, without changing this one.
 */
export const MODULE_KEYS = {
  SOP: 'sop',
} as const;

export type ModuleKey = (typeof MODULE_KEYS)[keyof typeof MODULE_KEYS];

export const MODULE_AUDIT_ACTIONS = { UPDATED: 'MODULE_UPDATED' } as const;

/** One module as the administrator sees it on Administration, Modules. */
export interface ModuleAdminView {
  key: string;
  name: string;
  description: string | null;
  isEnabled: boolean;
  sortOrder: number;
  updatedAt: string;
  /** Open work items of the module, so switching it off is a deliberate choice. */
  openItems: number;
}

export const updateModuleRequestSchema = z
  .strictObject({
    name: z.string().trim().min(3, 'Use 3 to 100 characters').max(100, 'Use 3 to 100 characters'),
    description: z
      .string()
      .trim()
      .max(500, 'Use at most 500 characters')
      .transform((text) => text || null)
      .nullable(),
    isEnabled: z.boolean(),
    sortOrder: z.number().int().min(0).max(999),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change');
export type UpdateModuleRequest = z.infer<typeof updateModuleRequestSchema>;
