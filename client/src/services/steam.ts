import type { GameInvite } from '../types';

export type GameLauncherId =
  | 'steam'
  | 'epic'
  | 'roblox'
  | 'minecraft'
  | 'battlenet'
  | 'xbox'
  | 'riot'
  | 'custom';

export interface GameLauncherPreset {
  id: GameLauncherId;
  label: string;
  icon: string;
  protocolHint: string;
}

export const GAME_LAUNCHERS: GameLauncherPreset[] = [
  { id: 'steam', label: 'Steam', icon: '🎮', protocolHint: 'steam://joinlobby/<appId>/<lobbyId>' },
  { id: 'epic', label: 'Epic Games', icon: '⚡', protocolHint: 'com.epicgames.launcher://apps/...' },
  { id: 'roblox', label: 'Roblox', icon: '🧱', protocolHint: 'roblox://experiences/start?placeId=...' },
  { id: 'minecraft', label: 'Minecraft', icon: '⛏️', protocolHint: 'minecraft://?addExternalServer=...' },
  { id: 'battlenet', label: 'Battle.net', icon: '🛡️', protocolHint: 'battlenet://...' },
  { id: 'xbox', label: 'Xbox App', icon: '🟢', protocolHint: 'xbox://...' },
  { id: 'riot', label: 'Riot Client', icon: '🔥', protocolHint: 'riotclient://...' },
  { id: 'custom', label: 'Custom App / URL', icon: '🔗', protocolHint: 'Paste any app:// or https:// invite link' },
];

export interface SteamGamePreset {
  name: string;
  appId: string;
  icon: string;
  launcher: GameLauncherId;
  epicAppName?: string;
  robloxPlaceId?: string;
  battlenetCode?: string;
}

export const POPULAR_STEAM_GAMES: SteamGamePreset[] = [
  { name: 'Counter-Strike 2', appId: '730', icon: '🎯', launcher: 'steam' },
  { name: 'Fortnite', appId: 'Fortnite', icon: '🪂', launcher: 'epic', epicAppName: 'Fortnite' },
  { name: 'Rocket League', appId: '252950', icon: '🚀', launcher: 'epic', epicAppName: 'Sugar' },
  { name: 'Roblox', appId: 'Roblox', icon: '🧱', launcher: 'roblox', robloxPlaceId: '2753915549' },
  { name: 'Minecraft', appId: 'Minecraft', icon: '⛏️', launcher: 'minecraft' },
  { name: 'Valorant', appId: 'valorant', icon: '🔥', launcher: 'riot' },
  { name: 'Overwatch 2', appId: 'Pro', icon: '🛡️', launcher: 'battlenet', battlenetCode: 'Pro' },
  { name: 'Apex Legends', appId: '1172470', icon: '🏆', launcher: 'steam' },
  { name: 'Rust', appId: '252490', icon: '🏕️', launcher: 'steam' },
  { name: 'Grand Theft Auto V', appId: '271590', icon: '🚗', launcher: 'steam' },
  { name: 'Lethal Company', appId: '1966720', icon: '📦', launcher: 'steam' },
  { name: 'Palworld', appId: '1623730', icon: '🐾', launcher: 'steam' },
  { name: 'Terraria', appId: '105600', icon: '⛏️', launcher: 'steam' },
  { name: 'Valheim', appId: '892970', icon: '🛡️', launcher: 'steam' },
  { name: 'Dota 2', appId: '570', icon: '⚔️', launcher: 'steam' },
];

class SteamIntegrationService {
  /**
   * Generates a direct native launcher join/invite URI for Steam, Epic Games, Roblox,
   * Minecraft, Battle.net, Xbox, Riot Client, or a custom protocol/URL.
   */
  public createGameInvite(options: {
    gameName: string;
    launcher?: GameLauncherId;
    steamAppId?: string;
    lobbyId?: string;
    inviterName: string;
  }): GameInvite & { launcher: GameLauncherId } {
    const launcher: GameLauncherId = options.launcher || 'steam';
    const appId = (options.steamAppId || '730').trim();
    const rawLobby = (options.lobbyId || '').trim();
    const fallbackLobby = `${Math.floor(100000000000000000 + Math.random() * 900000000000000000)}`;

    let connectUrl = '';
    if (rawLobby && /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawLobby)) {
      // User pasted a direct protocol link (steam://, com.epicgames.launcher://, roblox://, etc.)
      connectUrl = rawLobby;
    } else if (launcher === 'steam') {
      connectUrl = rawLobby
        ? `steam://joinlobby/${appId}/${rawLobby}`
        : `steam://run/${appId}`;
    } else if (launcher === 'epic') {
      const target = rawLobby || appId || 'Fortnite';
      connectUrl = `com.epicgames.launcher://apps/${encodeURIComponent(target)}?action=launch&silent=true`;
    } else if (launcher === 'roblox') {
      const placeId = rawLobby || appId || '2753915549';
      connectUrl = `roblox://experiences/start?placeId=${encodeURIComponent(placeId)}`;
    } else if (launcher === 'minecraft') {
      const addr = rawLobby || 'mc.protutech.vip:25565';
      connectUrl = `minecraft://?addExternalServer=${encodeURIComponent(options.gameName || 'Protutech MC')}|${encodeURIComponent(addr)}`;
    } else if (launcher === 'battlenet') {
      connectUrl = `battlenet://${encodeURIComponent(rawLobby || appId || 'Pro')}`;
    } else if (launcher === 'xbox') {
      connectUrl = rawLobby ? `xbox://party/join/${encodeURIComponent(rawLobby)}` : 'xbox://';
    } else if (launcher === 'riot') {
      connectUrl = `riotclient://launch/${encodeURIComponent(rawLobby || appId || 'valorant')}`;
    } else {
      connectUrl = rawLobby || `steam://run/${appId}`;
    }

    return {
      id: `invite_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      gameName: options.gameName,
      steamAppId: appId,
      lobbyId: rawLobby || fallbackLobby,
      connectUrl,
      inviterName: options.inviterName,
      timestamp: Date.now(),
      launcher,
    };
  }

  /**
   * Formats a GameInvite object into a chat invite message with direct native launcher URI.
   */
  public formatInviteMessage(invite: GameInvite & { launcher?: GameLauncherId }): string {
    const launcherLabel =
      GAME_LAUNCHERS.find(l => l.id === (invite.launcher || 'steam'))?.label.toUpperCase() ||
      'GAME';
    return `🎮 **[${launcherLabel} INVITE]** ${invite.inviterName} invited you to play **${invite.gameName}**!\nDirect Join Link: ${invite.connectUrl}`;
  }

  /**
   * Directly opens Steam, Epic Games, Roblox, Minecraft, Battle.net, Xbox, or Riot on the user's PC.
   */
  public launchGame(connectUrl: string) {
    try {
      const a = document.createElement('a');
      a.href = connectUrl;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      window.open(connectUrl, '_blank');
    }
  }
}

export const steamService = new SteamIntegrationService();
