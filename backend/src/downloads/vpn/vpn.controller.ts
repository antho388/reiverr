import { Body, Controller, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AdminAccessControl } from '../../auth/auth.guard.js';
import { VpnServerDto, VpnSettingsDto, VpnStatusDto } from './vpn.dto.js';
import { VpnService } from './vpn.service.js';

@ApiTags('downloads')
@Controller('downloads/vpn')
@UseGuards(AdminAccessControl)
export class VpnController {
  constructor(private readonly vpnService: VpnService) {}

  @Get('settings')
  @ApiOkResponse({ type: VpnSettingsDto })
  getVpnSettings(): Promise<VpnSettingsDto> {
    return this.vpnService.getSettings();
  }

  @Put('settings')
  @ApiOkResponse({ type: VpnSettingsDto })
  updateVpnSettings(@Body() settings: VpnSettingsDto): Promise<VpnSettingsDto> {
    return this.vpnService.updateSettings(settings);
  }

  @Get('status')
  @ApiOkResponse({ type: VpnStatusDto })
  getVpnStatus(): VpnStatusDto {
    return this.vpnService.getStatus();
  }

  @Get('servers')
  @ApiOkResponse({ type: VpnServerDto, isArray: true })
  getVpnServers(): Promise<VpnServerDto[]> {
    return this.vpnService.listServers();
  }

  @Post('reconnect')
  reconnectVpn(): Promise<void> {
    return this.vpnService.reconnect();
  }
}
