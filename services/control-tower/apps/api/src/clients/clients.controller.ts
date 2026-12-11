import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ClientListQuery,
  clientListQuerySchema,
  type ClientListResponse,
  type ClientView,
  type ClientWarehousesRequest,
  clientWarehousesRequestSchema,
  type CreateClientRequest,
  createClientRequestSchema,
  PERMISSIONS,
  type UpdateClientRequest,
  updateClientRequestSchema,
} from '@dss/shared';
import type { Request } from 'express';
import { clientInfo } from '../common/client-info.js';
import { type Caller, CurrentCaller, RequirePermissions } from '../common/decorators.js';
import { bodySchema } from '../common/openapi.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ClientsService } from './clients.service.js';

/** Clients in the caller's scope (D5: an MBD member sees own clients only). */
@ApiTags('Clients')
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CLIENTS_VIEW)
  @ApiOperation({
    summary: 'Clients in your scope, with search, filters and paging [clients.view]',
  })
  list(
    @CurrentCaller() caller: Caller,
    @Query(new ZodValidationPipe(clientListQuerySchema)) query: ClientListQuery,
  ): Promise<ClientListResponse> {
    return this.clients.list(caller, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CLIENTS_MANAGE)
  @ApiOperation({ summary: 'Add a client with its warehouses and MBD owner [clients.manage]' })
  @ApiBody({ schema: bodySchema(createClientRequestSchema) })
  create(
    @CurrentCaller() caller: Caller,
    @Body(new ZodValidationPipe(createClientRequestSchema)) body: CreateClientRequest,
    @Req() request: Request,
  ): Promise<ClientView> {
    return this.clients.create(caller, body, clientInfo(request));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.CLIENTS_VIEW)
  @ApiOperation({ summary: 'One client; 404 when outside your scope [clients.view]' })
  get(@CurrentCaller() caller: Caller, @Param('id', ParseIntPipe) id: number): Promise<ClientView> {
    return this.clients.get(caller, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CLIENTS_MANAGE)
  @ApiOperation({ summary: 'Change name, MBD owner or active [clients.manage]' })
  @ApiBody({ schema: bodySchema(updateClientRequestSchema) })
  update(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(updateClientRequestSchema)) body: UpdateClientRequest,
    @Req() request: Request,
  ): Promise<ClientView> {
    return this.clients.update(caller, id, body, clientInfo(request));
  }

  @Put(':id/warehouses')
  @RequirePermissions(PERMISSIONS.CLIENTS_MANAGE)
  @ApiOperation({ summary: 'Set the warehouses that serve this client [clients.manage]' })
  @ApiBody({ schema: bodySchema(clientWarehousesRequestSchema) })
  setWarehouses(
    @CurrentCaller() caller: Caller,
    @Param('id', ParseIntPipe) id: number,
    @Body(new ZodValidationPipe(clientWarehousesRequestSchema)) body: ClientWarehousesRequest,
    @Req() request: Request,
  ): Promise<ClientView> {
    return this.clients.setWarehouses(caller, id, body.warehouseIds, clientInfo(request));
  }
}
