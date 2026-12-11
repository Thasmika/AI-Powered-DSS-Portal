import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateWarehouseRequest,
  createWarehouseRequestSchema,
  PERMISSIONS,
  type SiteHeadChangeRequest,
  siteHeadChangeRequestSchema,
  type UpdateWarehouseRequest,
  updateWarehouseRequestSchema,
  type WarehouseView,
} from '@dss/shared';
import type { Request } from 'express';
import { warehouseScope } from '../access/access.service.js';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { PrismaService } from '../database/prisma.service.js';
import { warehouseSelect, WarehousesService } from './warehouses.service.js';

/**
 * Warehouses, limited to the caller's scope (Step 2 guide 8.3).
 * Outside the scope answers 404, so a person cannot learn that the record exists.
 */
@ApiTags('Warehouses')
@Controller('warehouses')
export class WarehousesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly warehouses: WarehousesService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.WAREHOUSES_VIEW)
  @ApiOperation({ summary: 'Warehouses in your scope [warehouses.view]' })
  async list(@CurrentCaller() caller: Caller): Promise<WarehouseView[]> {
    return this.prisma.client.warehouse.findMany({
      where: warehouseScope(caller),
      select: warehouseSelect,
      orderBy: { code: 'asc' },
    });
  }

  @Post()
  @RequirePermissions(PERMISSIONS.REFERENCE_MANAGE)
  @ApiOperation({ summary: 'Add a warehouse [reference.manage]' })
  @ApiBody({ schema: bodySchema(createWarehouseRequestSchema) })
  create(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(createWarehouseRequestSchema)) body: CreateWarehouseRequest,
    @Req() request: Request,
  ): Promise<WarehouseView> {
    return this.warehouses.create(caller, body, clientInfo(request));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.WAREHOUSES_VIEW)
  @ApiOperation({ summary: 'One warehouse; 404 when outside your scope [warehouses.view]' })
  async get(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<WarehouseView> {
    const warehouse = await this.prisma.client.warehouse.findFirst({
      where: { AND: [{ id }, warehouseScope(caller)] },
      select: warehouseSelect,
    });
    if (!warehouse) throw new NotFoundException('Warehouse not found');
    return warehouse;
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.REFERENCE_MANAGE)
  @ApiOperation({ summary: 'Change the name or switch a warehouse on or off [reference.manage]' })
  @ApiBody({ schema: bodySchema(updateWarehouseRequestSchema) })
  update(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateWarehouseRequestSchema)) body: UpdateWarehouseRequest,
    @Req() request: Request,
  ): Promise<WarehouseView> {
    return this.warehouses.update(caller, id, body, clientInfo(request));
  }

  @Put(':id/site-head')
  @RequirePermissions(PERMISSIONS.SITE_HEAD_CHANGE)
  @ApiOperation({ summary: 'Change the Site Head, with a reason [warehouses.siteHead]' })
  @ApiBody({ schema: bodySchema(siteHeadChangeRequestSchema) })
  changeSiteHead(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(siteHeadChangeRequestSchema)) body: SiteHeadChangeRequest,
    @Req() request: Request,
  ): Promise<WarehouseView> {
    return this.warehouses.changeSiteHead(caller, id, body, clientInfo(request));
  }
}
