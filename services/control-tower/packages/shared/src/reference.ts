import { z } from 'zod';
import type { WarehouseSummary } from './users.js';

/** Reference data shapes (Step 3): warehouses, clients, holidays, teams and people. */

const nameSchema = (max: number) => z.string().trim().min(1, 'Enter a name').max(max);
const idSchema = z.number().int().positive();

/** Warehouse codes such as WH01. Fixed once created, because SOP IDs start with them. */
export const warehouseCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Use 2 to 10 letters and digits, starting with a letter');

/** Client codes such as ABC, used in SOP IDs (WH01-ABC). Fixed once created. */
export const clientCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, 'Use 2 to 10 letters and digits, starting with a letter')
  .refine((code) => code !== 'GENERAL', 'GENERAL is kept for warehouse-level SOPs');

const warehouseIdsSchema = z
  .array(idSchema)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, 'Each warehouse only once');

export const createWarehouseRequestSchema = z.strictObject({
  code: warehouseCodeSchema,
  name: nameSchema(100),
});
export type CreateWarehouseRequest = z.infer<typeof createWarehouseRequestSchema>;

export const updateWarehouseRequestSchema = z
  .strictObject({ name: nameSchema(100), isActive: z.boolean() })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change');
export type UpdateWarehouseRequest = z.infer<typeof updateWarehouseRequestSchema>;

/** The DSS Manager's temporary Site Head change (section 3.1). The reason is kept in the audit log. */
export const siteHeadChangeRequestSchema = z.strictObject({
  siteHeadUserId: idSchema.nullable(),
  reason: z.string().trim().min(3, 'Give a reason').max(500),
});
export type SiteHeadChangeRequest = z.infer<typeof siteHeadChangeRequestSchema>;

export const createClientRequestSchema = z.strictObject({
  code: clientCodeSchema,
  name: nameSchema(150),
  mbdOwnerUserId: idSchema.nullable().default(null),
  warehouseIds: warehouseIdsSchema.default([]),
});
export type CreateClientRequest = z.infer<typeof createClientRequestSchema>;

export const updateClientRequestSchema = z
  .strictObject({
    name: nameSchema(150),
    mbdOwnerUserId: idSchema.nullable(),
    isActive: z.boolean(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, 'Nothing to change');
export type UpdateClientRequest = z.infer<typeof updateClientRequestSchema>;

export const clientWarehousesRequestSchema = z.strictObject({ warehouseIds: warehouseIdsSchema });
export type ClientWarehousesRequest = z.infer<typeof clientWarehousesRequestSchema>;

export const clientListQuerySchema = z.strictObject({
  search: z.string().trim().max(100).optional(),
  warehouseId: z.coerce.number().int().positive().optional(),
  active: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(25),
  sort: z.enum(['code', 'name']).default('code'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type ClientListQuery = z.infer<typeof clientListQuerySchema>;

/** A calendar day written as YYYY-MM-DD. */
export const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, 'This date does not exist');

export const createHolidayRequestSchema = z.strictObject({
  date: dateKeySchema,
  name: nameSchema(100),
});
export type CreateHolidayRequest = z.infer<typeof createHolidayRequestSchema>;

export const holidayListQuerySchema = z.strictObject({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});

export const dueDateQuerySchema = z.strictObject({
  from: z.iso.datetime({
    offset: true,
    message: 'Give a date and time, for example 2026-11-20T15:00:00+05:30',
  }),
  days: z.coerce.number().min(0).max(365),
});
export type DueDateQuery = z.infer<typeof dueDateQuerySchema>;

export const updateTeamRequestSchema = z.strictObject({ leadUserId: idSchema.nullable() });
export type UpdateTeamRequest = z.infer<typeof updateTeamRequestSchema>;

export const peopleQuerySchema = z.strictObject({
  roleKey: z.string().max(30).optional(),
  teamKey: z.string().max(30).optional(),
});

export interface PersonOption {
  id: number;
  fullName: string;
  email: string;
  team: string;
}

export interface ClientView {
  id: number;
  code: string;
  name: string;
  isActive: boolean;
  mbdOwner: { id: number; fullName: string } | null;
  /** Active links only. */
  warehouses: WarehouseSummary[];
  /** Worked out from the client's SOPs; nobody sets it by hand. */
  dssAssignment: {
    /** The DSS owners of the client's SOPs. */
    owners: string[];
    /** Who uploaded the newest SOP document of the client. */
    lastEditedBy: string | null;
    lastEditedAt: string | null;
  };
}

export interface ClientListResponse {
  items: ClientView[];
  total: number;
  page: number;
  pageSize: number;
}

export interface HolidayView {
  id: number;
  date: string;
  name: string;
}

export interface DueDateResponse {
  from: string;
  days: number;
  dueAt: string;
}
