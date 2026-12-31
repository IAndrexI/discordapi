'use strict';

const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const {
  createAccountService,
  handleAccountRoutes,
  verifyPassword,
  isValidEmail,
} = require('./accountEmail.cjs');
const { createDiscordClientBridge } = require('./discordClientBridge.cjs');

const DEFAULT_DATA_DIR = path.resolve(__dirname, '../server-data');

// Real Discord Remote Auth v2 QR Login Sessions
const discordQrSessions = new Map();

function cleanupExpiredQrSessions() {
  const now = Date.now();
  for (const [id, sess] of discordQrSessions.entries()) {
    if (now - sess.createdAt > 180000) {
      try {
        if (sess.heartbeatTimer) clearInterval(sess.heartbeatTimer);
        if (sess.ws) sess.ws.close();
      } catch {
        // Ignore
      }
      discordQrSessions.delete(id);
    }
  }
}

async function startDiscordRemoteAuthQrSession(db, store) {
  cleanupExpiredQrSessions();
  const WebSocket = require('ws');
  const QRCode = require('qrcode');

  const sessionId = `qr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const encodedPublicKey = publicKey.toString('base64');

  const session = {
    id: sessionId,
    status: 'initializing',
    createdAt: Date.now(),
    expiresAt: Date.now() + 120000,
    qrUrl: null,
    qrDataUrl: null,
    scannedUser: null,
    token: null,
    user: null,
    error: null,
    ws: null,
    heartbeatTimer: null,
  };
  discordQrSessions.set(sessionId, session);

  return new Promise((resolve) => {
    let settled = false;
    const finishInit = () => {
      if (settled) return;
      settled = true;
      resolve(session);
    };

    const initTimeout = setTimeout(() => {
      if (!session.qrUrl) {
        session.status = 'error';
        session.error = 'Timed out connecting to Discord QR Gateway.';
      }
      finishInit();
    }, 7000);

    try {
      const ws = new WebSocket('wss://remote-auth-gateway.discord.gg/?v=2', {
        headers: {
          Origin: 'https://discord.com',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
      });
      session.ws = ws;

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(String(raw));
          if (msg.op === 'hello') {
            const hbMs = Number(msg.heartbeat_interval) || 41250;
            session.expiresAt = Date.now() + (Number(msg.timeout_ms) || 120000);
            session.heartbeatTimer = setInterval(() => {
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ op: 'heartbeat' }));
              }
            }, hbMs);
            ws.send(JSON.stringify({ op: 'init', encoded_public_key: encodedPublicKey }));
          } else if (msg.op === 'nonce_proof') {
            const decrypted = crypto.privateDecrypt(
              {
                key: privateKey,
                padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                oaepHash: 'sha256',
              },
              Buffer.from(msg.encrypted_nonce, 'base64')
            );
            const proof = crypto
              .createHash('sha256')
              .update(decrypted)
              .digest('base64')
              .replace(/\+/g, '-')
              .replace(/\//g, '_')
              .replace(/=+$/, '');
            ws.send(JSON.stringify({ op: 'nonce_proof', proof }));
          } else if (msg.op === 'pending_remote_init' && msg.fingerprint) {
            session.qrUrl = `https://discord.com/ra/${msg.fingerprint}`;
            session.qrDataUrl = await QRCode.toDataURL(session.qrUrl, {
              width: 240,
              margin: 2,
              color: { dark: '#111827', light: '#ffffff' },
            });
            session.status = 'ready';
            clearTimeout(initTimeout);
            finishInit();
          } else if (msg.op === 'pending_ticket' && msg.encrypted_user_payload) {
            const payloadBuf = crypto.privateDecrypt(
              {
                key: privateKey,
                padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                oaepHash: 'sha256',
              },
              Buffer.from(msg.encrypted_user_payload, 'base64')
            );
            const [uid, discrim, avatarHash, username] = payloadBuf.toString('utf8').split(':');
            session.scannedUser = {
              id: uid,
              discriminator: discrim,
              username: username || 'Discord User',
              avatarUrl:
                avatarHash && avatarHash !== '0'
                  ? `https://cdn.discordapp.com/avatars/${uid}/${avatarHash}.png`
                  : null,
            };
            session.status = 'scanned';
          } else if (msg.op === 'pending_login' && msg.ticket) {
            const exchangeRes = await fetch('https://discord.com/api/v9/users/@me/remote-auth/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ticket: msg.ticket }),
            });
            const exchangeData = await exchangeRes.json().catch(() => null);
            if (!exchangeRes.ok || !exchangeData?.encrypted_token) {
              session.status = 'error';
              session.error = 'Discord rejected QR login ticket.';
              return;
            }
            const tokenBuf = crypto.privateDecrypt(
              {
                key: privateKey,
                padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
                oaepHash: 'sha256',
              },
              Buffer.from(exchangeData.encrypted_token, 'base64')
            );
            const token = tokenBuf.toString('utf8').trim();
            session.token = token;
            const meRes = await fetchDiscordApi('/users/@me', token);
            session.user = meRes.ok ? meRes.data : session.scannedUser;
            session.status = 'connected';
            db.discordAuth = {
              ...(db.discordAuth || {}),
              token,
              authType: 'qr_remote_auth',
              user: session.user,
              connectedAt: Date.now(),
            };
            store.save();
            if (session.heartbeatTimer) clearInterval(session.heartbeatTimer);
            ws.close();
          } else if (msg.op === 'cancel') {
            session.status = 'cancelled';
            if (session.heartbeatTimer) clearInterval(session.heartbeatTimer);
            ws.close();
          }
        } catch (err) {
          session.status = 'error';
          session.error = err?.message || 'QR gateway error';
          clearTimeout(initTimeout);
          finishInit();
        }
      });

      ws.on('error', (err) => {
        if (session.status !== 'connected') {
          session.status = 'error';
          session.error = err?.message || 'Could not reach Discord QR Gateway';
        }
        clearTimeout(initTimeout);
        finishInit();
      });

      ws.on('close', () => {
        if (session.heartbeatTimer) clearInterval(session.heartbeatTimer);
        if (session.status === 'ready' || session.status === 'scanned') {
          session.status = 'expired';
        }
      });
    } catch (err) {
      session.status = 'error';
      session.error = err?.message || 'Failed to start QR login session';
      clearTimeout(initTimeout);
      finishInit();
    }
  });
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-Discord-Token, X-Requested-With, X-File-Id, X-Chunk-Index',
};

function setCorsHeaders(res) {
  for (const [key, val] of Object.entries(CORS_HEADERS)) {
    res.setHeader(key, val);
  }
}

function sendJson(res, statusCode, payload) {
  if (res.writableEnded) return;
  setCorsHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function sendHtml(res, statusCode, html) {
  if (res.writableEnded) return;
  setCorsHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}

function sanitizeUsername(raw) {
  const cleaned = String(raw || 'andrex')
    .trim()
    .replace(/^@/, '')
    .split(':')[0]
    .replace(/[^a-zA-Z0-9._-]/g, '');
  return cleaned || 'andrex';
}

function sanitizeFileName(name) {
  const base = path.basename(String(name || 'upload.bin')).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base || 'upload.bin';
}

async function readRawBody(req) {
  if (Buffer.isBuffer(req.rawBody)) return req.rawBody;
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  if (req.body && typeof req.body === 'object') {
    return Buffer.from(JSON.stringify(req.body), 'utf8');
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const buf = await readRawBody(req);
  if (!buf || buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    return {};
  }
}

function createSeedDatabase() {
  const now = Date.now();

  const members = [
    {
      userId: '@andrex:local.protutech',
      displayName: 'andrex',
      presence: 'online',
      statusMsg: '',
      pronouns: 'he/him',
      bio: 'Protutech Self-Hosted + Hybrid Architect',
      badges: ['Self-Hosted Admin', 'Hybrid Bridge'],
      isDiscordBridged: false,
    },
  ];

  const rooms = [
    // Proprietary Server: Protutech Main Hub (replaces legacy Polar Ice Caps seed)
    {
      id: '!proto_general:local.protutech',
      name: 'general',
      topic: 'Protutech Main Hub — Self-Hosted Node v24 chat, slash commands (/ping, /roll, /mc, /poll), and real-time SSE',
      isDirect: false,
      isGroupChat: false,
      isVoice: false,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [...members],
      unreadCount: 0,
      lastMessageTimestamp: now - 120000,
    },
    {
      id: '!proto_announcements:local.protutech',
      name: 'announcements',
      topic: 'Self-hosted engine status, updates, and release notes',
      isDirect: false,
      isGroupChat: false,
      isVoice: false,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [...members],
      unreadCount: 0,
      lastMessageTimestamp: now - 300000,
    },
    {
      id: '!proto_scripts:local.protutech',
      name: 'scripts-and-webhooks',
      topic: 'Compatible webhooks, custom JS script hooks, and automated relays',
      isDirect: false,
      isGroupChat: false,
      isVoice: false,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [...members],
      unreadCount: 0,
      lastMessageTimestamp: now - 240000,
    },
    {
      id: '!proto_minecraft:local.protutech',
      name: 'minecraft-chat',
      topic: 'Live Minecraft SMP <-> Protutech & Bridge chat (!mc list, webhook ingest)',
      isDirect: false,
      isGroupChat: false,
      isVoice: false,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [...members],
      unreadCount: 0,
      lastMessageTimestamp: now - 180000,
    },
    {
      id: '!proto_files:local.protutech',
      name: 'large-file-drops',
      topic: 'Zero-size-cap chunked uploads & P2P direct file transfers',
      isDirect: false,
      isGroupChat: false,
      isVoice: false,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [...members],
      unreadCount: 0,
      lastMessageTimestamp: now - 400000,
    },
    {
      id: '!proto_voice:local.protutech',
      name: '🔊 Protutech Voice Lounge',
      topic: 'Ultra-low latency 48kHz voice, HD camera, 60fps screen share & Co-Browse Together',
      isDirect: false,
      isGroupChat: false,
      isVoice: true,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [...members],
      unreadCount: 0,
      lastMessageTimestamp: now - 500000,
      bitrate: 96,
      userLimit: 0,
      rtcRegion: 'auto',
      videoQualityMode: 'auto',
    },
    {
      id: '!proto_stage:local.protutech',
      name: '🎙️ Studio 48kHz Stage',
      topic: 'Watch Together & Co-Browse Web Search Stage',
      isDirect: false,
      isGroupChat: false,
      isVoice: true,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [...members],
      unreadCount: 0,
      lastMessageTimestamp: now - 550000,
      bitrate: 128,
      userLimit: 25,
      rtcRegion: 'auto',
      videoQualityMode: '720p',
    },
    {
      id: '!hq_afk:local.protutech',
      name: '💤 AFK / Sleep',
      topic: 'Idle users are moved here automatically and muted',
      isDirect: false,
      isGroupChat: false,
      isVoice: true,
      guildId: 'guild_protutech_hub',
      guildName: 'Protutech',
      isSynced: false,
      syncSource: 'matrix',
      serverKind: 'proprietary',
      members: [],
      unreadCount: 0,
      lastMessageTimestamp: now - 600000,
      bitrate: 8,
      userLimit: 0,
      isAfkChannel: true,
      rtcRegion: 'auto',
    },
  ];

  const guilds = [
    {
      id: 'guild_protutech_hub',
      name: 'Protutech',
      shortName: 'PT',
      isMainHub: true,
      hasVoice: true,
      isAlwaysSynced: false,
      isProprietary: true,
      serverKind: 'proprietary',
      bridgedChannelCount: 0,
      afkChannelId: '!hq_afk:local.protutech',
      afkTimeoutSeconds: 300,
      verificationLevel: 'low',
      defaultNotifications: 'mentions',
    },
  ];

  const messages = {
    '!proto_general:local.protutech': [
      {
        id: 'msg_seed_1',
        roomId: '!proto_general:local.protutech',
        sender: '@protutech_bot:local.protutech',
        senderName: 'Protutech Core',
        body: '🚀 **Self-Hosted + Hybrid Engine Online!** Running locally with zero external dependencies, instant SSE live updates, large chunked file transfers, Co-Browse search, and bidirectional bridge sync.',
        timestamp: now - 120000,
        source: 'app',
      },
      {
        id: 'msg_seed_2',
        roomId: '!proto_general:local.protutech',
        sender: '@andrex:local.protutech',
        senderName: 'andrex',
        body: 'Try `/ping`, `/roll 20`, `/mc list`, `/poll Game Night? | Minecraft | Valorant`, or open **Scripts & Bots** & **Large Files** in Tools!',
        timestamp: now - 60000,
        source: 'app',
      },
    ],
    '!proto_minecraft:local.protutech': [
      {
        id: 'msg_mc_seed_1',
        roomId: '!proto_minecraft:local.protutech',
        sender: '@mc_bridge:local.protutech',
        senderName: '⛏️ Minecraft SMP Bridge',
        body: '⛏️ **[MC • Survival SMP (1.21)]** Bridge connected and listening on `/api/scripts/ingest` and `/api/webhooks/wh_minecraft_bridge/pt_mc_bridge_v1`.',
        timestamp: now - 180000,
        source: 'app',
        webhookMeta: {
          username: 'Survival SMP',
          bridge: 'minecraft',
          serverName: 'Survival SMP (1.21)',
        },
      },
    ],
    '!proto_scripts:local.protutech': [
      {
        id: 'msg_scr_seed_1',
        roomId: '!proto_scripts:local.protutech',
        sender: '@protutech_bot:local.protutech',
        senderName: 'Protutech Core',
        body: '⚙️ Send webhook `{ content, username, embeds }` or Minecraft `{ server, player, message, eventType }` payloads to `/api/scripts/ingest` to inject real-time messages here.',
        timestamp: now - 240000,
        source: 'app',
      },
    ],
    '!disc_general:local.protutech': [
      {
        id: 'msg_disc_seed_1',
        roomId: '!disc_general:local.protutech',
        sender: '@_discord_1001:local.protutech',
        senderName: 'Alex (Bridge)',
        body: 'Hey! Bridged from Bridged Lounge — messages, edits, reactions, and settings sync both ways seamlessly.',
        timestamp: now - 90000,
        source: 'discord',
        reactions: { '⚡': ['@andrex:local.protutech'] },
      },
    ],
    '!disc_quests:local.protutech': [
      {
        id: 'msg_quest_seed_1',
        roomId: '!disc_quests:local.protutech',
        sender: '@_discord_1002:local.protutech',
        senderName: 'Nova (Bridge)',
        body: '🏆 Open **Hub & Quests** in the top bar to progress or auto-complete active quests and claim avatar decorations!',
        timestamp: now - 200000,
        source: 'discord',
      },
    ],
    '!dm_protutech_bot:local.protutech': [
      {
        id: 'msg_dm_seed_1',
        roomId: '!dm_protutech_bot:local.protutech',
        sender: '@protutech_bot:local.protutech',
        senderName: 'Protutech Core',
        body: 'Welcome `andrex`! Your self-hosted database is persisted in `server-data/db.json`.',
        timestamp: now - 60000,
        source: 'app',
      },
    ],
    '!dm_alex_discord:local.protutech': [
      {
        id: 'msg_dm_alex_1',
        roomId: '!dm_alex_discord:local.protutech',
        sender: '@_discord_1001:local.protutech',
        senderName: 'Alex (Bridge)',
        body: 'Want to co-browse or hop into Voice Lounge? Camera and 1080p60 screen share work instantly.',
        timestamp: now - 150000,
        source: 'discord',
      },
    ],
    '!grp_squad_ops:local.protutech': [
      {
        id: 'msg_grp_1',
        roomId: '!grp_squad_ops:local.protutech',
        sender: '@_discord_1002:local.protutech',
        senderName: 'Nova (Bridge)',
        body: 'Squad Ops ready — drop large files or launch Co-Browse Search anytime.',
        timestamp: now - 170000,
        source: 'discord',
      },
    ],
  };

  const quests = [
    {
      id: 'quest_stream_squad_15',
      title: 'Stream 15 Minutes to Friends',
      gameName: 'Protutech Live Screen Share',
      description: 'Go live at 1080p60 in any Voice Lounge or Bridged VC for 15 minutes.',
      category: 'stream',
      progress: 40,
      target: 100,
      accepted: true,
      completed: false,
      claimed: false,
      rewardName: 'Cyber Ring Avatar Decoration',
      rewardDecoration: 'cyber_ring',
      rewardBadge: 'Quest Streamer',
      expiresAt: '2026-12-31',
    },
    {
      id: 'quest_minecraft_smp',
      title: 'Minecraft SMP Survival Session',
      gameName: 'Minecraft (1.21)',
      description: 'Connect your Minecraft SMP bridge or run a /mc command in chat.',
      category: 'play',
      progress: 50,
      target: 100,
      accepted: true,
      completed: false,
      claimed: false,
      rewardName: 'Neon Pulse Aura',
      rewardDecoration: 'neon_pulse',
      rewardBadge: 'Block Architect',
      expiresAt: '2026-12-31',
    },
    {
      id: 'quest_cobrowse_orbs',
      title: 'Co-Browse & Watch Together',
      gameName: 'Protutech Co-Browser',
      description: 'Search and launch a synchronized web page or video in Co-Browse.',
      category: 'orbs',
      progress: 0,
      target: 100,
      accepted: false,
      completed: false,
      claimed: false,
      rewardName: '500 Protutech Orbs + Plasma Aura',
      rewardDecoration: 'plasma_aura',
      rewardBadge: 'Co-Browse Explorer',
      expiresAt: '2026-12-31',
    },
    {
      id: 'quest_discord_crown',
      title: 'Hybrid Bridge Master',
      gameName: 'Bridged Lounge',
      description: 'Sync bidirectional settings between App and External Bridge.',
      category: 'decoration',
      progress: 75,
      target: 100,
      accepted: true,
      completed: false,
      claimed: false,
      rewardName: 'Bridge Crown Decoration',
      rewardDecoration: 'discord_crown',
      rewardBadge: 'Hybrid Pioneer',
      expiresAt: '2026-12-31',
    },
  ];

  const settings = {
    syncEnabled: true,
    discordTokenConnected: false,
    status: 'online',
    customStatusText: '',
    customStatusEmoji: '',
    displayName: 'andrex',
    pronouns: '',
    bio: 'Self-hosted + Hybrid Protutech user',
    accentColor: '#00f2fe',
    bannerColor: '#0e7490',
    theme: 'dark',
    messageDisplayCompact: false,
    developerMode: true,
    animateEmoji: true,
    gifAutoPlay: true,
    noiseSuppression: 'krisp',
    echoCancellation: true,
    automaticGainControl: true,
    inputVolume: 100,
    outputVolume: 100,
    dmSpamFilter: true,
    allowDmsFromServerMembers: true,
    syncedAt: now,
    discordForwarded: false,
  };

  const webhooks = [
    {
      id: 'wh_minecraft_bridge',
      name: 'Minecraft Survival SMP Bridge',
      channelId: '!proto_minecraft:local.protutech',
      channelName: 'minecraft-chat',
      token: 'pt_mc_bridge_v1',
      url: '/api/webhooks/wh_minecraft_bridge/pt_mc_bridge_v1',
      bridgeType: 'minecraft',
      enabled: true,
      createdAt: now - 86400000,
    },
    {
      id: 'wh_discord_relay',
      name: 'Bridge Webhook Endpoint',
      channelId: '!disc_general:local.protutech',
      channelName: 'bridge-general',
      token: 'pt_discord_compat_v1',
      url: '/api/webhooks/wh_discord_relay/pt_discord_compat_v1',
      bridgeType: 'discord',
      enabled: true,
      createdAt: now - 43200000,
    },
  ];

  const discordCatalog = {
    guilds: [
      {
        id: '987654321098765432',
        name: 'Bridged Lounge',
        avatar: null,
        avatar_url: null,
        bridged: true,
      },
      {
        id: '987654321098765433',
        name: 'Equicord & Vencord Lab',
        avatar: null,
        avatar_url: null,
        bridged: false,
      },
      {
        id: '987654321098765434',
        name: 'Minecraft SMP Community',
        avatar: null,
        avatar_url: null,
        bridged: false,
      },
    ],
    channelsByGuild: {
      '987654321098765432': [
        { id: 'cat_text', name: 'Text Channels', type: 'category', type_id: 4, is_bridged: true },
        {
          id: '111000111000111001',
          name: 'bridge-general',
          type: 'text',
          type_id: 0,
          category_id: 'cat_text',
          category_name: 'Text Channels',
          is_bridged: true,
          mxid: '!disc_general:local.protutech',
        },
        {
          id: '111000111000111002',
          name: 'quests-and-drops',
          type: 'text',
          type_id: 0,
          category_id: 'cat_text',
          category_name: 'Text Channels',
          is_bridged: true,
          mxid: '!disc_quests:local.protutech',
        },
        {
          id: '111000111000111004',
          name: 'Bridged VC',
          type: 'voice',
          type_id: 2,
          is_bridged: true,
          mxid: '!disc_voice:local.protutech',
        },
      ],
      '987654321098765433': [
        { id: '2220001', name: 'plugins-chat', type: 'text', type_id: 0, is_bridged: false },
        { id: '2220002', name: 'custom-css', type: 'text', type_id: 0, is_bridged: false },
        { id: '2220003', name: 'Dev Stage', type: 'voice', type_id: 2, is_bridged: false },
      ],
      '987654321098765434': [
        { id: '3330001', name: 'smp-chat', type: 'text', type_id: 0, is_bridged: false },
        { id: '3330002', name: 'trading-post', type: 'text', type_id: 0, is_bridged: false },
        { id: '3330003', name: 'SMP Voice', type: 'voice', type_id: 2, is_bridged: false },
      ],
    },
    dms: [
      {
        id: 'dm_dc_101',
        name: 'Alex (Bridge)',
        type: 'dm',
        type_id: 1,
        other_user_id: '1001',
        is_bridged: true,
        mxid: '!dm_alex_discord:local.protutech',
      },
      {
        id: 'dm_dc_102',
        name: 'Nova (Bridge)',
        type: 'dm',
        type_id: 1,
        other_user_id: '1002',
        is_bridged: false,
      },
      {
        id: 'grp_dc_201',
        name: 'Late Night Co-Browse Squad',
        type: 'group',
        type_id: 3,
        is_bridged: false,
      },
    ],
  };

  return {
    mode: 'hybrid',
    users: Object.fromEntries(members.map((m) => [m.userId, m])),
    guilds,
    rooms,
    messages,
    quests,
    settings,
    webhooks,
    discordCatalog,
    files: [],
    media: {},
    soundboard: [],
    cobrowse: {
      url: '',
      videoUrl: '',
      isPlaying: false,
      currentTime: 0,
      searchQuery: '',
      updatedBy: 'andrex',
      updatedAt: now,
    },
  };
}

function hydrateGuildsWithRooms(db) {
  return (db.guilds || []).map((guild) => {
    const channels = (db.rooms || []).filter((r) => r.guildId === guild.id);
    return {
      ...guild,
      channels,
    };
  });
}

function createDatabaseStore(dataDir) {
  const resolvedDir = path.resolve(dataDir || DEFAULT_DATA_DIR);
  const uploadsDir = path.join(resolvedDir, 'uploads');
  const stagingDir = path.join(uploadsDir, '.staging');
  const soundboardDir = path.join(resolvedDir, 'soundboard');
  const dbPath = path.join(resolvedDir, 'db.json');

  fs.mkdirSync(resolvedDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });
  fs.mkdirSync(stagingDir, { recursive: true });
  fs.mkdirSync(soundboardDir, { recursive: true });

  const defaults = createSeedDatabase();
  let db = defaults;

  if (fs.existsSync(dbPath)) {
    try {
      const raw = fs.readFileSync(dbPath, 'utf8');
      const parsed = JSON.parse(raw);
      db = {
        ...defaults,
        ...parsed,
        settings: { ...defaults.settings, ...(parsed.settings || {}) },
        cobrowse: { ...defaults.cobrowse, ...(parsed.cobrowse || {}) },
        discordCatalog: {
          ...defaults.discordCatalog,
          ...(parsed.discordCatalog || {}),
        },
        messages: parsed.messages || defaults.messages,
        users: { ...defaults.users, ...(parsed.users || {}) },
      };
      if (!Array.isArray(db.guilds) || db.guilds.length === 0) db.guilds = defaults.guilds;
      if (!Array.isArray(db.rooms) || db.rooms.length === 0) db.rooms = defaults.rooms;
      if (!Array.isArray(db.quests) || db.quests.length === 0) db.quests = defaults.quests;
      if (!Array.isArray(db.webhooks) || db.webhooks.length === 0) db.webhooks = defaults.webhooks;
      if (!Array.isArray(db.files)) db.files = [];
      if (!Array.isArray(db.soundboard)) db.soundboard = [];
      if (!db.media || typeof db.media !== 'object') db.media = {};
      if (!db.guildMembers || typeof db.guildMembers !== 'object') db.guildMembers = {};

      // Migration cleanup: permanently remove legacy Bridged Lounge, Protutech HQ, and seed bots/people
      const LEGACY_USER_IDS = new Set([
        '@protutech_bot:local.protutech',
        '@_discord_1001:local.protutech',
        '@_discord_1002:local.protutech',
        '@mc_bridge:local.protutech',
      ]);
      const LEGACY_GUILD_IDS = new Set(['guild_discord_bridged', 'guild_protutech_hq']);
      const LEGACY_ROOM_IDS = new Set([
        '!disc_general:local.protutech',
        '!disc_quests:local.protutech',
        '!disc_memes:local.protutech',
        '!disc_voice:local.protutech',
        '!dm_protutech_bot:local.protutech',
        '!dm_alex_discord:local.protutech',
        '!grp_squad_ops:local.protutech',
      ]);
      for (const uid of LEGACY_USER_IDS) {
        delete db.users[uid];
      }
      db.guilds = db.guilds.filter(
        (g) =>
          !LEGACY_GUILD_IDS.has(g.id) &&
          g.name !== 'Bridged Lounge' &&
          g.name !== 'Protutech HQ' &&
          g.name !== 'Protutech Hub'
      );
      if (db.guilds.length === 0) db.guilds = defaults.guilds;
      db.rooms = db.rooms
        .filter(
          (r) =>
            !LEGACY_ROOM_IDS.has(r.id) &&
            !LEGACY_GUILD_IDS.has(r.guildId) &&
            r.guildName !== 'Bridged Lounge' &&
            r.guildName !== 'Protutech HQ' &&
            r.name !== 'Protutech Core' &&
            r.name !== 'Alex (Bridge)' &&
            r.name !== 'Nova (Bridge)' &&
            r.name !== 'Minecraft SMP Bridge'
        )
        .map((r) => {
          let members = Array.isArray(r.members)
            ? r.members.filter((m) => !LEGACY_USER_IDS.has(m.userId))
            : [];
          if (r.discordGuildId && !r.isDirect && !r.isGroupChat) {
            const gid = String(r.discordGuildId);
            if (members.length > 1 && (!Array.isArray(db.guildMembers[gid]) || db.guildMembers[gid].length === 0)) {
              db.guildMembers[gid] = members;
            }
            members = [];
          }
          return { ...r, members };
        });
      if (db.rooms.length === 0) db.rooms = defaults.rooms;
    } catch {
      db = defaults;
    }
  }
  if (!db.guildMembers || typeof db.guildMembers !== 'object') db.guildMembers = {};

  let saveTimer = null;
  let isWriting = false;
  let pendingWrite = false;

  function saveSync() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      const tmpPath = `${dbPath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(db), 'utf8');
      fs.renameSync(tmpPath, dbPath);
    } catch {
      try {
        fs.writeFileSync(dbPath, JSON.stringify(db), 'utf8');
      } catch {
        // Ignore transient write failures
      }
    }
  }

  async function flushAsync() {
    if (isWriting) {
      pendingWrite = true;
      return;
    }
    isWriting = true;
    try {
      const tmpPath = `${dbPath}.tmp`;
      await fs.promises.writeFile(tmpPath, JSON.stringify(db), 'utf8');
      await fs.promises.rename(tmpPath, dbPath);
    } catch {
      try {
        await fs.promises.writeFile(dbPath, JSON.stringify(db), 'utf8');
      } catch {
        // Ignore transient write failures
      }
    } finally {
      isWriting = false;
      if (pendingWrite) {
        pendingWrite = false;
        save();
      }
    }
  }

  function save() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flushAsync();
    }, 3000);
  }

  function compactDatabaseOnLoad() {
    let changed = false;
    if (db.messages && typeof db.messages === 'object') {
      for (const [k, arr] of Object.entries(db.messages)) {
        if (!Array.isArray(arr) || arr.length === 0) {
          delete db.messages[k];
          changed = true;
        } else if (arr.length > 40) {
          db.messages[k] = arr.slice(-40);
          changed = true;
        }
      }
    }
    if (Array.isArray(db.guilds)) {
      const beforeG = db.guilds.length;
      db.guilds = db.guilds.filter((g) => g && g.id !== 'guild_polar_ice_caps');
      if (db.guilds.length !== beforeG) changed = true;
      let ptIdx = db.guilds.findIndex(
        (g) => g.id === 'guild_protutech_hub' || String(g.name || '').toLowerCase() === 'protutech'
      );
      if (ptIdx === -1) {
        db.guilds.unshift({
          id: 'guild_protutech_hub',
          name: 'Protutech',
          shortName: 'PT',
          isMainHub: true,
          serverKind: 'proprietary',
          isProprietary: true,
          ownerId: '@andrex:local.protutech',
          channels: [],
        });
        changed = true;
      } else {
        db.guilds[ptIdx].isMainHub = true;
        db.guilds[ptIdx].shortName = db.guilds[ptIdx].shortName || 'PT';
        if (ptIdx > 0) {
          const [pt] = db.guilds.splice(ptIdx, 1);
          db.guilds.unshift(pt);
          changed = true;
        }
      }
    }
    if (Array.isArray(db.rooms)) {
      for (const r of db.rooms) {
        if (r && r.guildId === 'guild_polar_ice_caps') {
          r.guildId = 'guild_protutech_hub';
          r.guildName = 'Protutech';
          changed = true;
        }
      }
      const guildRoomCounts = new Map();
      for (const r of db.rooms) {
        if (r?.discordGuildId) {
          guildRoomCounts.set(r.discordGuildId, (guildRoomCounts.get(r.discordGuildId) || 0) + 1);
        }
      }
      const nextRooms = [];
      for (const r of db.rooms) {
        if (!r) continue;
        const isDmOrVoice = Boolean(r.isDirect || r.isGroupChat || r.isVoice || r.activeCall);
        const msgCount = Array.isArray(db.messages?.[r.id]) ? db.messages[r.id].length : 0;
        const gCount = r.discordGuildId ? guildRoomCounts.get(r.discordGuildId) || 0 : 0;
        if (!isDmOrVoice && gCount > 120 && msgCount === 0 && (r.categoryName === 'Threads' || !r.categoryId)) {
          changed = true;
          continue;
        }
        if (!r.isDirect && !r.isGroupChat && Array.isArray(r.members) && r.members.length > 0) {
          r.members = [];
          changed = true;
        }
        nextRooms.push(r);
      }
      if (nextRooms.length !== db.rooms.length) {
        db.rooms = nextRooms;
      }
    }
    if (changed) {
      save();
    }
  }

  compactDatabaseOnLoad();
  if (typeof process !== 'undefined' && process.on) {
    process.on('beforeExit', saveSync);
  }

  return {
    resolvedDir,
    uploadsDir,
    stagingDir,
    soundboardDir,
    dbPath,
    get db() {
      return db;
    },
    save,
    saveSync,
  };
}

async function fetchJsonWithTimeout(targetUrl, options = {}, timeoutMs = 3500) {
  const res = await fetch(targetUrl, {
    ...options,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

async function fetchDiscordApi(endpoint, token, options = {}) {
  const cleanTok = String(token || '').trim();
  if (!cleanTok) return { ok: false, status: 401, data: null };
  try {
    const res = await fetch(`https://discord.com/api/v10${endpoint}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: cleanTok,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

async function proxyLocalBridgeApi(reqPath, method = 'GET', bodyObj = null, extraHeaders = {}) {
  try {
    const headers = {
      'Content-Type': 'application/json',
      ...extraHeaders,
    };
    const res = await fetch(`http://127.0.0.1:8089${reqPath}`, {
      method,
      headers,
      body: bodyObj !== null && method !== 'GET' ? JSON.stringify(bodyObj) : undefined,
      signal: AbortSignal.timeout(900),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

function buildCuratedAndVideoResults(query, type) {
  const q = query.trim();
  const encoded = encodeURIComponent(q);
  const lower = q.toLowerCase();

  const videoCatalog = [
    {
      title: `Watch Together: "${q}" (Sample HD Stream — Big Buck Bunny)`,
      url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
      snippet: `Instant synchronized HTML5 HD video stream ready for Watch Together (${q}).`,
      type: 'video',
      source: 'Protutech Media',
      videoEmbedUrl:
        'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
    },
    {
      title: `YouTube Search Embed: ${q}`,
      url: `https://www.youtube.com/results?search_query=${encoded}`,
      snippet: `Browse and watch "${q}" videos inside the Co-Browser.`,
      type: 'video',
      source: 'YouTube',
      videoEmbedUrl: `https://www.youtube-nocookie.com/embed?listType=search&list=${encoded}`,
    },
  ];

  if (lower.includes('elephants') || lower.includes('blender') || lower.includes('animation')) {
    videoCatalog.unshift({
      title: 'Sintel (Open Movie 1080p Stream)',
      url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
      snippet: 'Open-source Blender Foundation short film stream for synchronized watch parties.',
      type: 'video',
      source: 'Open Media',
      videoEmbedUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
    });
  }

  const webFallback = [
    {
      title: `${q} — Wikipedia Encyclopedia`,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(q.replace(/\s+/g, '_'))}`,
      snippet: `Encyclopedia article and references for "${q}". Opens cleanly in Co-Browser.`,
      type: 'wiki',
      source: 'Wikipedia',
      videoEmbedUrl: null,
    },
    {
      title: `${q} — DuckDuckGo Web Search`,
      url: `https://html.duckduckgo.com/html/?q=${encoded}`,
      snippet: `Explore web pages, documentation, and discussions matching "${q}".`,
      type: 'web',
      source: 'DuckDuckGo',
      videoEmbedUrl: null,
    },
    {
      title: `${q} — MDN & Developer Reference`,
      url: `https://developer.mozilla.org/en-US/search?q=${encoded}`,
      snippet: `Technical documentation, guides, and API specifications related to "${q}".`,
      type: 'web',
      source: 'Web Reference',
      videoEmbedUrl: null,
    },
  ];

  if (type === 'video') return videoCatalog;
  if (type === 'wiki') return [webFallback[0]];
  return [...videoCatalog.slice(0, 1), ...webFallback];
}

async function performBuiltInSearch(query, type = 'all') {
  const cleanQuery = String(query || '').trim() || 'Protutech';
  const normalizedType = ['all', 'video', 'wiki'].includes(type) ? type : 'all';

  const wikiPromise = fetchJsonWithTimeout(
    `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(
      cleanQuery
    )}&limit=6&format=json`,
    {
      headers: {
        'User-Agent': 'ProtutechChat/1.0 (https://chat.protutech.vip)',
        Accept: 'application/json',
      },
    },
    3200
  );

  const ddgPromise =
    normalizedType === 'wiki'
      ? Promise.resolve(null)
      : fetchJsonWithTimeout(
          `https://api.duckduckgo.com/?q=${encodeURIComponent(
            cleanQuery
          )}&format=json&no_html=1&skip_disambig=1`,
          {
            headers: {
              'User-Agent': 'ProtutechChat/1.0',
              Accept: 'application/json',
            },
          },
          3200
        );

  const [wikiRes, ddgRes] = await Promise.allSettled([wikiPromise, ddgPromise]);
  const results = [];
  const seenUrls = new Set();

  const pushResult = (item) => {
    if (!item || !item.url || seenUrls.has(item.url)) return;
    seenUrls.add(item.url);
    results.push({
      title: item.title || item.url,
      url: item.url,
      snippet: item.snippet || '',
      type: item.type || 'web',
      source: item.source || 'Web',
      videoEmbedUrl: item.videoEmbedUrl || undefined,
    });
  };

  // 1. Parse Wikipedia OpenSearch [query, titles[], descriptions[], urls[]]
  if (wikiRes.status === 'fulfilled' && Array.isArray(wikiRes.value)) {
    const titles = Array.isArray(wikiRes.value[1]) ? wikiRes.value[1] : [];
    const snippets = Array.isArray(wikiRes.value[2]) ? wikiRes.value[2] : [];
    const urls = Array.isArray(wikiRes.value[3]) ? wikiRes.value[3] : [];
    for (let i = 0; i < titles.length; i += 1) {
      if (urls[i]) {
        pushResult({
          title: titles[i],
          url: urls[i],
          snippet: snippets[i] || `Wikipedia entry for ${titles[i]}`,
          type: 'wiki',
          source: 'Wikipedia',
        });
      }
    }
  }

  // 2. Parse DuckDuckGo Instant Answer
  if (
    normalizedType !== 'wiki' &&
    ddgRes.status === 'fulfilled' &&
    ddgRes.value &&
    typeof ddgRes.value === 'object'
  ) {
    const ddg = ddgRes.value;
    if (ddg.AbstractURL && ddg.Heading) {
      pushResult({
        title: ddg.Heading,
        url: ddg.AbstractURL,
        snippet: ddg.AbstractText || ddg.Abstract || `DuckDuckGo summary for ${ddg.Heading}`,
        type: 'web',
        source: ddg.AbstractSource || 'DuckDuckGo',
      });
    }
    if (Array.isArray(ddg.Results)) {
      for (const item of ddg.Results.slice(0, 4)) {
        if (item.FirstURL && item.Text) {
          pushResult({
            title: item.Text,
            url: item.FirstURL,
            snippet: item.Text,
            type: 'web',
            source: 'DuckDuckGo',
          });
        }
      }
    }
    if (Array.isArray(ddg.RelatedTopics)) {
      for (const topic of ddg.RelatedTopics.slice(0, 5)) {
        if (topic && topic.FirstURL && topic.Text) {
          pushResult({
            title: topic.Text.split(' - ')[0] || topic.Text.slice(0, 64),
            url: topic.FirstURL,
            snippet: topic.Text,
            type: 'web',
            source: 'DuckDuckGo',
          });
        }
      }
    }
  }

  // 3. Video / curated fallback results
  const curated = buildCuratedAndVideoResults(cleanQuery, normalizedType);
  for (const c of curated) {
    if (normalizedType === 'video') {
      pushResult(c);
    } else if (results.length < 6 || c.type === 'video') {
      pushResult(c);
    }
  }

  const filtered =
    normalizedType === 'wiki'
      ? results.filter((r) => r.type === 'wiki')
      : normalizedType === 'video'
      ? results.filter((r) => r.type === 'video')
      : results;

  return {
    query: cleanQuery,
    type: normalizedType,
    results: filtered.length > 0 ? filtered : curated,
  };
}

function isDisallowedProxyHost(hostname) {
  const host = (hostname || '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
    return true;
  }
  if (host === '169.254.169.254') return true;
  return false;
}

function rewriteHtmlForCoBrowse(html, finalUrl) {
  let out = String(html || '');
  // Strip restrictive frame / CSP meta tags
  out = out.replace(
    /<meta[^>]+http-equiv\s*=\s*["']?\s*(Content-Security-Policy|X-Frame-Options)\s*["']?[^>]*>/gi,
    ''
  );

  const safeHref = finalUrl.replace(/"/g, '&quot;');
  const baseTag = `<base href="${safeHref}" target="_self">`;

  if (/<head[^>]*>/i.test(out)) {
    out = out.replace(/<head[^>]*>/i, (match) => `${match}\n${baseTag}`);
  } else if (/<html[^>]*>/i.test(out)) {
    out = out.replace(/<html[^>]*>/i, (match) => `${match}\n<head>${baseTag}</head>`);
  } else {
    out = `<head>${baseTag}</head>\n${out}`;
  }

  return out;
}

function simulateMinecraftRcon(command) {
  const cmd = String(command || '').trim().replace(/^\//, '');
  const lower = cmd.toLowerCase();
  if (lower === 'list') {
    return 'There are 6 of a max of 20 players online: andrex, notch, alex, steve, gamer99, creeper_hunter';
  }
  if (lower.startsWith('say ')) {
    return `[Server] ${cmd.slice(4)}`;
  }
  if (lower === 'tps') {
    return 'TPS from last 1m, 5m, 15m: 20.0, 20.0, 19.99';
  }
  if (lower === 'help') {
    return 'Commands: list, tps, say <msg>, time set <day|night>, weather <clear|rain>, op <user>, kick <user>';
  }
  return `Command "/${cmd}" executed on self-hosted Minecraft RCON bridge.`;
}

function createRequestHandler(dataDir) {
  const store = createDatabaseStore(dataDir);
  const accounts = createAccountService(store);
  const sseClients = new Set();
  const activeUploads = new Map();
  let syncBatchCounter = 1;
  const syncWaiters = new Set();
  let discordBridge = null;

  function ensureWatchNotificationState(db) {
    if (!db.watchNotificationRules || typeof db.watchNotificationRules !== 'object') {
      db.watchNotificationRules = {
        enabled: true,
        mode: 'custom',
        allowDirectMessages: true,
        allowGroupChats: true,
        mentionsAlwaysNotify: true,
        ignoreSelf: true,
        vibrate: true,
        quietHoursEnabled: false,
        quietStartHour: 23,
        quietEndHour: 7,
        allowedUserIds: [],
        mutedUserIds: [],
        allowedGuildIds: [],
        allowedRoomIds: [],
        pairedDeviceName: 'Samsung Galaxy Watch',
        updatedAt: Date.now(),
      };
    }
    if (!Array.isArray(db.watchNotificationQueue)) {
      db.watchNotificationQueue = [];
    }
    return {
      rules: db.watchNotificationRules,
      queue: db.watchNotificationQueue,
    };
  }

  function evaluateWatchNotification(roomId, message) {
    try {
      const db = store.db;
      const { rules, queue } = ensureWatchNotificationState(db);
      if (!rules.enabled || !message) return;

      const senderId = String(message.sender || '');
      const senderName = String(message.senderName || senderId || 'Someone');
      const body = String(message.body || '');
      const selfDcId = discordBridge?.getStatus?.()?.user?.id;

      if (rules.ignoreSelf) {
        if (
          senderId === '@andrex:local.protutech' ||
          (selfDcId && senderId.includes(String(selfDcId)))
        ) {
          return;
        }
      }

      const muted = Array.isArray(rules.mutedUserIds) ? rules.mutedUserIds : [];
      const senderLower = senderName.toLowerCase();
      if (
        muted.some(
          (m) =>
            m === senderId ||
            (selfDcId && m === senderId.replace(/^@(?:_discord_|dc_)(\d+):.*$/, '$1')) ||
            String(m).toLowerCase() === senderLower
        )
      ) {
        return;
      }

      if (rules.quietHoursEnabled) {
        const hour = new Date().getHours();
        const start = Number(rules.quietStartHour ?? 23);
        const end = Number(rules.quietEndHour ?? 7);
        const inQuiet = start > end ? hour >= start || hour < end : hour >= start && hour < end;
        if (inQuiet) return;
      }

      const room = db.rooms.find((r) => r.id === roomId) || null;
      const guild = room?.guildId ? db.guilds.find((g) => g.id === room.guildId) : null;
      const isDirect = Boolean(room?.isDirect && !room?.isGroupChat);
      const isGroupChat = Boolean(room?.isGroupChat);

      const lowerBody = body.toLowerCase();
      const isMention =
        lowerBody.includes('@andrex') ||
        lowerBody.includes('@everyone') ||
        lowerBody.includes('@here') ||
        (selfDcId ? body.includes(`<@${selfDcId}>`) : false) ||
        lowerBody.includes('𝔞𝔫𝔡𝔯𝔢𝔵');

      const allowedUsers = Array.isArray(rules.allowedUserIds) ? rules.allowedUserIds : [];
      const allowedGuilds = Array.isArray(rules.allowedGuildIds) ? rules.allowedGuildIds : [];
      const allowedRooms = Array.isArray(rules.allowedRoomIds) ? rules.allowedRoomIds : [];

      const userMatched = allowedUsers.some((u) => {
        const su = String(u);
        return (
          su === senderId ||
          senderId.includes(su) ||
          su.toLowerCase() === senderLower
        );
      });

      let matchedReason = null;
      if (rules.mode === 'all') {
        matchedReason = 'all';
      } else if (rules.mode === 'mentions_only') {
        if (isMention) matchedReason = 'mention';
        else if (userMatched) matchedReason = 'person';
      } else {
        if (userMatched) matchedReason = 'person';
        else if (allowedRooms.includes(roomId)) matchedReason = 'room';
        else if (
          room &&
          (allowedGuilds.includes(room.guildId) ||
            (room.discordGuildId && allowedGuilds.includes(room.discordGuildId)))
        ) {
          matchedReason = 'server';
        } else if (rules.allowDirectMessages && isDirect) {
          matchedReason = 'dm';
        } else if (rules.allowGroupChats && isGroupChat && allowedRooms.length === 0) {
          matchedReason = 'group';
        } else if (rules.mentionsAlwaysNotify && isMention) {
          matchedReason = 'mention';
        }
      }

      if (!matchedReason) return;
      const msgId = String(message.id || `w_${Date.now()}`);
      if (queue.some((q) => q.id === msgId)) return;

      const alertItem = {
        id: msgId,
        roomId: String(roomId || ''),
        roomName: String(room?.name || 'Chat'),
        guildId: room?.guildId || null,
        guildName: guild?.name || room?.guildName || null,
        isDirect,
        isGroupChat,
        senderId,
        senderName,
        body: body.slice(0, 320),
        timestamp: Number(message.timestamp || Date.now()),
        matchedReason,
      };
      queue.push(alertItem);
      if (queue.length > 100) {
        db.watchNotificationQueue = queue.slice(-100);
      }
      store.save();

      const watchPayload = `event: watch_notification\ndata: ${JSON.stringify(alertItem)}\n\n`;
      for (const client of sseClients) {
        try {
          if (!client.res.writableEnded) {
            client.res.write(watchPayload);
          }
        } catch {
          sseClients.delete(client);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  function broadcastEvent(eventName, data) {
    if (eventName === 'message' && data?.message) {
      evaluateWatchNotification(data.roomId || data.message.roomId, data.message);
    }
    syncBatchCounter += 1;
    for (const waiter of syncWaiters) {
      waiter(eventName, data);
    }

    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        if (!client.res.writableEnded) {
          client.res.write(payload);
        }
      } catch {
        sseClients.delete(client);
      }
    }
  }

  discordBridge = createDiscordClientBridge({ store, broadcastEvent });

  // Clear stale cached Discord presences & active calls on startup when bridge is disconnected
  if (!discordBridge.getStatus?.()?.connected) {
    let clearedStale = false;
    for (const rm of store.db.rooms || []) {
      if (!rm) continue;
      if (rm.syncSource === 'discord' || rm.serverKind === 'discord' || rm.discordChannelId) {
        if (rm.activeCall) {
          delete rm.activeCall;
          clearedStale = true;
        }
        for (const m of rm.members || []) {
          if (m && m.userId !== '@andrex:local.protutech' && (m.isDiscordBridged || String(m.userId || '').startsWith('@dc_'))) {
            if (m.presence && m.presence !== 'offline') {
              m.presence = 'offline';
              clearedStale = true;
            }
            m.platform = undefined;
            m.platforms = [];
            m.activityName = '';
            m.activityDetails = '';
            m.statusMsg = '';
          }
        }
      }
    }
    if (store.db.guildMembers && typeof store.db.guildMembers === 'object') {
      for (const arr of Object.values(store.db.guildMembers)) {
        if (!Array.isArray(arr)) continue;
        for (const m of arr) {
          if (m && m.userId !== '@andrex:local.protutech' && (m.isDiscordBridged || String(m.userId || '').startsWith('@dc_'))) {
            if (m.presence && m.presence !== 'offline') {
              m.presence = 'offline';
              clearedStale = true;
            }
            m.platform = undefined;
            m.platforms = [];
            m.activityName = '';
            m.activityDetails = '';
            m.statusMsg = '';
          }
        }
      }
    }
    if (clearedStale) {
      store.save();
    }
  }

  function resolveRoomByIdOrName(roomIdOrName) {
    const db = store.db;
    if (!roomIdOrName) return db.rooms[0] || null;
    const direct = db.rooms.find((r) => r.id === roomIdOrName);
    if (direct) return direct;
    const clean = String(roomIdOrName).replace(/^#/, '').toLowerCase();
    const byName = db.rooms.find((r) => r.name.toLowerCase() === clean);
    return byName || db.rooms[0] || null;
  }

  function appendMessageToRoom(roomId, msgObj) {
    const db = store.db;
    const resolvedRoom = resolveRoomByIdOrName(roomId);
    const targetRoomId = resolvedRoom ? resolvedRoom.id : roomId || '!proto_general:local.protutech';

    if (!Array.isArray(db.messages[targetRoomId])) {
      db.messages[targetRoomId] = [];
    }

    const senderUser = db.users[msgObj.sender || '@andrex:local.protutech'];
    const message = {
      id: msgObj.id || `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      roomId: targetRoomId,
      sender: msgObj.sender || '@andrex:local.protutech',
      senderName: msgObj.senderName || senderUser?.displayName || 'andrex',
      avatarUrl: msgObj.avatarUrl || senderUser?.avatarUrl,
      senderGuildTag: msgObj.senderGuildTag || senderUser?.guildTag,
      body: msgObj.body || '',
      formattedBody: msgObj.formattedBody,
      timestamp: msgObj.timestamp || Date.now(),
      mediaUrl: msgObj.mediaUrl,
      mediaType: msgObj.mediaType,
      replyTo: msgObj.replyTo,
      reactions: msgObj.reactions,
      source: msgObj.source || 'app',
      largeFile: msgObj.largeFile,
      webhookMeta: msgObj.webhookMeta,
      isEdited: false,
      isDeleted: false,
    };

    const existingIdx = db.messages[targetRoomId].findIndex((m) => m.id === message.id);
    if (existingIdx >= 0) {
      db.messages[targetRoomId][existingIdx] = message;
    } else {
      db.messages[targetRoomId].push(message);
    }

    if (db.messages[targetRoomId].length > 500) {
      db.messages[targetRoomId] = db.messages[targetRoomId].slice(-500);
    }

    if (resolvedRoom) {
      resolvedRoom.lastMessageTimestamp = message.timestamp;
    }

    store.save();
    broadcastEvent('message', { roomId: targetRoomId, message });
    return message;
  }

  function formatIngestBody(body) {
    if (body.player || body.server || body.eventType) {
      const server = String(body.server || 'Survival SMP (1.21)');
      const player = String(body.player || 'Steve');
      const eventType = String(body.eventType || 'chat');
      const rawMsg = String(body.message || body.content || 'connected to the server');
      if (body.content && String(body.content).includes('**[MC')) {
        return String(body.content);
      }
      const prefix =
        eventType === 'join'
          ? '🟢'
          : eventType === 'leave'
          ? '🔴'
          : eventType === 'advancement'
          ? '🏆'
          : '⛏️';
      return eventType === 'chat'
        ? `${prefix} **[MC • ${server}] <${player}>** ${rawMsg}`
        : `${prefix} **[MC • ${server}]** **${player}** ${rawMsg}`;
    }

    const parts = [];
    if (body.content) parts.push(String(body.content));
    if (Array.isArray(body.embeds) && body.embeds.length > 0) {
      for (const emb of body.embeds) {
        if (!emb || typeof emb !== 'object') continue;
        const lines = [];
        if (emb.title) lines.push(`**${emb.title}**`);
        if (emb.description) lines.push(String(emb.description));
        if (lines.length > 0) parts.push(lines.join('\n'));
      }
    }
    return parts.join('\n') || 'Webhook event received';
  }

  function toMatrixEvent(msg) {
    const content = {
      msgtype:
        msg.mediaType === 'image'
          ? 'm.image'
          : msg.mediaType === 'video'
          ? 'm.video'
          : msg.mediaType === 'audio'
          ? 'm.audio'
          : msg.mediaType === 'file'
          ? 'm.file'
          : 'm.text',
      body: msg.body,
    };
    if (msg.formattedBody) {
      content.format = 'org.matrix.custom.html';
      content.formatted_body = msg.formattedBody;
    }
    if (msg.mediaUrl) {
      content.url = msg.mediaUrl;
    }
    if (msg.replyTo?.id) {
      content['m.relates_to'] = {
        'm.in_reply_to': { event_id: msg.replyTo.id },
      };
    }
    return {
      type: 'm.room.message',
      event_id: msg.id,
      room_id: msg.roomId,
      sender: msg.sender,
      origin_server_ts: msg.timestamp,
      content,
    };
  }

  return async function requestHandler(req, res) {
    setCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const rawUrl = req.originalUrl || req.url || '/';
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { error: 'Invalid request URL' });
      return;
    }

    const pathname = parsedUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const discordToken = String(req.headers['x-discord-token'] || '').trim();
    if (
      discordToken &&
      typeof discordBridge.getStatus === 'function' &&
      discordBridge.getStatus().gatewayStatus === 'disconnected' &&
      !discordBridge.getStatus().lastError &&
      Date.now() - (global.__ptLastDcAutoConnect || 0) > 60000
    ) {
      global.__ptLastDcAutoConnect = Date.now();
      void discordBridge.connect(discordToken);
    }
    const db = store.db;

    // ---------------------------------------------------------
    // 1. Health & Voice Token / Minecraft RCON Compatibility
    // ---------------------------------------------------------
    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        engine: 'protutech-self-hosted-node24',
        mode: db.mode,
        roomsCount: db.rooms.length,
        guildsCount: db.guilds.length,
        timestamp: Date.now(),
      });
      return;
    }

    if (pathname === '/api/voice/token') {
      const body = method === 'POST' ? await readJsonBody(req) : null;
      const bridgeRes = await proxyLocalBridgeApi(
        rawUrl.startsWith('/api/') ? rawUrl : '/api/voice/token',
        method,
        body
      );
      if (bridgeRes.ok && bridgeRes.data && bridgeRes.data.token) {
        sendJson(res, 200, {
          ok: true,
          selfHosted: true,
          ...bridgeRes.data,
          url: bridgeRes.data.url || 'wss://chat.protutech.vip/rtc',
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        selfHosted: true,
        mode: 'local_webrtc',
        fallback: true,
      });
      return;
    }

    if (pathname === '/api/minecraft/rcon' && method === 'POST') {
      const body = await readJsonBody(req);
      const bridgeRes = await proxyLocalBridgeApi('/api/minecraft/rcon', 'POST', body);
      if (bridgeRes.ok && bridgeRes.data && bridgeRes.data.status === 'success') {
        sendJson(res, 200, bridgeRes.data);
        return;
      }
      const response = simulateMinecraftRcon(body.command);
      sendJson(res, 200, { ok: true, server_id: body.server_id, response });
      return;
    }

    if (pathname === '/api/auto-setup' || pathname.startsWith('/api/qr/')) {
      const body = method === 'POST' ? await readJsonBody(req) : null;
      const bridgeRes = await proxyLocalBridgeApi(rawUrl, method, body);
      if (bridgeRes.ok && bridgeRes.data) {
        sendJson(res, bridgeRes.status || 200, bridgeRes.data);
        return;
      }
      sendJson(res, 200, {
        status: 'success',
        selfHosted: true,
        mode: db.mode,
        message: 'Self-hosted engine active without requiring remote Matrix setup.',
      });
      return;
    }

    // ---------------------------------------------------------
    // 2. Auth & Bootstrap
    // ---------------------------------------------------------
    if (
      (pathname === '/api/auth/login' || pathname === '/_matrix/client/v3/login') &&
      method === 'POST'
    ) {
      const body = await readJsonBody(req);
      const rawIdentifier = String(
        body.email ||
          body.identifier?.address ||
          body.username ||
          body.user ||
          body.identifier?.user ||
          ''
      ).trim();

      let username;
      if (rawIdentifier.includes('@') && isValidEmail(rawIdentifier.replace(/^@/, ''))) {
        const emailUserId = accounts.findUserIdByEmail(rawIdentifier);
        if (!emailUserId) {
          sendJson(res, 401, {
            errcode: 'M_FORBIDDEN',
            error: 'No account is linked to that email.',
          });
          return;
        }
        username = emailUserId.replace(/^@/, '').split(':')[0];
      } else {
        username = sanitizeUsername(rawIdentifier || 'andrex');
      }

      const existingAccount = (db.accounts || {})[`@${username}:local.protutech`];
      if (existingAccount && existingAccount.passwordHash) {
        if (!verifyPassword(body.password, existingAccount.passwordHash)) {
          await new Promise((r) => setTimeout(r, 400));
          sendJson(res, 401, {
            errcode: 'M_FORBIDDEN',
            error: 'Incorrect password. Use "Forgot password?" to reset it by email.',
          });
          return;
        }
      }

      const requestedMode = body.mode;
      if (
        requestedMode &&
        ['hybrid', 'proprietary', 'discord_proxy'].includes(String(requestedMode))
      ) {
        db.mode = String(requestedMode);
      }

      const userId = `@${username}:local.protutech`;
      if (!db.users[userId]) {
        db.users[userId] = {
          userId,
          username,
          displayName: username,
          presence: 'online',
          statusMsg: 'Connected to Self-Hosted Protutech',
          isDiscordBridged: false,
        };
      } else {
        db.users[userId].presence = 'online';
      }
      const accessToken = accounts.createSession(userId);
      store.save();

      sendJson(res, 200, {
        user_id: userId,
        access_token: accessToken,
        home_server: 'local.protutech',
        device_id: 'PROTUTECH_SELFHOSTED',
        username,
        mode: db.mode,
        account: accounts.publicAccount(userId),
      });
      return;
    }

    // Email-linked accounts & password management
    if (pathname.startsWith('/api/account') || pathname.startsWith('/api/auth/password/')) {
      const handled = await handleAccountRoutes({
        pathname,
        method,
        req,
        res,
        accounts,
        readJsonBody,
        sendJson,
        store,
        sanitizeUsername,
      });
      if (handled) return;
    }

    if (pathname === '/api/bootstrap' && method === 'GET') {
      const modeParam = parsedUrl.searchParams.get('mode');
      const activeMode =
        modeParam && ['hybrid', 'proprietary', 'discord_proxy'].includes(modeParam)
          ? modeParam
          : db.mode || 'hybrid';

      const allGuilds = (db.guilds || []).map((g) => ({ ...g, channels: [] }));
      const filteredGuilds =
        activeMode === 'proprietary'
          ? allGuilds.filter((g) => g.serverKind !== 'discord' && !g.isAlwaysSynced)
          : allGuilds;
      const dcConnected =
        typeof discordBridge.getStatus === 'function' &&
        discordBridge.getStatus().gatewayStatus === 'connected';
      const filteredRooms = (
        activeMode === 'proprietary'
          ? db.rooms.filter((r) => r.syncSource !== 'discord' || r.isDirect || r.isGroupChat)
          : db.rooms
      ).map((r) => {
        if (!r.isDirect && !r.isGroupChat) {
          return Array.isArray(r.members) && r.members.length > 0 ? { ...r, members: [] } : r;
        }
        if (!Array.isArray(r.members) || r.members.length === 0) return r;
        const callIds = new Set(
          (r.activeCall?.participants || []).map((p) => String(p.userId))
        );
        return {
          ...r,
          members: r.members.map((m) => {
            if (!m?.discordId || typeof discordBridge.getFriendPresence !== 'function') return m;
            const fp = discordBridge.getFriendPresence(String(m.discordId));
            if (fp) {
              return {
                ...m,
                presence: fp.presence || m.presence,
                platform: fp.platform || m.platform,
                platforms: Array.isArray(fp.platforms) ? fp.platforms : m.platforms || [],
                statusMsg: fp.statusMsg !== undefined ? fp.statusMsg : m.statusMsg,
                activityName: fp.activity?.name || '',
                activityType: fp.activity?.type ?? 0,
                activityDetails: fp.activity
                  ? [fp.activity.details, fp.activity.state].filter(Boolean).join(' — ')
                  : '',
              };
            }
            if (dcConnected && !callIds.has(String(m.discordId)) && m.userId !== '@andrex:local.protutech') {
              return { ...m, presence: 'offline', platform: undefined, platforms: [], activityName: '' };
            }
            return m;
          }),
        };
      });

      const payloadJson = JSON.stringify({
        mode: activeMode,
        rooms: filteredRooms,
        guilds: filteredGuilds,
        settings: db.settings,
        quests: db.quests,
        webhooks: db.webhooks,
        cobrowse: db.cobrowse,
      });
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (acceptEnc.includes('gzip')) {
        const gz = zlib.gzipSync(Buffer.from(payloadJson, 'utf8'), { level: 1 });
        res.writeHead(200, {
          ...CORS_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Encoding': 'gzip',
          'Content-Length': gz.length,
        });
        res.end(gz);
        return;
      }
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
      });
      res.end(payloadJson);
      return;
    }

    // ---------------------------------------------------------
    // 3. SSE Live Events Stream
    // ---------------------------------------------------------
    if (pathname === '/api/events' && method === 'GET') {
      res.writeHead(200, {
        ...CORS_HEADERS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });

      const clientEntry = { res };
      sseClients.add(clientEntry);

      res.write(
        `event: hello\ndata: ${JSON.stringify({
          ok: true,
          mode: db.mode,
          timestamp: Date.now(),
        })}\n\n`
      );

      const keepAlive = setInterval(() => {
        if (res.writableEnded) {
          clearInterval(keepAlive);
          sseClients.delete(clientEntry);
          return;
        }
        try {
          res.write(`: keepalive ${Date.now()}\n\n`);
        } catch {
          clearInterval(keepAlive);
          sseClients.delete(clientEntry);
        }
      }, 20000);

      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(clientEntry);
      });
      return;
    }

    // ---------------------------------------------------------
    // 4. Matrix v3 & Media Compatibility Routes
    // ---------------------------------------------------------
    if (pathname === '/_matrix/client/v3/sync' && method === 'GET') {
      const sinceParam = parsedUrl.searchParams.get('since');
      const timeoutMs = Math.min(
        25000,
        Math.max(0, Number(parsedUrl.searchParams.get('timeout') || 0))
      );
      const sinceBatch = sinceParam ? Number(sinceParam.replace(/^s_/, '')) : 0;

      if (sinceParam && sinceBatch >= syncBatchCounter && timeoutMs > 0) {
        await new Promise((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            syncWaiters.delete(onWake);
            resolve();
          };
          const onWake = () => done();
          const timer = setTimeout(done, timeoutMs);
          syncWaiters.add(onWake);
          req.on('close', done);
        });
      }

      const joinMap = {};
      for (const room of db.rooms) {
        const roomMsgs = (db.messages[room.id] || []).slice(-25);
        joinMap[room.id] = {
          state: {
            events: [
              { type: 'm.room.name', content: { name: room.name }, state_key: '' },
              ...(room.topic
                ? [{ type: 'm.room.topic', content: { topic: room.topic }, state_key: '' }]
                : []),
            ],
          },
          timeline: {
            events: sinceParam ? roomMsgs.slice(-5).map(toMatrixEvent) : roomMsgs.map(toMatrixEvent),
          },
        };
      }

      sendJson(res, 200, {
        next_batch: `s_${syncBatchCounter}`,
        presence: {
          events: Object.values(db.users).map((u) => ({
            type: 'm.presence',
            sender: u.userId,
            content: { presence: u.presence || 'online', status_msg: u.statusMsg || '' },
          })),
        },
        rooms: { join: joinMap },
      });
      return;
    }

    if (pathname === '/_matrix/client/v3/joined_rooms' && method === 'GET') {
      const spaceIds = db.guilds.map((g) => g.id);
      const roomIds = db.rooms.map((r) => r.id);
      sendJson(res, 200, { joined_rooms: [...spaceIds, ...roomIds] });
      return;
    }

    if (
      /^\/_matrix\/client\/v3\/user\/[^/]+\/account_data\/m\.direct$/.test(pathname) &&
      method === 'GET'
    ) {
      const dmMap = {};
      for (const r of db.rooms) {
        if (r.isDirect) {
          const peer = r.members?.[1]?.userId || '@protutech_bot:local.protutech';
          dmMap[peer] = dmMap[peer] || [];
          dmMap[peer].push(r.id);
        }
      }
      sendJson(res, 200, dmMap);
      return;
    }

    const matrixStateMatch = pathname.match(/^\/_matrix\/client\/v3\/rooms\/([^/]+)\/state$/);
    if (matrixStateMatch && method === 'GET') {
      const targetId = decodeURIComponent(matrixStateMatch[1]);
      const guild = db.guilds.find((g) => g.id === targetId);
      if (guild) {
        sendJson(res, 200, [
          { type: 'm.room.create', state_key: '', content: { type: 'm.space' } },
          { type: 'm.room.name', state_key: '', content: { name: guild.name } },
          ...(guild.isAlwaysSynced
            ? [
                {
                  type: 'm.bridge',
                  state_key: 'discord',
                  content: {
                    protocol: { id: 'discord' },
                    network: { id: guild.discordGuildId || guild.id },
                  },
                },
              ]
            : []),
        ]);
        return;
      }

      const room = db.rooms.find((r) => r.id === targetId);
      if (!room) {
        sendJson(res, 404, { errcode: 'M_NOT_FOUND', error: 'Room not found' });
        return;
      }
      const events = [
        { type: 'm.room.create', state_key: '', content: {} },
        { type: 'm.room.name', state_key: '', content: { name: room.name } },
        { type: 'm.room.topic', state_key: '', content: { topic: room.topic || '' } },
      ];
      if (room.guildId) {
        events.push({ type: 'm.space.parent', state_key: room.guildId, content: {} });
      }
      if (room.syncSource === 'discord' || room.isSynced) {
        events.push({
          type: 'm.bridge',
          state_key: 'discord',
          content: {
            protocol: { id: 'discord' },
            channel: { id: room.discordChannelId || room.id },
            network: { id: room.discordGuildId || room.guildId },
          },
        });
      }
      for (const member of room.members || []) {
        events.push({
          type: 'm.room.member',
          state_key: member.userId,
          content: {
            membership: 'join',
            displayname: member.displayName,
            avatar_url: member.avatarUrl,
          },
        });
      }
      sendJson(res, 200, events);
      return;
    }

    const matrixMsgsMatch = pathname.match(/^\/_matrix\/client\/v3\/rooms\/([^/]+)\/messages$/);
    if (matrixMsgsMatch && method === 'GET') {
      const roomId = decodeURIComponent(matrixMsgsMatch[1]);
      const limit = Math.max(1, Math.min(200, Number(parsedUrl.searchParams.get('limit') || 50)));
      const msgs = (db.messages[roomId] || []).slice(-limit);
      sendJson(res, 200, {
        start: 's_0',
        end: `s_${syncBatchCounter}`,
        chunk: msgs.slice().reverse().map(toMatrixEvent),
        state: [],
      });
      return;
    }

    const matrixSendMatch = pathname.match(
      /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/send\/([^/]+)\/([^/]+)$/
    );
    if (matrixSendMatch && method === 'PUT') {
      const roomId = decodeURIComponent(matrixSendMatch[1]);
      const eventType = decodeURIComponent(matrixSendMatch[2]);
      const body = await readJsonBody(req);

      if (eventType === 'm.reaction') {
        const relates = body['m.relates_to'] || {};
        const targetId = relates.event_id;
        const emoji = relates.key;
        const sender = '@andrex:local.protutech';
        const list = db.messages[roomId] || [];
        const target = list.find((m) => m.id === targetId);
        if (target && emoji) {
          if (!target.reactions) target.reactions = {};
          const users = target.reactions[emoji] || [];
          if (!users.includes(sender)) {
            target.reactions[emoji] = [...users, sender];
            store.save();
            broadcastEvent('reaction', { roomId, eventId: targetId, emoji, sender });
          }
        }
        sendJson(res, 200, { event_id: `$rx_${Date.now()}` });
        return;
      }

      const relates = body['m.relates_to'] || {};
      if (relates.rel_type === 'm.replace' && relates.event_id) {
        const newBody = body['m.new_content']?.body ?? String(body.body || '').replace(/^\*\s?/, '');
        const list = db.messages[roomId] || [];
        const target = list.find((m) => m.id === relates.event_id);
        if (target) {
          target.body = newBody;
          target.isEdited = true;
          store.save();
          broadcastEvent('edit', { roomId, eventId: target.id, body: newBody });
        }
        sendJson(res, 200, { event_id: `$ed_${Date.now()}` });
        return;
      }

      const replyId = relates['m.in_reply_to']?.event_id;
      let replyTo;
      if (replyId) {
        const orig = (db.messages[roomId] || []).find((m) => m.id === replyId);
        replyTo = {
          id: replyId,
          sender: orig?.senderName || 'User',
          body: orig?.body || '',
        };
      }

      const msg = appendMessageToRoom(roomId, {
        sender: '@andrex:local.protutech',
        senderName: db.settings.displayName || 'andrex',
        body: String(body.body || ''),
        formattedBody: body.formatted_body,
        mediaUrl: body.url ? `/_matrix/media/v3/download/${String(body.url).replace(/^mxc:\/\//, '')}` : undefined,
        mediaType:
          body.msgtype === 'm.image'
            ? 'image'
            : body.msgtype === 'm.video'
            ? 'video'
            : body.msgtype === 'm.audio'
            ? 'audio'
            : body.msgtype === 'm.file'
            ? 'file'
            : undefined,
        replyTo,
        source: 'app',
      });
      sendJson(res, 200, { event_id: msg.id });
      return;
    }

    const matrixRedactMatch = pathname.match(
      /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/redact\/([^/]+)\/([^/]+)$/
    );
    if (matrixRedactMatch && method === 'PUT') {
      const roomId = decodeURIComponent(matrixRedactMatch[1]);
      const eventId = decodeURIComponent(matrixRedactMatch[2]);
      if (Array.isArray(db.messages[roomId])) {
        db.messages[roomId] = db.messages[roomId].filter((m) => m.id !== eventId);
        store.save();
        broadcastEvent('redaction', { roomId, eventId });
      }
      sendJson(res, 200, { event_id: `$red_${Date.now()}` });
      return;
    }

    if (pathname === '/_matrix/client/v3/createRoom' && method === 'POST') {
      const body = await readJsonBody(req);
      const newRoomId = `!room_${Date.now()}_${crypto.randomBytes(3).toString('hex')}:local.protutech`;
      const newRoom = {
        id: newRoomId,
        name: String(body.name || 'new-room'),
        topic: String(body.topic || ''),
        isDirect: Boolean(body.is_direct),
        isGroupChat: Boolean(!body.is_direct && body.is_group),
        isVoice: Boolean(body.is_voice),
        isSynced: false,
        syncSource: 'matrix',
        serverKind: 'proprietary',
        members: [db.users['@andrex:local.protutech']].filter(Boolean),
        unreadCount: 0,
        lastMessageTimestamp: Date.now(),
      };
      db.rooms.push(newRoom);
      db.messages[newRoomId] = [];
      store.save();
      broadcastEvent('rooms_updated', { room: newRoom });
      sendJson(res, 200, { room_id: newRoomId, room: newRoom });
      return;
    }

    const profileUpdateMatch = pathname.match(
      /^\/_matrix\/client\/v3\/profile\/([^/]+)\/(displayname|avatar_url)$/
    );
    if (profileUpdateMatch && method === 'PUT') {
      const userId = decodeURIComponent(profileUpdateMatch[1]);
      const field = profileUpdateMatch[2];
      const body = await readJsonBody(req);
      const user = db.users[userId];
      if (user) {
        if (field === 'displayname' && body.displayname !== undefined) {
          user.displayName = String(body.displayname);
          db.settings.displayName = user.displayName;
        } else if (field === 'avatar_url' && body.avatar_url !== undefined) {
          user.avatarUrl = String(body.avatar_url);
        }
        store.save();
      }
      sendJson(res, 200, {});
      return;
    }

    const presenceMatch = pathname.match(/^\/_matrix\/client\/v3\/presence\/([^/]+)\/status$/);
    if (presenceMatch && method === 'PUT') {
      const userId = decodeURIComponent(presenceMatch[1]);
      const body = await readJsonBody(req);
      const presence = String(body.presence || 'online');
      if (db.users[userId]) {
        db.users[userId].presence = presence;
        if (body.status_msg !== undefined) {
          db.users[userId].statusMsg = String(body.status_msg);
        }
        store.save();
      }
      broadcastEvent('presence', { userId, presence, statusMsg: body.status_msg });
      sendJson(res, 200, {});
      return;
    }

    // Discord Media Translator & Streaming Proxy (Images, GIFs, Tenor/Giphy, Stickers & Videos with HTTP Range support)
    if (pathname === '/api/discord/media' && method === 'GET') {
      const rawTarget = String(parsedUrl.searchParams.get('url') || '').trim();
      if (rawTarget.startsWith('data:')) {
        const dataMatch = rawTarget.match(/^data:([^;,]+)?(?:;base64)?,(.*)$/i);
        if (dataMatch) {
          const mime = dataMatch[1] || 'image/jpeg';
          const buf = Buffer.from(dataMatch[2] || '', 'base64');
          setCorsHeaders(res);
          res.statusCode = 200;
          res.setHeader('Content-Type', mime);
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.end(buf);
          return;
        }
      }
      if (!rawTarget || !/^https?:\/\//i.test(rawTarget)) {
        sendJson(res, 400, { error: 'Valid media URL required.' });
        return;
      }
      let targetUrl = rawTarget;
      try {
        const uObj = new URL(targetUrl);
        if (isDisallowedProxyHost(uObj.hostname)) {
          sendJson(res, 403, { error: 'Host not allowed.' });
          return;
        }
        // Resolve Tenor / Giphy HTML pages into direct playable GIF / MP4 URLs
        if (/(^|\.)tenor\.com$/i.test(uObj.hostname) && uObj.pathname.startsWith('/view/')) {
          const pageRes = await fetch(targetUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0 ProtutechChat/1.0' },
            signal: AbortSignal.timeout(5000),
          });
          if (pageRes.ok) {
            const html = await pageRes.text();
            const gifMatch = html.match(/https:\/\/(?:media\d*|c)\.tenor\.com\/[^"'\s<>]+\.gif/i);
            const mp4Match = html.match(/https:\/\/(?:media\d*|c)\.tenor\.com\/[^"'\s<>]+\.mp4/i);
            const ogMatch = html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i);
            if (parsedUrl.searchParams.get('prefer') === 'mp4' && mp4Match) targetUrl = mp4Match[0];
            else if (gifMatch) targetUrl = gifMatch[0];
            else if (ogMatch) targetUrl = ogMatch[1];
            else if (mp4Match) targetUrl = mp4Match[0];
          }
        } else if (/(^|\.)giphy\.com$/i.test(uObj.hostname) && uObj.pathname.startsWith('/gifs/')) {
          const idMatch = uObj.pathname.match(/-([a-zA-Z0-9]+)$/);
          if (idMatch) {
            targetUrl = `https://media.giphy.com/media/${idMatch[1]}/giphy.gif`;
          }
        }

        const upstreamHeaders = {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
          Accept: 'image/webp,image/apng,image/gif,image/*,video/mp4,video/webm,video/*,audio/*,*/*;q=0.8',
        };
        if (req.headers.range) {
          upstreamHeaders.Range = String(req.headers.range);
        }

        const mediaRes = await fetch(targetUrl, {
          headers: upstreamHeaders,
          redirect: 'follow',
          signal: AbortSignal.timeout(15000),
        });
        if (!mediaRes.ok && mediaRes.status !== 206) {
          sendJson(res, mediaRes.status || 502, { error: `Upstream media error (${mediaRes.status})` });
          return;
        }

        setCorsHeaders(res);
        res.statusCode = mediaRes.status;
        const ct = mediaRes.headers.get('content-type') || 'application/octet-stream';
        res.setHeader('Content-Type', ct);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        const cl = mediaRes.headers.get('content-length');
        if (cl) res.setHeader('Content-Length', cl);
        const cr = mediaRes.headers.get('content-range');
        if (cr) res.setHeader('Content-Range', cr);
        const ar = mediaRes.headers.get('accept-ranges');
        if (ar) res.setHeader('Accept-Ranges', ar);

        const buf = Buffer.from(await mediaRes.arrayBuffer());
        res.end(buf);
      } catch (err) {
        sendJson(res, 502, { error: err?.message || 'Failed to proxy Discord media.' });
      }
      return;
    }

    async function fetchFullDiscordProfile(targetId, activeDcToken) {
      const profRes = await discordBridge.api(
        `/users/${encodeURIComponent(targetId)}/profile?with_mutual_guilds=true&with_mutual_friends_count=true`,
        { token: activeDcToken }
      );
      if (!profRes.ok || !profRes.data) return null;
      const d = profRes.data;
      const u = d.user || {};
      const up = d.user_profile || {};
      let createdAt = null;
      try {
        createdAt = Number((BigInt(targetId) >> 22n) + 1420070400000n);
      } catch {
        createdAt = null;
      }
      const bannerHash = up.banner || u.banner;
      const bannerUrl = bannerHash
        ? `https://cdn.discordapp.com/banners/${targetId}/${bannerHash}.${String(bannerHash).startsWith('a_') ? 'gif' : 'png'}?size=600`
        : undefined;
      const avatarUrl = u.avatar
        ? `https://cdn.discordapp.com/avatars/${targetId}/${u.avatar}.${String(u.avatar).startsWith('a_') ? 'gif' : 'png'}?size=256`
        : undefined;
      const accentHex =
        typeof up.accent_color === 'number'
          ? `#${up.accent_color.toString(16).padStart(6, '0')}`
          : typeof u.accent_color === 'number'
            ? `#${u.accent_color.toString(16).padStart(6, '0')}`
            : undefined;
      const themeColors =
        Array.isArray(up.theme_colors) && up.theme_colors.length >= 2
          ? [
              `#${Number(up.theme_colors[0]).toString(16).padStart(6, '0')}`,
              `#${Number(up.theme_colors[1]).toString(16).padStart(6, '0')}`,
            ]
          : undefined;
      const avatarDecorationUrl = u.avatar_decoration_data?.asset
        ? `https://cdn.discordapp.com/avatar-decoration-presets/${u.avatar_decoration_data.asset}.png?size=160&passthrough=true`
        : undefined;
      const nameplateUrl = u.collectibles?.nameplate?.asset
        ? `https://cdn.discordapp.com/assets/collectibles/${u.collectibles.nameplate.asset}static.png`
        : undefined;
      const nameplateVideoUrl = u.collectibles?.nameplate?.asset
        ? `https://cdn.discordapp.com/assets/collectibles/${u.collectibles.nameplate.asset}asset.webm`
        : undefined;
      const displayNameStyle = u.display_name_styles
        ? {
            fontId: Number(u.display_name_styles.font_id || 0),
            effectId: Number(u.display_name_styles.effect_id || 0),
            colors: Array.isArray(u.display_name_styles.colors)
              ? u.display_name_styles.colors.map(
                  (c) => `#${(Number(c) & 0xffffff).toString(16).padStart(6, '0')}`
                )
              : [],
          }
        : undefined;
      const profileEffect = up.profile_effect?.id
        ? {
            id: String(up.profile_effect.id),
            skuId: up.profile_effect.sku_id ? String(up.profile_effect.sku_id) : undefined,
          }
        : undefined;
      const widgets = Array.isArray(d.widgets)
        ? d.widgets
        : Array.isArray(up.widgets)
          ? up.widgets
          : [];
      const badgeItems = Array.isArray(d.badges)
        ? d.badges
            .map((b) => ({
              id: String(b.id || ''),
              description: String(b.description || b.id || ''),
              iconUrl: b.icon
                ? `https://cdn.discordapp.com/badge-icons/${b.icon}.png`
                : undefined,
              link: b.link ? String(b.link) : undefined,
            }))
            .filter((b) => b.description || b.id)
        : [];
      const badges = badgeItems.map((b) => b.description || b.id).filter(Boolean);
      const connectedAccounts = Array.isArray(d.connected_accounts)
        ? d.connected_accounts.map((a) => ({
            type: String(a.type || ''),
            name: String(a.name || ''),
            verified: Boolean(a.verified),
          }))
        : [];
      const mutualGuilds = Array.isArray(d.mutual_guilds)
        ? d.mutual_guilds.map((mg) => {
            const local = db.guilds.find((g) => g.discordGuildId === String(mg.id));
            return {
              id: String(mg.id),
              name: local?.name || `Server ${String(mg.id).slice(-4)}`,
              iconUrl: local?.iconUrl,
              nick: mg.nick || undefined,
            };
          })
        : [];
      const liveP = discordBridge.getFriendPresence?.(targetId);
      const selfSt = discordBridge.getStatus?.();
      const presence =
        liveP?.presence ||
        (selfSt?.user?.id === targetId ? selfSt?.presence?.status : undefined);
      const statusMsg =
        liveP?.statusMsg ||
        (selfSt?.user?.id === targetId ? selfSt?.presence?.customStatusText : undefined);
      const pg = u.primary_guild || u.clan;
      const guildTag =
        pg && pg.tag && pg.identity_enabled !== false
          ? {
              tag: String(pg.tag).slice(0, 8),
              guildId: pg.identity_guild_id ? String(pg.identity_guild_id) : undefined,
              badgeUrl:
                pg.identity_guild_id && pg.badge
                  ? `https://cdn.discordapp.com/clan-badges/${pg.identity_guild_id}/${pg.badge}.png?size=32`
                  : undefined,
            }
          : undefined;
      return {
        id: targetId,
        username: u.username || '',
        globalName: u.global_name || u.username || '',
        avatarUrl,
        bannerUrl,
        accentColor: accentHex,
        themeColors,
        avatarDecorationUrl,
        nameplateUrl,
        nameplateVideoUrl,
        displayNameStyle,
        profileEffect,
        widgets,
        bio: up.bio || u.bio || '',
        pronouns: up.pronouns || '',
        createdAt,
        badges,
        badgeItems,
        guildTag,
        connectedAccounts,
        mutualGuilds,
        mutualFriendsCount: typeof d.mutual_friends_count === 'number' ? d.mutual_friends_count : 0,
        presence,
        statusMsg,
      };
    }

    function applyMirroredDiscordProfileToLocalUser(localUserId, prof) {
      if (!prof) return;
      const existing = db.users[localUserId] || { userId: localUserId };
      const nextUser = {
        ...existing,
        userId: localUserId,
        username: prof.username || existing.username || localUserId.split(':')[0].replace(/^@/, ''),
        displayName: prof.globalName || prof.username || existing.displayName || 'andrex',
        avatarUrl: prof.avatarUrl || existing.avatarUrl,
        bannerUrl: prof.bannerUrl || existing.bannerUrl,
        bannerColor: prof.accentColor || prof.themeColors?.[0] || existing.bannerColor,
        accentColor: prof.accentColor || prof.themeColors?.[0] || existing.accentColor,
        themeColors: prof.themeColors || existing.themeColors,
        avatarDecorationUrl: prof.avatarDecorationUrl || existing.avatarDecorationUrl,
        nameplateUrl: prof.nameplateUrl || existing.nameplateUrl,
        nameplateVideoUrl: prof.nameplateVideoUrl || existing.nameplateVideoUrl,
        displayNameStyle: prof.displayNameStyle || existing.displayNameStyle,
        profileEffectMeta: prof.profileEffect || existing.profileEffectMeta,
        bio: prof.bio ?? existing.bio,
        pronouns: prof.pronouns ?? existing.pronouns,
        discordId: prof.id,
        discordJoinDate: prof.createdAt || existing.discordJoinDate,
        guildTag: prof.guildTag || existing.guildTag,
        badges: Array.isArray(prof.badges) && prof.badges.length > 0 ? prof.badges : existing.badges,
        badgeItems: Array.isArray(prof.badgeItems) && prof.badgeItems.length > 0 ? prof.badgeItems : existing.badgeItems,
        presence: prof.presence || existing.presence || 'online',
      };
      db.users[localUserId] = nextUser;
      db.settings.displayName = nextUser.displayName;
      for (const room of db.rooms) {
        if (!Array.isArray(room.members)) continue;
        for (let i = 0; i < room.members.length; i += 1) {
          if (room.members[i]?.userId === localUserId) {
            room.members[i] = { ...room.members[i], ...nextUser };
          }
        }
      }
      store.save();
      broadcastEvent('rooms_updated', { syncedProfile: true });
    }

    const dcProfileMatch = pathname.match(/^\/api\/discord\/user\/([^/]+)\/profile$/);
    if (dcProfileMatch && method === 'GET') {
      const targetId = decodeURIComponent(dcProfileMatch[1]).replace(/[^0-9]/g, '');
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!targetId || !activeDcToken) {
        sendJson(res, 400, { ok: false, error: 'Discord user ID and token required.' });
        return;
      }
      const profile = await fetchFullDiscordProfile(targetId, activeDcToken);
      if (profile) {
        const selfId = discordBridge.getStatus?.()?.user?.id;
        if (
          selfId &&
          targetId === selfId &&
          (!db.users['@andrex:local.protutech']?.discordId || !db.users['@andrex:local.protutech']?.avatarUrl)
        ) {
          applyMirroredDiscordProfileToLocalUser('@andrex:local.protutech', profile);
        }
        sendJson(res, 200, { ok: true, profile });
        return;
      }
      sendJson(res, 200, { ok: false, error: 'Could not fetch full Discord profile.' });
      return;
    }

    if (pathname === '/api/discord/sync-own-profile' && method === 'POST') {
      const body = await readJsonBody(req);
      const localUserId = String(body?.userId || '@andrex:local.protutech');
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken) {
        sendJson(res, 400, { ok: false, error: 'Discord token required.' });
        return;
      }
      let selfDcId = discordBridge.getStatus?.()?.user?.id;
      if (!selfDcId) {
        const meRes = await discordBridge.api('/users/@me', { token: activeDcToken });
        if (meRes.ok && meRes.data?.id) {
          selfDcId = String(meRes.data.id);
        }
      }
      if (!selfDcId) {
        sendJson(res, 400, { ok: false, error: 'Could not determine connected Discord user ID.' });
        return;
      }
      const profile = await fetchFullDiscordProfile(selfDcId, activeDcToken);
      if (!profile) {
        sendJson(res, 200, { ok: false, error: 'Could not fetch full Discord profile.' });
        return;
      }
      applyMirroredDiscordProfileToLocalUser(localUserId, profile);
      sendJson(res, 200, { ok: true, profile });
      return;
    }

    if (pathname === '/api/discord/status' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await discordBridge.updateDiscordPresence({
        status: body.status,
        customStatusText: body.customStatusText,
        customStatusEmoji: body.customStatusEmoji,
      });
      sendJson(res, 200, result);
      return;
    }

    // ---------------------------------------------------------
    // 4b. Samsung Galaxy Watch (Wear OS) Notification Rules & Feed
    // ---------------------------------------------------------
    if (pathname === '/api/watch/rules' && method === 'GET') {
      const { rules } = ensureWatchNotificationState(db);
      const guilds = (db.guilds || []).map((g) => ({
        id: g.id,
        discordGuildId: g.discordGuildId || null,
        name: g.name,
        iconUrl: g.iconUrl || null,
      }));
      const groupChats = (db.rooms || [])
        .filter((r) => r.isGroupChat)
        .map((r) => ({ id: r.id, name: r.name, isGroupChat: true }));
      const dms = (db.rooms || [])
        .filter((r) => r.isDirect && !r.isGroupChat)
        .map((r) => ({ id: r.id, name: r.name, isDirect: true }));
      const userMap = new Map();
      const addUser = (u) => {
        if (!u || !u.userId) return;
        if (u.userId === '@andrex:local.protutech') return;
        if (!userMap.has(u.userId)) {
          userMap.set(u.userId, {
            userId: u.userId,
            displayName: u.displayName || u.username || u.userId.split(':')[0].replace(/^@/, ''),
            avatarUrl: u.avatarUrl || null,
          });
        }
      };
      for (const u of Object.values(db.users || {})) addUser(u);
      for (const r of db.rooms || []) {
        for (const m of r.members || []) addUser(m);
      }
      sendJson(res, 200, {
        ok: true,
        rules,
        catalog: {
          guilds,
          groupChats,
          dms,
          users: Array.from(userMap.values()).slice(0, 200),
        },
      });
      return;
    }

    if (pathname === '/api/watch/rules' && method === 'PUT') {
      const body = await readJsonBody(req);
      const { rules } = ensureWatchNotificationState(db);
      const boolKeys = [
        'enabled',
        'allowDirectMessages',
        'allowGroupChats',
        'mentionsAlwaysNotify',
        'ignoreSelf',
        'vibrate',
        'quietHoursEnabled',
      ];
      for (const k of boolKeys) {
        if (typeof body[k] === 'boolean') rules[k] = body[k];
      }
      if (['custom', 'mentions_only', 'all'].includes(body.mode)) {
        rules.mode = body.mode;
      }
      if (typeof body.quietStartHour === 'number') rules.quietStartHour = body.quietStartHour;
      if (typeof body.quietEndHour === 'number') rules.quietEndHour = body.quietEndHour;
      if (typeof body.pairedDeviceName === 'string') {
        rules.pairedDeviceName = body.pairedDeviceName.slice(0, 64);
      }
      for (const arrKey of ['allowedUserIds', 'mutedUserIds', 'allowedGuildIds', 'allowedRoomIds']) {
        if (Array.isArray(body[arrKey])) {
          rules[arrKey] = body[arrKey].map((x) => String(x)).filter(Boolean);
        }
      }
      rules.updatedAt = Date.now();
      store.save();
      broadcastEvent('watch_rules_updated', { rules });
      sendJson(res, 200, { ok: true, rules });
      return;
    }

    if (pathname === '/api/watch/notifications' && method === 'GET') {
      const since = Number(parsedUrl.searchParams.get('since') || 0);
      const { rules, queue } = ensureWatchNotificationState(db);
      const notifications = queue.filter((n) => Number(n.timestamp || 0) > since);
      sendJson(res, 200, {
        ok: true,
        rules,
        notifications,
        serverTime: Date.now(),
      });
      return;
    }

    if (pathname === '/api/watch/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const { queue } = ensureWatchNotificationState(db);
      const alertItem = {
        id: `watch_test_${Date.now()}`,
        roomId: '!proto_general:local.protutech',
        roomName: 'Watch Test',
        guildId: null,
        guildName: 'Samsung Galaxy Watch',
        isDirect: true,
        isGroupChat: false,
        senderId: '@protutech_watch:local.protutech',
        senderName: 'ProtutechChat Watch',
        body: String(
          body?.message || 'Test alert from ProtutechChat — your Samsung Galaxy Watch is connected!'
        ),
        timestamp: Date.now(),
        matchedReason: 'test',
      };
      queue.push(alertItem);
      if (queue.length > 100) db.watchNotificationQueue = queue.slice(-100);
      store.save();
      sendJson(res, 200, { ok: true, notification: alertItem });
      return;
    }

    if (pathname === '/api/watch/reply' && method === 'POST') {
      const body = await readJsonBody(req);
      const roomId = String(body?.roomId || '!proto_general:local.protutech');
      const text = String(body?.body || '').trim();
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'Reply body required.' });
        return;
      }
      const targetRoom = resolveRoomByIdOrName(roomId);
      const activeDcToken = discordToken || discordBridge.getToken();
      if (targetRoom?.discordChannelId && activeDcToken) {
        void discordBridge.api(
          `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/messages`,
          { method: 'POST', token: activeDcToken, body: { content: text } }
        );
      }
      const message = appendMessageToRoom(targetRoom?.id || roomId, {
        sender: '@andrex:local.protutech',
        body: text,
      });
      sendJson(res, 200, { ok: true, message });
      return;
    }

    if (pathname === '/_matrix/media/v3/upload' && method === 'POST') {
      const rawBuf = await readRawBody(req);
      const filename = sanitizeFileName(parsedUrl.searchParams.get('filename') || 'media.bin');
      const mediaId = `m_${Date.now()}_${crypto.randomBytes(5).toString('hex')}`;
      const diskName = `${mediaId}_${filename}`;
      fs.writeFileSync(path.join(store.uploadsDir, diskName), rawBuf);
      db.media[mediaId] = {
        mediaId,
        filename,
        diskName,
        mimeType: req.headers['content-type'] || 'application/octet-stream',
        size: rawBuf.length,
        createdAt: Date.now(),
      };
      store.save();
      sendJson(res, 200, { content_uri: `mxc://local.protutech/${mediaId}` });
      return;
    }

    if (pathname.startsWith('/_matrix/media/v3/download/') && method === 'GET') {
      const parts = pathname.replace('/_matrix/media/v3/download/', '').split('/').filter(Boolean);
      const mediaId = parts[parts.length - 1];
      const meta = db.media[mediaId];
      if (!meta) {
        sendJson(res, 404, { errcode: 'M_NOT_FOUND', error: 'Media not found' });
        return;
      }
      const filePath = path.join(store.uploadsDir, meta.diskName);
      if (!fs.existsSync(filePath)) {
        sendJson(res, 404, { errcode: 'M_NOT_FOUND', error: 'Media file missing' });
        return;
      }
      setCorsHeaders(res);
      res.statusCode = 200;
      res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
      res.setHeader('Content-Length', fs.statSync(filePath).size);
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    // ---------------------------------------------------------
    // 5. Messages, Rooms & Guilds (/api/rooms*, /api/guilds)
    // ---------------------------------------------------------
    if (pathname === '/api/rooms' && method === 'GET') {
      sendJson(res, 200, {
        rooms: db.rooms,
        guilds: hydrateGuildsWithRooms(db),
      });
      return;
    }

    if (pathname === '/api/rooms' && method === 'POST') {
      const body = await readJsonBody(req);
      const roomId =
        body.id || `!room_${Date.now()}_${crypto.randomBytes(3).toString('hex')}:local.protutech`;
      const guild = body.guildId ? db.guilds.find((g) => g.id === body.guildId) : null;
      const room = {
        id: roomId,
        name: String(body.name || 'new-channel'),
        topic: String(body.topic || ''),
        isDirect: Boolean(body.isDirect),
        isGroupChat: Boolean(body.isGroupChat),
        isVoice: Boolean(body.isVoice),
        guildId: guild ? guild.id : body.guildId,
        guildName: guild ? guild.name : body.guildName,
        isSynced: Boolean(guild?.isAlwaysSynced || body.isSynced),
        syncSource: guild?.serverKind === 'discord' ? 'discord' : body.syncSource || 'matrix',
        serverKind: guild?.serverKind || body.serverKind || 'proprietary',
        members: [db.users['@andrex:local.protutech']].filter(Boolean),
        unreadCount: 0,
        lastMessageTimestamp: Date.now(),
        bitrate: body.bitrate !== undefined ? Math.max(8, Math.min(384, Number(body.bitrate) || 64)) : (body.isVoice ? 64 : undefined),
        userLimit: body.userLimit !== undefined ? Math.max(0, Math.min(99, Number(body.userLimit) || 0)) : (body.isVoice ? 0 : undefined),
        isAfkChannel: Boolean(body.isAfkChannel),
        rtcRegion: body.rtcRegion || 'auto',
        videoQualityMode: body.videoQualityMode || 'auto',
        slowmodeSeconds: body.slowmodeSeconds !== undefined ? Math.max(0, Number(body.slowmodeSeconds) || 0) : 0,
        nsfw: Boolean(body.nsfw),
        isPrivate: Boolean(body.isPrivate),
        autoArchiveDurationMinutes: body.autoArchiveDurationMinutes || 1440,
      };
      db.rooms.push(room);
      db.messages[roomId] = [];
      if (room.isAfkChannel && guild) {
        guild.afkChannelId = room.id;
      }
      store.save();
      broadcastEvent('rooms_updated', { room });
      sendJson(res, 201, { room });
      return;
    }

    const patchRoomMatch = pathname.match(/^\/api\/rooms\/([^/]+)$/);
    if (patchRoomMatch && method === 'PATCH') {
      const roomId = decodeURIComponent(patchRoomMatch[1]);
      const room = db.rooms.find((r) => r.id === roomId);
      if (!room) {
        sendJson(res, 404, { error: 'Channel not found' });
        return;
      }
      const body = await readJsonBody(req);
      if (body.name !== undefined) room.name = String(body.name).trim() || room.name;
      if (body.topic !== undefined) room.topic = String(body.topic);
      if (body.bitrate !== undefined) room.bitrate = Math.max(8, Math.min(384, Number(body.bitrate) || 64));
      if (body.userLimit !== undefined) room.userLimit = Math.max(0, Math.min(99, Number(body.userLimit) || 0));
      if (body.isAfkChannel !== undefined) {
        room.isAfkChannel = Boolean(body.isAfkChannel);
        const guild = room.guildId ? db.guilds.find((g) => g.id === room.guildId) : null;
        if (guild) {
          if (room.isAfkChannel) guild.afkChannelId = room.id;
          else if (guild.afkChannelId === room.id) guild.afkChannelId = null;
        }
      }
      if (body.rtcRegion !== undefined) room.rtcRegion = String(body.rtcRegion || 'auto');
      if (body.videoQualityMode !== undefined) room.videoQualityMode = body.videoQualityMode === '720p' ? '720p' : 'auto';
      if (body.slowmodeSeconds !== undefined) room.slowmodeSeconds = Math.max(0, Number(body.slowmodeSeconds) || 0);
      if (body.nsfw !== undefined) room.nsfw = Boolean(body.nsfw);
      if (body.isPrivate !== undefined) room.isPrivate = Boolean(body.isPrivate);
      if (body.autoArchiveDurationMinutes !== undefined) room.autoArchiveDurationMinutes = Number(body.autoArchiveDurationMinutes) || 1440;
      store.save();
      broadcastEvent('rooms_updated', { room });
      sendJson(res, 200, { room });
      return;
    }

    if (patchRoomMatch && method === 'DELETE') {
      const roomId = decodeURIComponent(patchRoomMatch[1]);
      const idx = db.rooms.findIndex((r) => r.id === roomId);
      if (idx === -1) {
        sendJson(res, 404, { error: 'Channel not found' });
        return;
      }
      const [removed] = db.rooms.splice(idx, 1);
      delete db.messages[roomId];
      const guild = removed.guildId ? db.guilds.find((g) => g.id === removed.guildId) : null;
      if (guild && guild.afkChannelId === roomId) {
        guild.afkChannelId = null;
      }
      store.save();
      broadcastEvent('rooms_updated', { deletedRoomId: roomId });
      sendJson(res, 200, { ok: true, deletedRoomId: roomId });
      return;
    }

    const patchGuildMatch = pathname.match(/^\/api\/guilds\/([^/]+)$/);
    if (patchGuildMatch && method === 'PATCH') {
      const guildId = decodeURIComponent(patchGuildMatch[1]);
      const guild = db.guilds.find((g) => g.id === guildId);
      if (!guild) {
        sendJson(res, 404, { error: 'Server not found' });
        return;
      }
      const body = await readJsonBody(req);
      if (body.name !== undefined) {
        guild.name = String(body.name).trim() || guild.name;
        db.rooms.forEach((r) => {
          if (r.guildId === guildId) r.guildName = guild.name;
        });
      }
      if (body.afkChannelId !== undefined) {
        guild.afkChannelId = body.afkChannelId || null;
        db.rooms.forEach((r) => {
          if (r.guildId === guildId && r.isVoice) {
            r.isAfkChannel = r.id === guild.afkChannelId;
          }
        });
      }
      if (body.afkTimeoutSeconds !== undefined) guild.afkTimeoutSeconds = Math.max(0, Number(body.afkTimeoutSeconds) || 0);
      if (body.systemChannelId !== undefined) guild.systemChannelId = body.systemChannelId || null;
      if (body.verificationLevel !== undefined) guild.verificationLevel = body.verificationLevel;
      if (body.defaultNotifications !== undefined) guild.defaultNotifications = body.defaultNotifications;
      store.save();
      broadcastEvent('rooms_updated', { guild });
      sendJson(res, 200, { guild });
      return;
    }

    if (pathname === '/api/guilds' && method === 'POST') {
      const body = await readJsonBody(req);
      const guildId = `guild_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const isDiscord = body.serverKind === 'discord' || body.isAlwaysSynced === true;
      const guild = {
        id: guildId,
        name: String(body.name || 'New Server'),
        iconUrl: body.iconUrl,
        hasVoice: true,
        isAlwaysSynced: isDiscord,
        isProprietary: !isDiscord,
        serverKind: isDiscord ? 'discord' : 'proprietary',
      };
      const textRoom = {
        id: `!${guildId}_general:local.protutech`,
        name: 'general',
        topic: `Welcome to ${guild.name}`,
        isDirect: false,
        isGroupChat: false,
        isVoice: false,
        guildId,
        guildName: guild.name,
        isSynced: isDiscord,
        syncSource: isDiscord ? 'discord' : 'matrix',
        serverKind: guild.serverKind,
        members: [db.users['@andrex:local.protutech']].filter(Boolean),
        unreadCount: 0,
        lastMessageTimestamp: Date.now(),
      };
      const voiceRoom = {
        id: `!${guildId}_voice:local.protutech`,
        name: '🔊 Voice Lounge',
        topic: 'Ultra-Low Latency Voice & Screen Share',
        isDirect: false,
        isGroupChat: false,
        isVoice: true,
        guildId,
        guildName: guild.name,
        isSynced: isDiscord,
        syncSource: isDiscord ? 'discord' : 'matrix',
        serverKind: guild.serverKind,
        members: [db.users['@andrex:local.protutech']].filter(Boolean),
        unreadCount: 0,
        lastMessageTimestamp: Date.now(),
      };
      db.guilds.push(guild);
      db.rooms.push(textRoom, voiceRoom);
      db.messages[textRoom.id] = [];
      store.save();
      const hydrated = { ...guild, channels: [textRoom, voiceRoom] };
      broadcastEvent('rooms_updated', { guild: hydrated });
      sendJson(res, 201, { guild: hydrated, rooms: [textRoom, voiceRoom] });
      return;
    }

    const roomMsgsMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/messages$/);
    if (roomMsgsMatch) {
      const roomId = decodeURIComponent(roomMsgsMatch[1]);
      const targetRoom = db.rooms.find((r) => r.id === roomId);
      const activeDcToken = discordToken || discordBridge.getToken();

      if (method === 'GET') {
        const limit = Math.max(1, Math.min(300, Number(parsedUrl.searchParams.get('limit') || 100)));
        if (targetRoom?.discordChannelId && activeDcToken) {
          if (targetRoom.discordGuildId && typeof discordBridge.subscribeGuildForLiveEvents === 'function') {
            discordBridge.subscribeGuildForLiveEvents(targetRoom.discordGuildId, targetRoom.discordChannelId);
          }
          const remote = await discordBridge.api(
            `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/messages?limit=${Math.min(100, limit)}`,
            { token: activeDcToken }
          );
          if (remote.ok && Array.isArray(remote.data)) {
            const normalized = remote.data
              .slice()
              .reverse()
              .map((m) => discordBridge.normalizeDiscordMessage(m, roomId, targetRoom?.discordGuildId));
            db.messages[roomId] = normalized;
            if (normalized.length > 0 && targetRoom) {
              const newestTs = normalized[normalized.length - 1]?.timestamp || 0;
              if (newestTs > (targetRoom.lastMessageTimestamp || 0)) {
                targetRoom.lastMessageTimestamp = newestTs;
              }
            }
            store.save();
            sendJson(res, 200, { roomId, messages: normalized, source: 'discord_api' });
            return;
          }
        }
        const list = (db.messages[roomId] || []).slice(-limit);
        sendJson(res, 200, { roomId, messages: list });
        return;
      }
      if (method === 'POST') {
        const body = await readJsonBody(req);
        if (targetRoom?.discordChannelId && activeDcToken) {
          const payload = { content: String(body.body || '') };
          if (body.replyTo?.id) {
            payload.message_reference = {
              message_id: String(body.replyTo.id).replace(/^dc_/, ''),
            };
          }
          const remote = await discordBridge.api(
            `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/messages`,
            { method: 'POST', token: activeDcToken, body: payload }
          );
          if (remote.ok && remote.data) {
            const normalized = discordBridge.normalizeDiscordMessage(remote.data, roomId, targetRoom?.discordGuildId);
            const list = db.messages[roomId] || [];
            if (!list.some((m) => m.id === normalized.id)) {
              list.push(normalized);
              db.messages[roomId] = list.slice(-250);
              store.save();
            }
            broadcastEvent('message', { roomId, message: normalized });
            sendJson(res, 201, { ok: true, event_id: normalized.id, message: normalized });
            return;
          }
        }
        const msg = appendMessageToRoom(roomId, body);
        // Trigger any matching Custom Bots asynchronously
        if (Array.isArray(db.customBots) && db.customBots.length > 0 && typeof body.body === 'string') {
          const text = body.body.trim();
          for (const bot of db.customBots) {
            if (!bot || !bot.enabled || !bot.trigger) continue;
            const trig = String(bot.trigger).trim();
            let matchedQuery = null;
            if (bot.triggerType === 'keyword') {
              if (text.toLowerCase().includes(trig.toLowerCase())) matchedQuery = text;
            } else if (text.toLowerCase() === trig.toLowerCase() || text.toLowerCase().startsWith(trig.toLowerCase() + ' ')) {
              matchedQuery = text.slice(trig.length).trim();
            }
            if (matchedQuery !== null) {
              void executeCustomBot(bot, { roomId, query: matchedQuery, triggeredBy: msg.senderName || 'User' });
            }
          }
        }
        sendJson(res, 201, { ok: true, event_id: msg.id, message: msg });
        return;
      }
    }

    const roomSingleMsgMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/messages\/([^/]+)$/);
    if (roomSingleMsgMatch) {
      const roomId = decodeURIComponent(roomSingleMsgMatch[1]);
      const msgId = decodeURIComponent(roomSingleMsgMatch[2]);
      const list = db.messages[roomId] || [];
      const targetRoom = db.rooms.find((r) => r.id === roomId);
      const activeDcToken = discordToken || discordBridge.getToken();

      if (method === 'PUT' || method === 'PATCH') {
        const body = await readJsonBody(req);
        const target = list.find((m) => m.id === msgId);
        if (!target) {
          sendJson(res, 404, { error: 'Message not found' });
          return;
        }
        if (targetRoom?.discordChannelId && activeDcToken && msgId.startsWith('dc_')) {
          await discordBridge.api(
            `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/messages/${encodeURIComponent(msgId.replace(/^dc_/, ''))}`,
            { method: 'PATCH', token: activeDcToken, body: { content: String(body.body ?? target.body) } }
          );
        }
        target.body = String(body.body ?? target.body);
        target.isEdited = true;
        store.save();
        broadcastEvent('edit', { roomId, eventId: msgId, body: target.body });
        sendJson(res, 200, { ok: true, message: target });
        return;
      }

      if (method === 'DELETE') {
        if (targetRoom?.discordChannelId && activeDcToken && msgId.startsWith('dc_')) {
          await discordBridge.api(
            `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/messages/${encodeURIComponent(msgId.replace(/^dc_/, ''))}`,
            { method: 'DELETE', token: activeDcToken }
          );
        }
        db.messages[roomId] = list.filter((m) => m.id !== msgId);
        store.save();
        broadcastEvent('redaction', { roomId, eventId: msgId });
        sendJson(res, 200, { ok: true, eventId: msgId });
        return;
      }
    }

    const roomReactMatch = pathname.match(/^\/api\/rooms\/([^/]+)\/reactions$/);
    if (roomReactMatch && method === 'POST') {
      const roomId = decodeURIComponent(roomReactMatch[1]);
      const body = await readJsonBody(req);
      const targetId = body.messageId || body.eventId;
      const emoji = String(body.emoji || '');
      const sender = String(body.sender || '@andrex:local.protutech');

      const list = db.messages[roomId] || [];
      const target = list.find((m) => m.id === targetId);
      if (!target || !emoji) {
        sendJson(res, 404, { error: 'Target message or emoji missing' });
        return;
      }
      if (!target.reactions) target.reactions = {};
      const existing = target.reactions[emoji] || [];
      const alreadyReacted = existing.includes(sender);
      if (alreadyReacted) {
        const next = existing.filter((u) => u !== sender);
        if (next.length === 0) delete target.reactions[emoji];
        else target.reactions[emoji] = next;
      } else {
        target.reactions[emoji] = [...existing, sender];
      }

      const targetRoom = db.rooms.find((r) => r.id === roomId);
      const activeDcToken = discordToken || discordBridge.getToken();
      if (targetRoom?.discordChannelId && activeDcToken && String(targetId).startsWith('dc_')) {
        const dcMsgId = String(targetId).replace(/^dc_/, '');
        const encodedEmoji = encodeURIComponent(emoji);
        await discordBridge.api(
          `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/messages/${encodeURIComponent(dcMsgId)}/reactions/${encodedEmoji}/@me`,
          { method: alreadyReacted ? 'DELETE' : 'PUT', token: activeDcToken }
        );
      }

      store.save();
      broadcastEvent('reaction', { roomId, eventId: targetId, emoji, sender });
      sendJson(res, 200, { ok: true, message: target });
      return;
    }

    // ---------------------------------------------------------
    // 6. Discord Proxy, Quests & Bidirectional Settings
    // ---------------------------------------------------------
    if (pathname === '/api/discord/status' && method === 'GET') {
      sendJson(res, 200, discordBridge.getStatus());
      return;
    }

    if (pathname === '/api/discord/me' && method === 'GET') {
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken) {
        sendJson(res, 200, { connected: false, user: null });
        return;
      }
      const remote = await discordBridge.api('/users/@me', { token: activeDcToken });
      sendJson(res, remote.ok ? 200 : 401, {
        connected: remote.ok,
        user: remote.data,
      });
      return;
    }

    // Real Discord Remote Auth v2 QR Endpoints
    if (pathname === '/api/discord/qr/start' && method === 'POST') {
      const session = await startDiscordRemoteAuthQrSession(db, store);
      if (session.status === 'ready' && session.qrDataUrl) {
        sendJson(res, 200, {
          ok: true,
          sessionId: session.id,
          status: session.status,
          qrUrl: session.qrUrl,
          qrDataUrl: session.qrDataUrl,
          expiresAt: session.expiresAt,
        });
      } else {
        sendJson(res, 502, {
          ok: false,
          sessionId: session.id,
          status: session.status,
          error: session.error || 'Failed to generate Discord QR code',
        });
      }
      return;
    }

    const qrStatusMatch = pathname.match(/^\/api\/discord\/qr\/status\/([^/]+)$/);
    if (qrStatusMatch && method === 'GET') {
      const sessionId = decodeURIComponent(qrStatusMatch[1]);
      const session = discordQrSessions.get(sessionId);
      if (!session) {
        sendJson(res, 404, { ok: false, status: 'expired', error: 'QR session expired' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        sessionId: session.id,
        status: session.status,
        qrDataUrl: session.qrDataUrl,
        scannedUser: session.scannedUser,
        user: session.user,
        token: session.status === 'connected' ? session.token : undefined,
        error: session.error,
        expiresAt: session.expiresAt,
      });
      return;
    }

    if (pathname === '/discord-qr.html' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Protutech Discord QR Login</title></head><body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#16181f;color:#fff;font-family:system-ui,sans-serif;"><div style="max-width:420px;width:90%;padding:28px;border-radius:16px;background:#1e212b;border:1px solid #2d323e;text-align:center;"><h2 style="margin:0 0 8px;">Scan with Discord Mobile</h2><p id="status" style="font-size:13px;color:#949ba4;margin:0 0 18px;">Generating live Discord QR code...</p><div id="qrWrap" style="background:#fff;padding:12px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;min-width:220px;min-height:220px;margin-bottom:16px;"><span style="color:#333;font-size:12px;">Loading...</span></div><div><button onclick="startQr()" style="padding:10px 18px;border-radius:8px;border:none;background:#5865f2;color:#fff;font-weight:700;font-size:13px;cursor:pointer;">Refresh QR Code</button></div></div><script>
let pollTimer=null;
async function startQr(){
  if(pollTimer) clearInterval(pollTimer);
  document.getElementById('status').textContent='Connecting to Discord QR Gateway...';
  const r=await fetch('/api/discord/qr/start',{method:'POST'});
  const d=await r.json();
  if(!d.ok){document.getElementById('status').textContent=d.error||'Failed to generate QR';return;}
  document.getElementById('qrWrap').innerHTML='<img src="'+d.qrDataUrl+'" width="220" height="220" style="display:block;"/>';
  document.getElementById('status').textContent='Open Discord on your phone → Settings → Scan QR Code';
  pollTimer=setInterval(async()=>{
    const sr=await fetch('/api/discord/qr/status/'+encodeURIComponent(d.sessionId));
    const sd=await sr.json();
    if(sd.status==='scanned'&&sd.scannedUser){
      document.getElementById('status').textContent='Scanned as @'+sd.scannedUser.username+'! Tap "Yes, log me in" on your phone.';
    } else if(sd.status==='connected'&&sd.token){
      clearInterval(pollTimer);
      document.getElementById('status').textContent='Connected! Returning to Protutech...';
      if(window.opener){window.opener.postMessage({type:'protutech:discord-qr-success',token:sd.token},'*');}
      setTimeout(()=>window.close(),1000);
    } else if(sd.status==='expired'||sd.status==='cancelled'||sd.status==='error'){
      clearInterval(pollTimer);
      document.getElementById('status').textContent='QR '+sd.status+'. Click Refresh QR Code.';
    }
  },1500);
}
startQr();
</script></body></html>`);
      return;
    }

    // Official Discord OAuth2 API Configuration & Callback
    if (pathname === '/api/discord/oauth/config' && method === 'GET') {
      const cfg = db.discordOAuth || {
        clientId: process.env.DISCORD_CLIENT_ID || '',
        redirectUri: process.env.DISCORD_REDIRECT_URI || 'http://127.0.0.1:4175/api/discord/oauth/callback',
        hasSecret: Boolean(process.env.DISCORD_CLIENT_SECRET),
        hasBotToken: Boolean(process.env.DISCORD_BOT_TOKEN),
      };
      sendJson(res, 200, {
        clientId: cfg.clientId || '',
        redirectUri: cfg.redirectUri || 'http://127.0.0.1:4175/api/discord/oauth/callback',
        hasSecret: Boolean(cfg.clientSecret || process.env.DISCORD_CLIENT_SECRET),
        hasBotToken: Boolean(cfg.botToken || process.env.DISCORD_BOT_TOKEN),
      });
      return;
    }

    if (pathname === '/api/discord/oauth/config' && method === 'POST') {
      const body = await readJsonBody(req);
      db.discordOAuth = {
        ...(db.discordOAuth || {}),
        clientId: body.clientId !== undefined ? String(body.clientId).trim() : db.discordOAuth?.clientId || '',
        clientSecret: body.clientSecret !== undefined && String(body.clientSecret).trim()
          ? String(body.clientSecret).trim()
          : db.discordOAuth?.clientSecret || '',
        redirectUri: body.redirectUri !== undefined && String(body.redirectUri).trim()
          ? String(body.redirectUri).trim()
          : db.discordOAuth?.redirectUri || 'http://127.0.0.1:4175/api/discord/oauth/callback',
        botToken: body.botToken !== undefined && String(body.botToken).trim()
          ? String(body.botToken).trim()
          : db.discordOAuth?.botToken || '',
      };
      store.save();
      sendJson(res, 200, { ok: true, clientId: db.discordOAuth.clientId, redirectUri: db.discordOAuth.redirectUri });
      return;
    }

    if (pathname === '/api/discord/oauth/url' && method === 'GET') {
      const cfg = db.discordOAuth || {};
      const clientId = cfg.clientId || process.env.DISCORD_CLIENT_ID || '';
      const redirectUri = cfg.redirectUri || process.env.DISCORD_REDIRECT_URI || 'http://127.0.0.1:4175/api/discord/oauth/callback';
      if (!clientId) {
        sendJson(res, 400, { ok: false, error: 'Configure your Discord Application Client ID first.' });
        return;
      }
      const scopes = encodeURIComponent('identify guilds email connections');
      const authUrl = `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(clientId)}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scopes}`;
      sendJson(res, 200, { ok: true, url: authUrl });
      return;
    }

    if (pathname === '/api/discord/oauth/callback' && method === 'GET') {
      const code = urlObj.searchParams.get('code');
      const cfg = db.discordOAuth || {};
      const clientId = cfg.clientId || process.env.DISCORD_CLIENT_ID || '';
      const clientSecret = cfg.clientSecret || process.env.DISCORD_CLIENT_SECRET || '';
      const redirectUri = cfg.redirectUri || process.env.DISCORD_REDIRECT_URI || 'http://127.0.0.1:4175/api/discord/oauth/callback';
      if (!code || !clientId || !clientSecret) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body style="background:#16181f;color:#fff;font-family:sans-serif;padding:32px;"><h2>Discord OAuth2 incomplete</h2><p>Missing authorization code or Discord Application Client ID/Secret.</p></body></html>');
        return;
      }
      try {
        const params = new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
        });
        const tokenRes = await fetch('https://discord.com/api/v10/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        const tokenData = await tokenRes.json().catch(() => null);
        if (!tokenRes.ok || !tokenData?.access_token) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<html><body style="background:#16181f;color:#fff;font-family:sans-serif;padding:32px;"><h2>OAuth2 Token Exchange Failed</h2><pre>${JSON.stringify(tokenData)}</pre></body></html>`);
          return;
        }
        const bearerToken = `Bearer ${tokenData.access_token}`;
        const meRes = await fetchDiscordApi('/users/@me', bearerToken);
        db.discordAuth = {
          ...(db.discordAuth || {}),
          token: bearerToken,
          authType: 'oauth2',
          user: meRes.ok ? meRes.data : null,
          connectedAt: Date.now(),
        };
        store.save();
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<html><body style="background:#16181f;color:#fff;font-family:sans-serif;padding:32px;text-align:center;"><h2>Connected via Official Discord OAuth2!</h2><p>You can close this window and return to Protutech.</p><script>if(window.opener){window.opener.postMessage({type:'protutech:discord-oauth-success',token:${JSON.stringify(bearerToken)}},'*');}setTimeout(()=>window.close(),1200);</script></body></html>`);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<html><body style="background:#16181f;color:#fff;font-family:sans-serif;padding:32px;"><h2>OAuth2 Error</h2><p>${String(err?.message || err)}</p></body></html>`);
      }
      return;
    }

    if (pathname === '/api/discord/connect' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await discordBridge.connect(body.token || discordToken);
      if (!result.ok) {
        sendJson(res, 401, result);
        return;
      }
      sendJson(res, 200, { ...result, status: discordBridge.getStatus() });
      return;
    }

    if (pathname === '/api/discord/disconnect' && method === 'POST') {
      discordBridge.disconnect();
      sendJson(res, 200, { ok: true, status: discordBridge.getStatus() });
      return;
    }

    if (pathname === '/api/discord/sync-all' && method === 'POST') {
      let reqBody = {};
      try {
        reqBody = await readJsonBody(req);
      } catch {
        // Optional body
      }
      const forceResync = Boolean(reqBody?.force);
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken) {
        sendJson(res, 401, { ok: false, error: 'Discord Bot token required to sync.' });
        return;
      }

      const snowflakeToMs = (snowflake) => {
        if (!snowflake) return Date.now();
        try {
          return Number((BigInt(String(snowflake)) >> 22n) + 1420070400000n);
        } catch {
          return Date.now();
        }
      };

      let syncedGuilds = 0;
      let syncedRooms = 0;
      let syncedDms = 0;
      let syncedGroups = 0;

      // Helper to upsert a single guild's channels from Discord REST
      const syncGuildChannels = async (gId, discordGuildId, guildName) => {
        const chRes = await discordBridge.api(`/guilds/${encodeURIComponent(discordGuildId)}/channels`, {
          token: activeDcToken,
        });
        let added = 0;
        if (chRes.ok && Array.isArray(chRes.data)) {
          const cats = new Map();
          for (const c of chRes.data) {
            if (c.type === 4) cats.set(c.id, c.name);
          }
          const allowedTypes = new Set([0, 2, 5, 10, 11, 12, 13, 15, 16]);
          for (const ch of chRes.data) {
            if (!allowedTypes.has(Number(ch.type))) continue;
            const roomId = `!dc_${ch.id}:discord.bridge`;
            const isVoice = ch.type === 2 || ch.type === 13;
            const existingRoom = db.rooms.find(
              (r) => r.id === roomId || r.discordChannelId === String(ch.id)
            );
            const channelMeta = {
              name: String(ch.name || 'channel'),
              topic: ch.topic ? String(ch.topic) : undefined,
              isVoice,
              guildId: gId,
              guildName,
              categoryId: ch.parent_id || undefined,
              categoryName: ch.parent_id ? cats.get(ch.parent_id) : undefined,
              bitrate: isVoice && ch.bitrate ? Math.max(8, Math.min(384, Math.round(ch.bitrate / 1000))) : undefined,
              userLimit: isVoice && typeof ch.user_limit === 'number' ? ch.user_limit : undefined,
              slowmodeSeconds: !isVoice && typeof ch.rate_limit_per_user === 'number' ? ch.rate_limit_per_user : 0,
              nsfw: Boolean(ch.nsfw),
            };
            if (!existingRoom) {
              db.rooms.push({
                id: roomId,
                ...channelMeta,
                isDirect: false,
                isGroupChat: false,
                isSynced: true,
                syncSource: 'discord',
                serverKind: 'discord',
                discordGuildId: String(discordGuildId),
                discordChannelId: String(ch.id),
                members: [db.users['@andrex:local.protutech']].filter(Boolean),
                unreadCount: 0,
                lastMessageTimestamp: ch.last_message_id ? snowflakeToMs(ch.last_message_id) : Date.now(),
              });
              if (!db.messages[roomId]) db.messages[roomId] = [];
            } else {
              Object.assign(existingRoom, channelMeta);
              if (ch.last_message_id) {
                existingRoom.lastMessageTimestamp = Math.max(
                  existingRoom.lastMessageTimestamp || 0,
                  snowflakeToMs(ch.last_message_id)
                );
              }
            }
            added += 1;
          }
        }
        return added;
      };

      // 1. Paginate ALL Discord Servers (up to 200 per page, no cap!)
      const allDiscordGuilds = [];
      let afterGuildId = null;
      for (let page = 0; page < 10; page += 1) {
        const qs = afterGuildId
          ? `/users/@me/guilds?limit=200&after=${encodeURIComponent(afterGuildId)}`
          : '/users/@me/guilds?limit=200';
        const guildsRes = await discordBridge.api(qs, { token: activeDcToken });
        if (!guildsRes.ok || !Array.isArray(guildsRes.data) || guildsRes.data.length === 0) break;
        allDiscordGuilds.push(...guildsRes.data);
        if (guildsRes.data.length < 200) break;
        afterGuildId = guildsRes.data[guildsRes.data.length - 1]?.id;
        if (!afterGuildId) break;
      }

      // Upsert EVERY guild immediately and save/broadcast BEFORE fetching channels so no server is ever lost!
      const syncedGuildEntries = [];
      for (const g of allDiscordGuilds) {
        const gId = `dc_guild_${g.id}`;
        const iconUrl = g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png` : undefined;
        let localGuild = db.guilds.find((lg) => lg.id === gId || lg.discordGuildId === String(g.id));
        if (!localGuild) {
          localGuild = {
            id: gId,
            name: String(g.name || 'Discord Server'),
            iconUrl,
            hasVoice: true,
            isAlwaysSynced: true,
            serverKind: 'discord',
            discordGuildId: String(g.id),
          };
          db.guilds.push(localGuild);
        } else {
          localGuild.name = String(g.name || localGuild.name);
          if (iconUrl) localGuild.iconUrl = iconUrl;
          localGuild.isAlwaysSynced = true;
          localGuild.serverKind = 'discord';
          localGuild.discordGuildId = String(g.id);
        }
        syncedGuilds += 1;
        syncedGuildEntries.push({ gId: localGuild.id, discordGuildId: String(g.id), name: localGuild.name });
      }
      if (forceResync && allDiscordGuilds.length > 0) {
        const validGuildIds = new Set(allDiscordGuilds.map((g) => String(g.id)));
        db.guilds = db.guilds.filter((lg) => !lg.discordGuildId || validGuildIds.has(String(lg.discordGuildId)));
        db.rooms = db.rooms.filter(
          (r) => !r.discordGuildId || validGuildIds.has(String(r.discordGuildId))
        );
      }
      store.save();
      broadcastEvent('rooms_updated', { syncedGuilds, phase: 'guilds' });

      // 2. Sync ALL Discord Direct Messages (type 1) & Group DMs (type 3) immediately
      const dmsRes = await discordBridge.api('/users/@me/channels', { token: activeDcToken });
      if (dmsRes.ok && Array.isArray(dmsRes.data)) {
        for (const dm of dmsRes.data) {
          if (dm.type !== 1 && dm.type !== 3) continue;
          const isGroup = dm.type === 3;
          const recipients = Array.isArray(dm.recipients) ? dm.recipients : [];
          const primaryRecipient = recipients[0];
          const displayName = isGroup
            ? String(
                dm.name ||
                  recipients
                    .map((u) => u.global_name || u.username)
                    .filter(Boolean)
                    .join(', ') ||
                  'Discord Group'
              )
            : String(primaryRecipient?.global_name || primaryRecipient?.username || 'Discord DM');
          const avatarUrl = isGroup
            ? dm.icon
              ? `https://cdn.discordapp.com/channel-icons/${dm.id}/${dm.icon}.png`
              : undefined
            : primaryRecipient?.avatar
              ? `https://cdn.discordapp.com/avatars/${primaryRecipient.id}/${primaryRecipient.avatar}.png`
              : undefined;
          const mappedMembers = recipients.map((u) => {
            const cachedP = discordBridge.getFriendPresence?.(u.id);
            return {
              userId: `@dc_${u.id}:discord.bridge`,
              displayName: String(u.global_name || u.username || 'Discord User'),
              avatarUrl: u.avatar
                ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png`
                : undefined,
              presence: cachedP?.presence || 'offline',
              statusMsg: cachedP?.statusMsg,
              discordId: String(u.id),
              isDiscordBridged: true,
              hasProtutechApp: false,
            };
          });

          const lastTs = dm.last_message_id ? snowflakeToMs(dm.last_message_id) : 0;
          const roomId = `!dc_dm_${dm.id}:discord.bridge`;
          const existingDm = db.rooms.find(
            (r) => r.id === roomId || r.discordChannelId === String(dm.id)
          );
          if (!existingDm) {
            db.rooms.push({
              id: roomId,
              name: displayName,
              avatarUrl,
              isDirect: !isGroup,
              isGroupChat: isGroup,
              isVoice: false,
              isSynced: true,
              syncSource: 'discord',
              serverKind: 'discord',
              discordChannelId: String(dm.id),
              members: [db.users['@andrex:local.protutech'], ...mappedMembers].filter(Boolean),
              unreadCount: 0,
              lastMessageTimestamp: lastTs,
            });
            if (!db.messages[roomId]) db.messages[roomId] = [];
          } else {
            existingDm.name = displayName;
            if (avatarUrl) existingDm.avatarUrl = avatarUrl;
            existingDm.lastMessageTimestamp = lastTs;
            if (mappedMembers.length > 0) {
              existingDm.members = [db.users['@andrex:local.protutech'], ...mappedMembers].filter(Boolean);
            }
          }
          if (isGroup) syncedGroups += 1;
          else syncedDms += 1;
        }
      }

      store.save();
      broadcastEvent('rooms_updated', { syncedGuilds, syncedRooms, syncedDms, syncedGroups, phase: 'dms' });

      // 3. Hydrate channels for guilds (all guilds when forceResync, otherwise guilds without channels yet)
      const guildsNeedingChannels = forceResync
        ? syncedGuildEntries
        : syncedGuildEntries.filter(
            (entry) => !db.rooms.some((r) => r.guildId === entry.gId || r.discordGuildId === entry.discordGuildId)
          );
      const BATCH_SIZE = forceResync ? 3 : 5;
      // Respond quickly after first batch and continue remaining in background so UI never times out
      const syncBatches = async (entries) => {
        for (let i = 0; i < entries.length; i += BATCH_SIZE) {
          const batch = entries.slice(i, i + BATCH_SIZE);
          const counts = await Promise.all(
            batch.map((entry) => syncGuildChannels(entry.gId, entry.discordGuildId, entry.name).catch(() => 0))
          );
          const batchAdded = counts.reduce((a, b) => a + b, 0);
          syncedRooms += batchAdded;
          if (batchAdded > 0) {
            store.save();
            broadcastEvent('rooms_updated', { syncedGuilds, syncedRooms, syncedDms, syncedGroups });
          }
          if (forceResync && i + BATCH_SIZE < entries.length) {
            await new Promise((r) => setTimeout(r, 200));
          }
        }
        if (forceResync && typeof discordBridge.syncAllGuildEmojis === 'function') {
          void discordBridge.syncAllGuildEmojis();
        }
      };

      const immediateBatch = guildsNeedingChannels.slice(0, 15);
      const backgroundBatch = guildsNeedingChannels.slice(15);
      if (immediateBatch.length > 0) {
        await syncBatches(immediateBatch);
      }
      if (backgroundBatch.length > 0) {
        void syncBatches(backgroundBatch);
      }

      sendJson(res, 200, { ok: true, syncedGuilds, syncedRooms, syncedDms, syncedGroups });
      return;
    }

    // On-demand single guild channel sync (triggered when clicking a Discord server with 0 loaded channels)
    const guildSyncMatch = pathname.match(/^\/api\/discord\/guild\/([^/]+)\/sync-channels$/);
    if (guildSyncMatch && method === 'POST') {
      const rawGuildId = decodeURIComponent(guildSyncMatch[1]);
      const localGuild = db.guilds.find(
        (g) => g.id === rawGuildId || g.discordGuildId === rawGuildId || g.id === `dc_guild_${rawGuildId}`
      );
      const discordGuildId = localGuild?.discordGuildId || rawGuildId.replace(/^dc_guild_/, '');
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken || !discordGuildId) {
        sendJson(res, 400, { ok: false, error: 'Missing Discord token or guild ID' });
        return;
      }
      const chRes = await discordBridge.api(`/guilds/${encodeURIComponent(discordGuildId)}/channels`, {
        token: activeDcToken,
      });
      let syncedRooms = 0;
      if (chRes.ok && Array.isArray(chRes.data)) {
        const cats = new Map();
        for (const c of chRes.data) {
          if (c.type === 4) cats.set(c.id, c.name);
        }
        const gId = localGuild?.id || `dc_guild_${discordGuildId}`;
        const gName = localGuild?.name || 'Discord Server';
        const allowedTypes = new Set([0, 2, 5, 10, 11, 12, 13, 15, 16]);
        let firstChannelId = null;
        for (const ch of chRes.data) {
          if (!allowedTypes.has(Number(ch.type))) continue;
          if (!firstChannelId && (ch.type === 0 || ch.type === 5)) firstChannelId = String(ch.id);
          const roomId = `!dc_${ch.id}:discord.bridge`;
          const isVoice = ch.type === 2 || ch.type === 13;
          const existingRoom = db.rooms.find((r) => r.id === roomId || r.discordChannelId === String(ch.id));
          const channelMeta = {
            name: String(ch.name || 'channel'),
            topic: ch.topic ? String(ch.topic) : undefined,
            isVoice,
            guildId: gId,
            guildName: gName,
            categoryId: ch.parent_id || undefined,
            categoryName: ch.parent_id ? cats.get(ch.parent_id) : undefined,
          };
          if (!existingRoom) {
            db.rooms.push({
              id: roomId,
              ...channelMeta,
              isDirect: false,
              isGroupChat: false,
              isSynced: true,
              syncSource: 'discord',
              serverKind: 'discord',
              discordGuildId: String(discordGuildId),
              discordChannelId: String(ch.id),
              members: [db.users['@andrex:local.protutech']].filter(Boolean),
              unreadCount: 0,
              lastMessageTimestamp: Date.now(),
            });
            if (!db.messages[roomId]) db.messages[roomId] = [];
          } else {
            Object.assign(existingRoom, channelMeta);
          }
          syncedRooms += 1;
        }
        // Also fetch active threads in this guild
        try {
          const thRes = await discordBridge.api(`/guilds/${encodeURIComponent(discordGuildId)}/threads/active`, {
            token: activeDcToken,
          });
          if (thRes.ok && Array.isArray(thRes.data?.threads)) {
            for (const th of thRes.data.threads) {
              const roomId = `!dc_${th.id}:discord.bridge`;
              const existingRoom = db.rooms.find((r) => r.id === roomId || r.discordChannelId === String(th.id));
              if (!existingRoom) {
                db.rooms.push({
                  id: roomId,
                  name: String(th.name || 'thread'),
                  isVoice: false,
                  guildId: gId,
                  guildName: gName,
                  categoryId: th.parent_id || undefined,
                  categoryName: th.parent_id ? cats.get(th.parent_id) : undefined,
                  isDirect: false,
                  isGroupChat: false,
                  isSynced: true,
                  syncSource: 'discord',
                  serverKind: 'discord',
                  discordGuildId: String(discordGuildId),
                  discordChannelId: String(th.id),
                  members: [db.users['@andrex:local.protutech']].filter(Boolean),
                  unreadCount: 0,
                  lastMessageTimestamp: Date.now(),
                });
                if (!db.messages[roomId]) db.messages[roomId] = [];
                syncedRooms += 1;
              }
            }
          }
        } catch {
          // Ignore thread fetch errors
        }
        // Also clone all emojis for this guild (including animated & Nitro)
        try {
          const emRes = await discordBridge.api(`/guilds/${encodeURIComponent(discordGuildId)}/emojis`, {
            token: activeDcToken,
          });
          if (emRes.ok && Array.isArray(emRes.data)) {
            if (!db.discordEmojis || typeof db.discordEmojis !== 'object') db.discordEmojis = {};
            db.discordEmojis[String(discordGuildId)] = {
              guildId: gId,
              discordGuildId: String(discordGuildId),
              guildName: gName,
              guildIcon: localGuild?.iconUrl,
              emojis: emRes.data
                .filter((e) => e && e.id && e.name)
                .map((e) => ({
                  id: String(e.id),
                  name: String(e.name),
                  animated: Boolean(e.animated),
                  managed: Boolean(e.managed),
                  url: `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'webp'}?size=64&quality=lossless`,
                  token: `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`,
                })),
            };
          }
        } catch {
          // Ignore emoji fetch errors
        }
        store.save();
        broadcastEvent('rooms_updated', { syncedRooms, guildId: gId });
        if (typeof discordBridge.syncGuildMembers === 'function') {
          void discordBridge.syncGuildMembers(discordGuildId, firstChannelId || chRes.data[0]?.id);
        }
      }
      sendJson(res, 200, { ok: true, syncedRooms });
      return;
    }

    // Universal AI Agent Proxy (supports ALL Cloud APIs + Self-Hosted Ollama / LM Studio / vLLM / OpenAI-compatible)
    if (pathname === '/api/ai/chat' && method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const provider = String(body.provider || 'ollama').toLowerCase();
        const apiKey = String(body.apiKey || '').trim();
        const model = String(body.model || '').trim();
        const systemPrompt = String(body.systemPrompt || '').trim();
        const temperature = typeof body.temperature === 'number' ? body.temperature : 0.7;
        const maxTokens = typeof body.maxTokens === 'number' ? body.maxTokens : 2048;
        const rawMessages = Array.isArray(body.messages) ? body.messages : [];
        let baseUrl = String(body.baseUrl || '').trim().replace(/\/+$/, '');

        if (!baseUrl) {
          const defaults = {
            ollama: 'http://127.0.0.1:11434',
            lmstudio: 'http://127.0.0.1:1234/v1',
            openai: 'https://api.openai.com/v1',
            gemini: 'https://generativelanguage.googleapis.com/v1beta',
            anthropic: 'https://api.anthropic.com/v1',
            openrouter: 'https://openrouter.ai/api/v1',
            groq: 'https://api.groq.com/openai/v1',
            xai: 'https://api.x.ai/v1',
            deepseek: 'https://api.deepseek.com/v1',
            custom: 'http://127.0.0.1:8000/v1',
          };
          baseUrl = defaults[provider] || 'http://127.0.0.1:11434';
        }

        if (provider === 'anthropic') {
          const anthMessages = rawMessages
            .filter((m) => m && m.role !== 'system')
            .map((m) => ({
              role: m.role === 'assistant' ? 'assistant' : 'user',
              content: String(m.content || ''),
            }));
          const resp = await fetch(`${baseUrl}/messages`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': apiKey,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model: model || 'claude-3-5-sonnet-latest',
              max_tokens: maxTokens,
              temperature,
              ...(systemPrompt ? { system: systemPrompt } : {}),
              messages: anthMessages,
            }),
            signal: AbortSignal.timeout(90000),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            sendJson(res, 200, { ok: false, error: data?.error?.message || `Anthropic HTTP ${resp.status}` });
            return;
          }
          const reply = Array.isArray(data.content)
            ? data.content.map((c) => c?.text || '').join('')
            : '';
          sendJson(res, 200, { ok: true, reply: reply || '(Empty response)', model: data.model || model });
          return;
        }

        if (provider === 'gemini') {
          const targetModel = model || 'gemini-2.5-flash';
          const contents = rawMessages
            .filter((m) => m && m.role !== 'system')
            .map((m) => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: String(m.content || '') }],
            }));
          const url = `${baseUrl}/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const resp = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...(systemPrompt ? { system_instruction: { parts: [{ text: systemPrompt }] } } : {}),
              contents,
              generationConfig: { temperature, maxOutputTokens: maxTokens },
            }),
            signal: AbortSignal.timeout(90000),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            sendJson(res, 200, { ok: false, error: data?.error?.message || `Gemini HTTP ${resp.status}` });
            return;
          }
          const reply =
            data?.candidates?.[0]?.content?.parts?.map((p) => p?.text || '').join('') || '';
          sendJson(res, 200, { ok: true, reply: reply || '(Empty response)', model: targetModel });
          return;
        }

        if (provider === 'ollama') {
          const ollamaMessages = [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            ...rawMessages.map((m) => ({
              role: m.role === 'assistant' ? 'assistant' : 'user',
              content: String(m.content || ''),
            })),
          ];
          const resp = await fetch(`${baseUrl}/api/chat`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
            },
            body: JSON.stringify({
              model: model || 'llama3.2',
              messages: ollamaMessages,
              stream: false,
              options: { temperature },
            }),
            signal: AbortSignal.timeout(120000),
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok) {
            sendJson(res, 200, { ok: false, error: data?.error || `Ollama HTTP ${resp.status}` });
            return;
          }
          const reply = data?.message?.content || data?.response || '';
          sendJson(res, 200, { ok: true, reply: reply || '(Empty response)', model: data.model || model });
          return;
        }

        // OpenAI-compatible (OpenAI, OpenRouter, Groq, xAI, DeepSeek, LM Studio, vLLM, LocalAI, OpenWebUI, Custom)
        const chatMessages = [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          ...rawMessages.map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user',
            content: String(m.content || ''),
          })),
        ];
        const headers = { 'Content-Type': 'application/json' };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        if (provider === 'openrouter') {
          headers['HTTP-Referer'] = 'https://chat.protutech.vip';
          headers['X-Title'] = 'Protutech Chat';
        }
        const endpoint = baseUrl.endsWith('/chat/completions')
          ? baseUrl
          : `${baseUrl}/chat/completions`;
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            messages: chatMessages,
            temperature,
            max_tokens: maxTokens,
          }),
          signal: AbortSignal.timeout(90000),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          sendJson(res, 200, {
            ok: false,
            error: data?.error?.message || data?.error || `HTTP ${resp.status}`,
          });
          return;
        }
        const reply = data?.choices?.[0]?.message?.content || '';
        sendJson(res, 200, { ok: true, reply: reply || '(Empty response)', model: data.model || model });
      } catch (err) {
        sendJson(res, 200, {
          ok: false,
          error: err instanceof Error ? err.message : 'AI request failed',
        });
      }
      return;
    }

    if (pathname === '/api/ai/models' && method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const provider = String(body.provider || 'ollama').toLowerCase();
        const apiKey = String(body.apiKey || '').trim();
        const baseUrl = String(body.baseUrl || '').trim().replace(/\/+$/, '');
        if (!baseUrl) {
          sendJson(res, 200, { ok: false, models: [], error: 'Missing Base URL' });
          return;
        }
        if (provider === 'ollama') {
          const resp = await fetch(`${baseUrl}/api/tags`, {
            headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
            signal: AbortSignal.timeout(10000),
          });
          const data = await resp.json().catch(() => ({}));
          const models = Array.isArray(data.models) ? data.models.map((m) => String(m.name || m.model)).filter(Boolean) : [];
          sendJson(res, 200, { ok: resp.ok, models });
          return;
        }
        if (provider === 'gemini') {
          const resp = await fetch(`${baseUrl}/models?key=${encodeURIComponent(apiKey)}`, {
            signal: AbortSignal.timeout(10000),
          });
          const data = await resp.json().catch(() => ({}));
          const models = Array.isArray(data.models)
            ? data.models
                .map((m) => String(m.name || '').replace(/^models\//, ''))
                .filter((n) => n.includes('gemini'))
            : [];
          sendJson(res, 200, { ok: resp.ok, models });
          return;
        }
        const resp = await fetch(`${baseUrl}/models`, {
          headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
          signal: AbortSignal.timeout(10000),
        });
        const data = await resp.json().catch(() => ({}));
        const rawList = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
        const models = rawList.map((m) => String(m.id || m.name || '')).filter(Boolean).slice(0, 80);
        sendJson(res, 200, { ok: resp.ok, models });
      } catch (err) {
        sendJson(res, 200, {
          ok: false,
          models: [],
          error: err instanceof Error ? err.message : 'Failed to fetch models',
        });
      }
      return;
    }

    // Fetch live Discord Go Live screen share preview thumbnail & watch URL (matches Discord Web v9)
    if (pathname === '/api/discord/stream-preview' && method === 'GET') {
      const activeDcToken = discordToken || discordBridge.getToken();
      const rawKey = parsedUrl.searchParams.get('streamKey') || '';
      const rawGuildId = parsedUrl.searchParams.get('guildId') || '';
      const rawChannelId = parsedUrl.searchParams.get('channelId') || '';
      const userId = parsedUrl.searchParams.get('userId') || '';
      const guildId = rawGuildId.replace(/^dc_guild_/, '').trim();
      const channelId = rawChannelId.replace(/^!disc_/, '').replace(/:.*$/, '').trim();
      const cleanUid = userId.replace(/^@(?:_discord_|dc_)(\d+):.*$/, '$1').trim();
      const liveState =
        channelId && typeof discordBridge.getVoiceStatesForChannel === 'function'
          ? discordBridge.getVoiceStatesForChannel(channelId).find((v) => String(v.userId) === cleanUid)
          : null;
      const streamKey =
        rawKey ||
        liveState?.streamKey ||
        (channelId && cleanUid
          ? guildId
            ? `guild:${guildId}:${channelId}:${cleanUid}`
            : `call:${channelId}:${cleanUid}`
          : '');
      const watchUrl = channelId
        ? `https://discord.com/channels/${encodeURIComponent(guildId || '@me')}/${encodeURIComponent(channelId)}`
        : 'https://discord.com/channels/@me';

      if (!activeDcToken || !streamKey) {
        sendJson(res, 400, { ok: false, error: 'Missing Discord token or streamKey', watchUrl });
        return;
      }

      const superProps = Buffer.from(
        JSON.stringify({
          os: 'Windows',
          browser: 'Chrome',
          device: '',
          system_locale: 'en-US',
          browser_user_agent:
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          browser_version: '131.0.0.0',
          os_version: '10',
          release_channel: 'stable',
          client_build_number: 350000,
          client_event_source: null,
        })
      ).toString('base64');

      const dcHeaders = {
        Authorization: activeDcToken,
        'X-Super-Properties': superProps,
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Origin: 'https://discord.com',
        Referer: `https://discord.com/channels/${encodeURIComponent(guildId || '@me')}/${encodeURIComponent(channelId || '')}`,
        Accept: '*/*',
      };

      try {
        const dcRes = await fetch(
          `https://discord.com/api/v9/streams/${encodeURIComponent(streamKey)}/preview?version=${Date.now()}`,
          { headers: dcHeaders, signal: AbortSignal.timeout(4500) }
        );
        const ct = (dcRes.headers.get('content-type') || '').toLowerCase();
        let rawUrl = '';
        let previewUrl = '';
        let discordError = '';

        if (dcRes.ok && ct.startsWith('image/')) {
          const buf = Buffer.from(await dcRes.arrayBuffer());
          previewUrl = `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`;
          rawUrl = previewUrl;
        } else {
          const bodyText = await dcRes.text().catch(() => '');
          let parsed = null;
          try {
            parsed = bodyText ? JSON.parse(bodyText) : null;
          } catch {
            parsed = null;
          }
          if (dcRes.ok && parsed) {
            const candidate = parsed.url || parsed.preview_url || '';
            if (typeof candidate === 'string' && candidate.startsWith('data:')) {
              rawUrl = candidate;
              previewUrl = candidate;
            } else if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) {
              rawUrl = candidate;
              try {
                const imgRes = await fetch(candidate, {
                  headers: {
                    'User-Agent': dcHeaders['User-Agent'],
                    Referer: 'https://discord.com/',
                  },
                  signal: AbortSignal.timeout(4000),
                });
                const imgCt = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0];
                if (imgRes.ok) {
                  const buf = Buffer.from(await imgRes.arrayBuffer());
                  previewUrl = `data:${imgCt};base64,${buf.toString('base64')}`;
                } else {
                  previewUrl = candidate;
                }
              } catch {
                previewUrl = candidate;
              }
            } else if (parsed.thumbnail_hash) {
              rawUrl = `https://cdn.discordapp.com/streams/${encodeURIComponent(streamKey)}/${parsed.thumbnail_hash}.png`;
              previewUrl = rawUrl;
            }
          } else {
            discordError = parsed?.message || bodyText.slice(0, 160) || `HTTP ${dcRes.status}`;
          }
        }

        sendJson(res, 200, {
          ok: Boolean(previewUrl),
          streamKey,
          previewUrl,
          rawUrl,
          watchUrl,
          discordStatus: dcRes.status,
          discordError: discordError || undefined,
          updatedAt: Date.now(),
        });
      } catch (err) {
        sendJson(res, 200, {
          ok: false,
          streamKey,
          previewUrl: '',
          watchUrl,
          discordStatus: 0,
          discordError: err instanceof Error ? err.message : 'Preview unavailable',
        });
      }
      return;
    }

    // Game Discovery Hub: Steam, Roblox, Epic Games & Upcoming/Demos (10-min cache)
    if (pathname === '/api/games/steam' && method === 'GET') {
      const q = String(parsedUrl.searchParams.get('q') || '').trim();
      const tab = String(parsedUrl.searchParams.get('tab') || 'featured').toLowerCase();
      const cacheKey = `steam:${tab}:${q.toLowerCase()}`;
      if (!global.__gameHubCache) global.__gameHubCache = new Map();
      const cached = global.__gameHubCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
        return sendJson(res, 200, cached.data);
      }
      const items = [];
      try {
        if (q || tab === 'demos') {
          const term = q || 'demo';
          const resp = await fetch(
            `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`,
            { signal: AbortSignal.timeout(7000) }
          );
          const data = await resp.json().catch(() => ({}));
          for (const g of data.items || []) {
            items.push({
              id: String(g.id),
              name: String(g.name || 'Steam Game'),
              image: g.tiny_image || `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${g.id}/header.jpg`,
              price: g.price ? `$${(g.price.final / 100).toFixed(2)}` : 'Free / Demo',
              discountPercent: g.price?.discount_percent || 0,
              isDemo: tab === 'demos' || /demo/i.test(String(g.name || '')),
              storeUrl: `https://store.steampowered.com/app/${g.id}`,
              launchUrl: `steam://run/${g.id}`,
              platform: 'steam',
            });
          }
        } else {
          const resp = await fetch('https://store.steampowered.com/api/featuredcategories?cc=US&l=english', {
            signal: AbortSignal.timeout(7000),
          });
          const data = await resp.json().catch(() => ({}));
          const bucket =
            tab === 'upcoming'
              ? data.coming_soon?.items
              : tab === 'top'
                ? data.top_sellers?.items
                : data.specials?.items || data.top_sellers?.items;
          for (const g of (bucket || []).slice(0, 24)) {
            items.push({
              id: String(g.id),
              name: String(g.name || 'Steam Game'),
              image: g.large_capsule_image || g.header_image || `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${g.id}/header.jpg`,
              price: g.final_price === 0 ? 'Free' : g.final_price ? `$${(g.final_price / 100).toFixed(2)}` : 'TBA',
              discountPercent: Number(g.discount_percent || 0),
              isDemo: false,
              storeUrl: `https://store.steampowered.com/app/${g.id}`,
              launchUrl: `steam://run/${g.id}`,
              platform: 'steam',
            });
          }
        }
      } catch {
        // Fallback to empty items
      }
      const payload = { ok: true, items };
      global.__gameHubCache.set(cacheKey, { ts: Date.now(), data: payload });
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/games/roblox' && method === 'GET') {
      const q = String(parsedUrl.searchParams.get('q') || '').trim() || 'popular';
      const cacheKey = `roblox:${q.toLowerCase()}`;
      if (!global.__gameHubCache) global.__gameHubCache = new Map();
      const cached = global.__gameHubCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
        return sendJson(res, 200, cached.data);
      }
      const items = [];
      try {
        const resp = await fetch(
          `https://apis.roblox.com/search-api/omni-search?searchQuery=${encodeURIComponent(q)}&sessionId=protutech`,
          { signal: AbortSignal.timeout(7000) }
        );
        const data = await resp.json().catch(() => ({}));
        for (const grp of data.searchResults || []) {
          for (const c of grp.contents || []) {
            if (!c.rootPlaceId && !c.universeId) continue;
            const placeId = String(c.rootPlaceId || c.universeId);
            items.push({
              id: placeId,
              name: String(c.name || 'Roblox Experience'),
              creator: String(c.creatorName || 'Roblox'),
              playing: Number(c.playerCount || 0),
              image: `https://www.roblox.com/asset-thumbnail/image?assetId=${placeId}&width=420&height=236&format=png`,
              price: 'Free',
              storeUrl: `https://www.roblox.com/games/${placeId}`,
              launchUrl: `roblox://placeId=${placeId}`,
              platform: 'roblox',
            });
            if (items.length >= 24) break;
          }
          if (items.length >= 24) break;
        }
      } catch {
        // Fallback below
      }
      if (items.length === 0) {
        const fallback = [
          { id: '2753915549', name: 'Blox Fruits', creator: 'Gamer Robot Inc', playing: 420000 },
          { id: '4924922222', name: 'Brookhaven RP', creator: 'Wolfpaq', playing: 380000 },
          { id: '17625359962', name: 'RIVALS', creator: 'Nosniy Games', playing: 190000 },
          { id: '13772394625', name: 'Blade Ball', creator: 'Wiggity', playing: 95000 },
          { id: '142823291', name: 'Murder Mystery 2', creator: 'Nikilis', playing: 110000 },
          { id: '920587237', name: 'Adopt Me!', creator: 'Uplift Games', playing: 120000 },
        ];
        for (const f of fallback) {
          items.push({
            ...f,
            image: `https://www.roblox.com/asset-thumbnail/image?assetId=${f.id}&width=420&height=236&format=png`,
            price: 'Free',
            storeUrl: `https://www.roblox.com/games/${f.id}`,
            launchUrl: `roblox://placeId=${f.id}`,
            platform: 'roblox',
          });
        }
      }
      const payload = { ok: true, items };
      global.__gameHubCache.set(cacheKey, { ts: Date.now(), data: payload });
      return sendJson(res, 200, payload);
    }

    if (pathname === '/api/games/epic' && method === 'GET') {
      const q = String(parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
      const cacheKey = `epic:${q}`;
      if (!global.__gameHubCache) global.__gameHubCache = new Map();
      const cached = global.__gameHubCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
        return sendJson(res, 200, cached.data);
      }
      const items = [];
      try {
        const resp = await fetch(
          'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=US&allowCountries=US',
          { signal: AbortSignal.timeout(7000) }
        );
        const data = await resp.json().catch(() => ({}));
        const elements = data?.data?.Catalog?.searchStore?.elements || [];
        for (const el of elements) {
          const title = String(el.title || '');
          if (q && !title.toLowerCase().includes(q)) continue;
          const slug = el.catalogNs?.mappings?.[0]?.pageSlug || el.productSlug || el.urlSlug || '';
          const img =
            (el.keyImages || []).find((k) => k.type === 'OfferImageWide' || k.type === 'Thumbnail')?.url ||
            el.keyImages?.[0]?.url ||
            '';
          const discPrice = el.price?.totalPrice?.discountPrice;
          items.push({
            id: String(el.id || title),
            name: title,
            image: img,
            price: discPrice === 0 ? 'Free' : el.price?.totalPrice?.fmtPrice?.discountPrice || 'Store',
            storeUrl: slug ? `https://store.epicgames.com/en-US/p/${slug}` : 'https://store.epicgames.com',
            launchUrl: slug ? `com.epicgames.launcher://store/p/${slug}` : 'com.epicgames.launcher://store',
            platform: 'epic',
          });
          if (items.length >= 24) break;
        }
      } catch {
        // Ignore Epic API errors
      }
      const payload = { ok: true, items };
      global.__gameHubCache.set(cacheKey, { ts: Date.now(), data: payload });
      return sendJson(res, 200, payload);
    }

    // Food Discovery & Delivery App Links (DoorDash, Uber Eats, Grubhub)
    if (pathname === '/api/food/search' && method === 'GET') {
      const q = String(parsedUrl.searchParams.get('q') || '').trim() || 'restaurant';
      const location = String(parsedUrl.searchParams.get('location') || '').trim();
      const cacheKey = `food:${q.toLowerCase()}:${location.toLowerCase()}`;
      if (!global.__foodHubCache) global.__foodHubCache = new Map();
      const cached = global.__foodHubCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < 10 * 60 * 1000) {
        return sendJson(res, 200, cached.data);
      }
      const items = [];
      const mkLinks = (name) => {
        const term = encodeURIComponent(location ? `${name} ${location}` : name);
        return {
          doordashUrl: `https://www.doordash.com/search/store/${term}/`,
          ubereatsUrl: `https://www.ubereats.com/search?q=${term}`,
          grubhubUrl: `https://www.grubhub.com/search?queryText=${term}`,
        };
      };
      try {
        const searchStr = location ? `${q} restaurant ${location}` : `${q} restaurant`;
        const resp = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(searchStr)}&limit=12&addressdetails=1`,
          {
            headers: { 'User-Agent': 'ProtutechChat/1.0' },
            signal: AbortSignal.timeout(5000),
          }
        );
        const data = await resp.json().catch(() => []);
        if (Array.isArray(data)) {
          for (const place of data) {
            const name = String(place.name || (place.display_name || '').split(',')[0] || '').trim();
            if (!name) continue;
            items.push({
              id: String(place.place_id || name),
              name,
              address: String(place.display_name || '').split(',').slice(1, 3).join(',').trim(),
              cuisine: q,
              ...mkLinks(name),
            });
          }
        }
      } catch {
        // Fallback below
      }
      if (items.length === 0) {
        const fallback = [
          { name: `${q === 'restaurant' ? 'Chipotle Mexican Grill' : `${q} Spot`}`, address: location || 'Nearby' },
          { name: 'Shake Shack', address: location || 'Nearby' },
          { name: 'Chick-fil-A', address: location || 'Nearby' },
          { name: 'Panda Express', address: location || 'Nearby' },
          { name: 'Wingstop', address: location || 'Nearby' },
          { name: 'Sweetgreen', address: location || 'Nearby' },
        ];
        for (const f of fallback) {
          items.push({ id: f.name, name: f.name, address: f.address, cuisine: q, ...mkLinks(f.name) });
        }
      }
      const payload = { ok: true, items };
      global.__foodHubCache.set(cacheKey, { ts: Date.now(), data: payload });
      return sendJson(res, 200, payload);
    }

    // Probe ProtuSound (SoulSync) / Jellyfin custom music server health
    if (pathname === '/api/music/protusound/status' && method === 'GET') {
      const rawBase = String(parsedUrl.searchParams.get('baseUrl') || 'http://localhost:8008').trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(rawBase)) {
        return sendJson(res, 200, { ok: true, reachable: false, status: 0, baseUrl: rawBase });
      }
      try {
        const resp = await fetch(`${rawBase}/`, { signal: AbortSignal.timeout(2500) });
        return sendJson(res, 200, { ok: true, reachable: resp.ok || resp.status < 500, status: resp.status, baseUrl: rawBase });
      } catch {
        return sendJson(res, 200, { ok: true, reachable: false, status: 0, baseUrl: rawBase });
      }
    }

    // Fetch OpenGraph / Twitter / screenshot preview metadata for a URL
    if (pathname === '/api/link-preview' && method === 'GET') {
      const targetUrl = String(parsedUrl.searchParams.get('url') || '').trim();
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        return sendJson(res, 400, { error: 'Invalid URL' });
      }
      let urlObj;
      try {
        urlObj = new URL(targetUrl);
      } catch {
        return sendJson(res, 400, { error: 'Malformed URL' });
      }
      const host = urlObj.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        host.endsWith('.local')
      ) {
        return sendJson(res, 403, { error: 'Private addresses are not allowed' });
      }

      if (!global.__linkPreviewCache) global.__linkPreviewCache = new Map();
      const cached = global.__linkPreviewCache.get(targetUrl);
      if (cached && Date.now() - cached.ts < 30 * 60 * 1000) {
        return sendJson(res, 200, cached.data);
      }

      const screenshotUrl = `https://image.thum.io/get/width/640/crop/360/noanimate/${targetUrl}`;
      const result = {
        url: targetUrl,
        domain: host.replace(/^www\./, ''),
        title: host.replace(/^www\./, ''),
        description: '',
        image: '',
        screenshot: screenshotUrl,
        favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`,
      };

      // Special-case YouTube for crisp thumbnails
      const ytMatch = targetUrl.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
      if (ytMatch) {
        result.image = `https://i.ytimg.com/vi/${ytMatch[1]}/hqdefault.jpg`;
      }

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const resp = await fetch(targetUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; DiscordCloneBot/1.0)',
            Accept: 'text/html,application/xhtml+xml',
          },
          redirect: 'follow',
        });
        clearTimeout(timer);

        const contentType = resp.headers.get('content-type') || '';
        if (contentType.startsWith('image/')) {
          result.image = targetUrl;
          result.title = urlObj.pathname.split('/').pop() || result.domain;
        } else if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
          const html = (await resp.text()).slice(0, 100000);
          const pickMeta = (prop) => {
            const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i');
            const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i');
            const m = html.match(re1) || html.match(re2);
            return m ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() : '';
          };
          const titleTag = html.match(/<title[^>]*>([^<]+)<\/title>/i);
          const ogTitle = pickMeta('og:title') || pickMeta('twitter:title') || (titleTag ? titleTag[1].trim() : '');
          const ogDesc = pickMeta('og:description') || pickMeta('twitter:description') || pickMeta('description');
          let ogImg = pickMeta('og:image') || pickMeta('twitter:image') || '';
          if (ogImg && !/^https?:\/\//i.test(ogImg)) {
            try {
              ogImg = new URL(ogImg, targetUrl).toString();
            } catch {
              ogImg = '';
            }
          }
          if (ogTitle) result.title = ogTitle;
          if (ogDesc) result.description = ogDesc;
          if (ogImg && !result.image) result.image = ogImg;
        }
      } catch {
        // Fallback to screenshotUrl + domain
      }

      global.__linkPreviewCache.set(targetUrl, { ts: Date.now(), data: result });
      if (global.__linkPreviewCache.size > 300) {
        const firstKey = global.__linkPreviewCache.keys().next().value;
        global.__linkPreviewCache.delete(firstKey);
      }
      return sendJson(res, 200, result);
    }

    // On-demand guild member list (normalized storage, zero duplication across channels)
    const guildMembersMatch = pathname.match(/^\/api\/guilds\/([^/]+)\/members$/);
    if (guildMembersMatch && method === 'GET') {
      const rawGuildId = decodeURIComponent(guildMembersMatch[1]);
      const localGuild = (db.guilds || []).find(
        (g) => g.id === rawGuildId || g.discordGuildId === rawGuildId || g.id === `dc_guild_${rawGuildId}`
      );
      const discordGuildId = localGuild?.discordGuildId || rawGuildId.replace(/^dc_guild_/, '');
      let members =
        (db.guildMembers && Array.isArray(db.guildMembers[String(discordGuildId)])
          ? db.guildMembers[String(discordGuildId)]
          : null) || [];
      if (members.length === 0) {
        const seen = new Map();
        for (const r of db.rooms || []) {
          if (r.guildId === (localGuild?.id || rawGuildId) || r.discordGuildId === discordGuildId) {
            for (const m of r.members || []) {
              if (m?.userId && !seen.has(m.userId)) seen.set(m.userId, m);
            }
          }
        }
        members = Array.from(seen.values());
      }
      if (members.length === 0 && db.users['@andrex:local.protutech']) {
        members = [db.users['@andrex:local.protutech']];
      }

      // Deduplicate self (@andrex:local.protutech + @dc_<ownDiscordId>:discord.bridge) and repeated IDs
      const ownDcId = String(discordBridge.getStatus?.().user?.id || db.settings?.discordUserId || '');
      const localSelf = db.users['@andrex:local.protutech'];
      const deduped = [];
      const seenKeys = new Set();
      let mergedSelf = null;
      for (const m of members) {
        if (!m) continue;
        const isSelf =
          m.userId === '@andrex:local.protutech' ||
          (ownDcId && (String(m.discordId || '') === ownDcId || m.userId === `@dc_${ownDcId}:discord.bridge`));
        if (isSelf) {
          if (!mergedSelf) {
            mergedSelf = { ...m };
          } else {
            mergedSelf = {
              ...mergedSelf,
              ...m,
              roleName: m.roleName || mergedSelf.roleName,
              roleColor: m.roleColor || mergedSelf.roleColor,
              rolePosition: Math.max(Number(m.rolePosition || 0), Number(mergedSelf.rolePosition || 0)),
              isOwner: Boolean(m.isOwner || mergedSelf.isOwner),
              discordId: m.discordId || mergedSelf.discordId || ownDcId || undefined,
              presence: localSelf?.presence || m.presence || mergedSelf.presence || 'online',
            };
          }
          continue;
        }
        const key = m.discordId ? `dc:${m.discordId}` : `uid:${m.userId}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        deduped.push(m);
      }
      if (mergedSelf) {
        deduped.unshift(mergedSelf);
      }
      members = deduped.map((m) => {
        if (!m?.discordId || typeof discordBridge.getFriendPresence !== 'function') return m;
        const fp = discordBridge.getFriendPresence(String(m.discordId));
        if (!fp) return m;
        return {
          ...m,
          presence: fp.presence || m.presence,
          platform: fp.platform || m.platform,
          platforms: Array.isArray(fp.platforms) ? fp.platforms : m.platforms || [],
          statusMsg: fp.statusMsg !== undefined ? fp.statusMsg : m.statusMsg,
          activityName: fp.activity?.name || m.activityName || '',
          activityType: fp.activity?.type ?? m.activityType ?? 0,
          activityDetails: fp.activity
            ? [fp.activity.details, fp.activity.state].filter(Boolean).join(' — ')
            : m.activityDetails || '',
        };
      });

      sendJson(res, 200, { ok: true, guildId: localGuild?.id || rawGuildId, members });
      return;
    }

    // Return all cloned custom Discord server emojis (1:1 bridge)
    if (pathname === '/api/discord/emojis' && method === 'GET') {
      const emojiMap = db.discordEmojis && typeof db.discordEmojis === 'object' ? db.discordEmojis : {};
      const groups = Object.values(emojiMap).filter(
        (grp) => grp && Array.isArray(grp.emojis) && grp.emojis.length > 0
      );
      const emojis = [];
      for (const grp of groups) {
        for (const e of grp.emojis) {
          emojis.push({
            id: e.id,
            name: e.name,
            animated: Boolean(e.animated),
            guildName: grp.guildName || 'Discord Server',
            guildIcon: grp.guildIcon,
            url: e.url,
            token: e.token || `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`,
          });
        }
      }
      sendJson(res, 200, { ok: true, emojis, groups });
      return;
    }

    if (pathname === '/api/discord/typing' && method === 'POST') {
      const body = await readJsonBody(req);
      const targetRoom = db.rooms.find((r) => r.id === body.roomId);
      const activeDcToken = discordToken || discordBridge.getToken();
      if (targetRoom?.discordChannelId && activeDcToken) {
        await discordBridge.api(
          `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/typing`,
          { method: 'POST', token: activeDcToken }
        );
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/discord/voice/join' && method === 'POST') {
      const body = await readJsonBody(req);
      const guildId = body.guildId || null;
      const channelId = body.channelId || null;
      const sent = discordBridge.sendVoiceStateUpdate(
        guildId,
        channelId,
        Boolean(body.selfMute),
        Boolean(body.selfDeaf)
      );
      sendJson(res, 200, {
        ok: true,
        gatewaySent: sent,
        discordUrl: guildId && channelId
          ? `https://discord.com/channels/${encodeURIComponent(guildId)}/${encodeURIComponent(channelId)}`
          : 'https://discord.com/channels/@me',
        participants: channelId ? discordBridge.getVoiceStatesForChannel(channelId) : [],
      });
      return;
    }

    // Clone 100% of custom emojis across ALL Discord guilds (including animated & Nitro)
    if (pathname === '/api/discord/emojis/sync-all' && method === 'POST') {
      const result =
        typeof discordBridge.syncAllGuildEmojis === 'function'
          ? await discordBridge.syncAllGuildEmojis()
          : { ok: false, guildCount: 0, emojiCount: 0 };
      sendJson(res, 200, result);
      return;
    }

    // Directly join a Discord server invite or channel URL
    if (pathname === '/api/discord/join' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawInput = String(body.input || '').trim();
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken) {
        sendJson(res, 400, { ok: false, error: 'Discord is not connected.' });
        return;
      }
      if (!rawInput) {
        sendJson(res, 400, { ok: false, error: 'Invite or channel link is required.' });
        return;
      }

      const chanMatch = rawInput.match(/discord\.com\/channels\/(\d+)\/(\d+)/i);
      if (chanMatch) {
        const guildId = chanMatch[1];
        const channelId = chanMatch[2];
        const chRes = await discordBridge.api(`/guilds/${encodeURIComponent(guildId)}/channels`, {
          token: activeDcToken,
        });
        if (chRes.ok && Array.isArray(chRes.data)) {
          discordBridge.upsertDiscordGuildFromGateway({ id: guildId, channels: chRes.data });
        } else {
          const singleRes = await discordBridge.api(`/channels/${encodeURIComponent(channelId)}`, {
            token: activeDcToken,
          });
          if (singleRes.ok && singleRes.data?.id) {
            discordBridge.upsertDiscordGuildFromGateway({ id: guildId, channels: [singleRes.data] });
          }
        }
        if (typeof discordBridge.syncGuildMembers === 'function') {
          void discordBridge.syncGuildMembers(guildId, channelId);
        }
        store.save();
        broadcastEvent('rooms_updated', { source: 'direct_channel_join', guildId, channelId });
        sendJson(res, 200, {
          ok: true,
          guildId: `dc_guild_${guildId}`,
          roomId: `!dc_${channelId}:discord.bridge`,
        });
        return;
      }

      const inviteMatch = rawInput.match(/(?:discord\.gg\/|discord\.com\/invite\/)([a-zA-Z0-9-]+)/i);
      const inviteCode = (inviteMatch ? inviteMatch[1] : rawInput).replace(/[^a-zA-Z0-9-]/g, '');
      if (!inviteCode) {
        sendJson(res, 400, { ok: false, error: 'Invalid Discord invite code or URL.' });
        return;
      }
      const invRes = await discordBridge.api(`/invites/${encodeURIComponent(inviteCode)}`, {
        method: 'POST',
        token: activeDcToken,
        body: {},
      });
      if (!invRes.ok || !invRes.data?.guild?.id) {
        sendJson(res, 400, {
          ok: false,
          error: invRes.data?.message || `Failed to join invite (${invRes.status})`,
        });
        return;
      }
      const joinedGuild = invRes.data.guild;
      const gId = String(joinedGuild.id);
      const chRes = await discordBridge.api(`/guilds/${encodeURIComponent(gId)}/channels`, {
        token: activeDcToken,
      });
      discordBridge.upsertDiscordGuildFromGateway({
        ...joinedGuild,
        channels: chRes.ok && Array.isArray(chRes.data) ? chRes.data : [],
      });
      if (typeof discordBridge.syncGuildMembers === 'function') {
        void discordBridge.syncGuildMembers(gId, invRes.data.channel?.id || chRes.data?.[0]?.id);
      }
      store.save();
      broadcastEvent('rooms_updated', { source: 'direct_invite_join', guildId: gId });
      const targetChannelId = invRes.data.channel?.id || chRes.data?.[0]?.id;
      sendJson(res, 200, {
        ok: true,
        guildId: `dc_guild_${gId}`,
        roomId: targetChannelId ? `!dc_${targetChannelId}:discord.bridge` : null,
      });
      return;
    }

    // Ring a user to join a server / channel (SSE + optional Discord DM ping)
    if (pathname === '/api/servers/ring' && method === 'POST') {
      const body = await readJsonBody(req);
      const targetUserId = String(body.targetUserId || '').trim();
      const targetDisplayName = String(body.targetDisplayName || 'User').trim();
      const guildId = String(body.guildId || '').trim();
      const guildName = String(body.guildName || 'Server').trim();
      const channelId = String(body.channelId || '').trim();
      const channelName = String(body.channelName || 'general').trim();
      const fromUserId = String(body.fromUserId || '').trim();
      const fromDisplayName = String(body.fromDisplayName || 'Someone').trim();
      const isVoice = Boolean(body.isVoice);

      const ringEvent = {
        id: `ring_${Date.now()}`,
        fromUserId,
        fromDisplayName,
        targetUserId,
        targetDisplayName,
        guildId,
        guildName,
        channelId,
        channelName,
        isVoice,
        timestamp: Date.now(),
      };
      broadcastEvent('server_ring', ringEvent);

      let discordNotified = false;
      const activeDcToken = discordToken || discordBridge.getToken();
      let targetDiscordId = String(body.targetDiscordId || '').trim();
      if (!targetDiscordId && targetUserId) {
        const m = targetUserId.match(/^@dc_(\d+):/);
        if (m) targetDiscordId = m[1];
      }
      if (activeDcToken && targetDiscordId) {
        try {
          const targetRoom = db.rooms.find((r) => r.id === channelId || r.discordChannelId === channelId);
          let inviteUrl = '';
          if (targetRoom?.discordChannelId) {
            const invRes = await discordBridge.api(
              `/channels/${encodeURIComponent(targetRoom.discordChannelId)}/invites`,
              { method: 'POST', token: activeDcToken, body: { max_age: 86400 } }
            );
            if (invRes.ok && invRes.data?.code) {
              inviteUrl = `https://discord.gg/${invRes.data.code}`;
            } else if (targetRoom.discordGuildId) {
              inviteUrl = `https://discord.com/channels/${targetRoom.discordGuildId}/${targetRoom.discordChannelId}`;
            }
          }
          const dmRes = await discordBridge.api('/users/@me/channels', {
            method: 'POST',
            token: activeDcToken,
            body: { recipient_id: targetDiscordId },
          });
          if (dmRes.ok && dmRes.data?.id) {
            const msgRes = await discordBridge.api(`/channels/${encodeURIComponent(dmRes.data.id)}/messages`, {
              method: 'POST',
              token: activeDcToken,
              body: {
                content: `📞 **${fromDisplayName}** is ringing you to join **${guildName}** (${isVoice ? '🔊' : '#'} ${channelName})!${inviteUrl ? `\n${inviteUrl}` : ''}`,
              },
            });
            discordNotified = Boolean(msgRes.ok);
          }
        } catch {
          // Ignore Discord DM ring errors
        }
      }

      sendJson(res, 200, { ok: true, ring: ringEvent, discordNotified });
      return;
    }

    if (pathname === '/api/discord/voice/leave' && method === 'POST') {
      const body = await readJsonBody(req);
      const sent = discordBridge.sendVoiceStateUpdate(body.guildId || null, null, false, false);
      sendJson(res, 200, { ok: true, gatewaySent: sent });
      return;
    }

    if (pathname === '/api/gifs/search' && method === 'GET') {
      const q = String(parsedUrl.searchParams.get('q') || '').trim();
      const qLower = q.toLowerCase();
      const activeDcToken = discordToken || discordBridge.getToken();

      // 1. Try Discord live Tenor GIF API if connected
      if (activeDcToken) {
        try {
          const ep = q
            ? `/gifs/search?q=${encodeURIComponent(q)}&media_format=gif&provider=tenor&locale=en-US`
            : '/gifs/trending?media_format=gif&provider=tenor&locale=en-US';
          const dcGifs = await discordBridge.api(ep, { token: activeDcToken });
          if (dcGifs.ok && Array.isArray(dcGifs.data) && dcGifs.data.length > 0) {
            const gifs = dcGifs.data.slice(0, 24).map((g, idx) => ({
              id: String(g.id || `dc_gif_${idx}`),
              title: String(g.title || q || 'GIF'),
              url: String(g.url || g.gif_src || g.src || ''),
              previewUrl: String(g.gif_src || g.src || g.url || ''),
            })).filter((g) => g.url);
            if (gifs.length > 0) {
              sendJson(res, 200, { gifs, source: 'discord' });
              return;
            }
          }
        } catch {
          // Fall through to public Tenor
        }
      }

      // 2. Try Tenor public API
      try {
        const tenorUrl = q
          ? `https://g.tenor.com/v1/search?q=${encodeURIComponent(q)}&key=LIVDSRZULELA&limit=24&media_filter=minimal`
          : 'https://g.tenor.com/v1/trending?key=LIVDSRZULELA&limit=24&media_filter=minimal';
        const tRes = await fetch(tenorUrl, { signal: AbortSignal.timeout(4000) });
        if (tRes.ok) {
          const tData = await tRes.json().catch(() => null);
          if (Array.isArray(tData?.results) && tData.results.length > 0) {
            const gifs = tData.results.map((r) => {
              const m = r.media?.[0] || {};
              const fullUrl = m.gif?.url || m.tinygif?.url || r.itemurl || '';
              const previewUrl = m.tinygif?.url || m.gif?.url || fullUrl;
              return {
                id: String(r.id || Math.random()),
                title: String(r.content_description || r.title || q || 'GIF'),
                url: fullUrl,
                previewUrl,
              };
            }).filter((g) => g.url);
            if (gifs.length > 0) {
              sendJson(res, 200, { gifs, source: 'tenor' });
              return;
            }
          }
        }
      } catch {
        // Fall through to curated catalog
      }

      // 3. Offline curated Giphy fallback
      const catalog = [
        { id: 'gif_gg', title: 'GG Victory', tags: ['gg', 'win', 'gaming', 'victory'], url: 'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif' },
        { id: 'gif_hype', title: 'Hype Dance', tags: ['hype', 'dance', 'party', 'excited'], url: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif' },
        { id: 'gif_cat', title: 'Vibing Cat', tags: ['cat', 'vibe', 'music', 'meme'], url: 'https://media.giphy.com/media/GeimqsH0TLDt4tScGw/giphy.gif' },
        { id: 'gif_mindblown', title: 'Mind Blown', tags: ['mind', 'blown', 'wow', 'shock'], url: 'https://media.giphy.com/media/26ufdipQqU2lhNA4g/giphy.gif' },
        { id: 'gif_fire', title: 'This is Fine', tags: ['fire', 'fine', 'dog', 'meme'], url: 'https://media.giphy.com/media/QMHoU66sBXqqLqYvGO/giphy.gif' },
        { id: 'gif_clap', title: 'Slow Clap', tags: ['clap', 'bravo', 'nice', 'good'], url: 'https://media.giphy.com/media/7rj2ZgttvgomY/giphy.gif' },
        { id: 'gif_pog', title: 'Let\'s Go!', tags: ['lets go', 'pog', 'win', 'hype'], url: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif' },
        { id: 'gif_laugh', title: 'LOL Laughing', tags: ['lol', 'lmao', 'laugh', 'funny'], url: 'https://media.giphy.com/media/10JhviFuU2gWD6/giphy.gif' },
        { id: 'gif_salute', title: 'Salute o7', tags: ['salute', 'o7', 'respect'], url: 'https://media.giphy.com/media/l4pMattUYTTM7qpIk/giphy.gif' },
        { id: 'gif_typing', title: 'Fast Typing', tags: ['code', 'typing', 'hacker', 'fast'], url: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif' },
        { id: 'gif_wave', title: 'Hello Wave', tags: ['hi', 'hello', 'wave', 'welcome'], url: 'https://media.giphy.com/media/3og0ISeflb7vrNzy2A/giphy.gif' },
        { id: 'gif_sleep', title: 'AFK Sleep', tags: ['afk', 'sleep', 'tired', 'gn'], url: 'https://media.giphy.com/media/mkhMTALnrYRLnuoe5P/giphy.gif' },
      ];
      const filtered = qLower
        ? catalog.filter((g) => g.title.toLowerCase().includes(qLower) || g.tags.some((t) => t.includes(qLower)))
        : catalog;
      sendJson(res, 200, { gifs: filtered.length > 0 ? filtered : catalog, source: 'fallback' });
      return;
    }

    if (pathname === '/api/discord/guilds' && method === 'GET') {
      if (discordToken) {
        const remote = await fetchDiscordApi('/users/@me/guilds', discordToken);
        if (remote.ok && Array.isArray(remote.data)) {
          const mapped = remote.data.map((g) => ({
            id: String(g.id),
            name: String(g.name || 'Discord Guild'),
            avatar: g.icon || null,
            avatar_url: g.icon
              ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png`
              : null,
            bridged: db.guilds.some((local) => local.discordGuildId === String(g.id)),
          }));
          sendJson(res, 200, { guilds: mapped, source: 'discord_api' });
          return;
        }
      }

      const bridgeRes = await proxyLocalBridgeApi('/api/discord/guilds', 'GET');
      if (bridgeRes.ok && Array.isArray(bridgeRes.data?.guilds) && bridgeRes.data.guilds.length > 0) {
        const bridgeMap = new Map(bridgeRes.data.guilds.map((g) => [String(g.id), g]));
        for (const g of db.discordCatalog.guilds) {
          if (!bridgeMap.has(String(g.id))) bridgeMap.set(String(g.id), g);
        }
        sendJson(res, 200, {
          guilds: Array.from(bridgeMap.values()),
          source: 'proxmox_mautrix_hybrid',
        });
        return;
      }

      sendJson(res, 200, { guilds: db.discordCatalog.guilds, source: 'hybrid_local' });
      return;
    }

    if (pathname === '/api/discord/channels' && method === 'GET') {
      const guildId = parsedUrl.searchParams.get('guild_id') || '';
      if (discordToken && guildId) {
        const remote = await fetchDiscordApi(`/guilds/${encodeURIComponent(guildId)}/channels`, discordToken);
        if (remote.ok && Array.isArray(remote.data)) {
          const cats = new Map();
          for (const ch of remote.data) {
            if (ch.type === 4) cats.set(ch.id, ch.name);
          }
          const mapped = remote.data.map((ch) => ({
            id: String(ch.id),
            name: String(ch.name || 'channel'),
            type: ch.type === 2 || ch.type === 13 ? 'voice' : ch.type === 4 ? 'category' : 'text',
            type_id: Number(ch.type || 0),
            category_id: ch.parent_id || null,
            category_name: ch.parent_id ? cats.get(ch.parent_id) || null : null,
            is_bridged: db.rooms.some((r) => r.discordChannelId === String(ch.id)),
          }));
          sendJson(res, 200, { channels: mapped, source: 'discord_api' });
          return;
        }
      }

      if (guildId) {
        const bridgeRes = await proxyLocalBridgeApi(
          `/api/discord/channels?guild_id=${encodeURIComponent(guildId)}`,
          'GET'
        );
        if (bridgeRes.ok && Array.isArray(bridgeRes.data?.channels) && bridgeRes.data.channels.length > 0) {
          sendJson(res, 200, {
            channels: bridgeRes.data.channels,
            source: 'proxmox_mautrix_hybrid',
          });
          return;
        }
      }

      const channels = db.discordCatalog.channelsByGuild[guildId] || [];
      sendJson(res, 200, { channels, source: 'hybrid_local' });
      return;
    }

    if (pathname === '/api/discord/dms' && method === 'GET') {
      if (discordToken) {
        const remote = await fetchDiscordApi('/users/@me/channels', discordToken);
        if (remote.ok && Array.isArray(remote.data)) {
          const mapped = remote.data.map((ch) => {
            const isGroup = ch.type === 3;
            const recipients = Array.isArray(ch.recipients) ? ch.recipients : [];
            const name =
              ch.name ||
              recipients.map((r) => r.global_name || r.username).filter(Boolean).join(', ') ||
              'Discord DM';
            return {
              id: String(ch.id),
              name,
              type: isGroup ? 'group' : 'dm',
              type_id: Number(ch.type || 1),
              other_user_id: recipients[0]?.id ? String(recipients[0].id) : null,
              is_bridged: db.rooms.some((r) => r.discordChannelId === String(ch.id)),
            };
          });
          sendJson(res, 200, { dms: mapped, source: 'discord_api' });
          return;
        }
      }

      const bridgeRes = await proxyLocalBridgeApi('/api/discord/dms', 'GET');
      if (bridgeRes.ok && Array.isArray(bridgeRes.data?.dms) && bridgeRes.data.dms.length > 0) {
        const dmMap = new Map(bridgeRes.data.dms.map((d) => [String(d.id), d]));
        for (const d of db.discordCatalog.dms) {
          if (!dmMap.has(String(d.id))) dmMap.set(String(d.id), d);
        }
        sendJson(res, 200, {
          dms: Array.from(dmMap.values()),
          source: 'proxmox_mautrix_hybrid',
        });
        return;
      }

      sendJson(res, 200, { dms: db.discordCatalog.dms, source: 'hybrid_local' });
      return;
    }

    if (pathname === '/api/discord/friends' && method === 'GET') {
      const friendMap = new Map();
      const ownDcId = String(discordBridge.getStatus?.().user?.id || db.settings?.discordUserId || '');
      const activeToken = discordToken || discordBridge.getStatus?.().token;
      const livePresences =
        typeof discordBridge.getFriendPresences === 'function' ? discordBridge.getFriendPresences() : {};
      const appFriends = Array.isArray(db.appFriends) ? db.appFriends : [];
      const hasAppAccountForDiscord = (uid, uname) => {
        if (appFriends.some((af) => String(af.discordId || '') === uid || (uname && af.username?.toLowerCase() === uname.toLowerCase()))) {
          return true;
        }
        return Object.values(db.users || {}).some(
          (u) => u && String(u.discordId || '') === uid && !String(u.userId || '').startsWith('@dc_')
        );
      };

      if (activeToken) {
        try {
          const relRes = await fetchDiscordApi('/users/@me/relationships', activeToken);
          if (relRes.ok && Array.isArray(relRes.data)) {
            for (const rel of relRes.data) {
              if (!rel || Number(rel.type) !== 1) continue;
              const u = rel.user || {};
              const uid = String(u.id || rel.id || '');
              if (!uid || uid === ownDcId) continue;
              const avatarUrl = u.avatar
                ? `https://cdn.discordapp.com/avatars/${uid}/${u.avatar}.${String(u.avatar).startsWith('a_') ? 'gif' : 'png'}?size=64`
                : null;
              const lp = livePresences[uid];
              const hasApp = hasAppAccountForDiscord(uid, u.username);
              friendMap.set(uid, {
                id: uid,
                username: String(u.username || ''),
                displayName: String(rel.nickname || u.global_name || u.username || uid),
                avatarUrl,
                presence: lp?.presence || 'offline',
                playingGame: lp?.activity?.name || '',
                hasProtutechApp: hasApp,
                friendTypes: hasApp ? ['discord', 'app'] : ['discord'],
              });
            }
          }
        } catch {
          // Fallback to local DM contacts
        }
      }
      for (const r of db.rooms || []) {
        if (!r.isDirect || r.isGroupChat) continue;
        for (const m of r.members || []) {
          const uid = String(m?.discordId || '');
          if (!uid || uid === ownDcId) continue;
          const lp = livePresences[uid];
          const hasApp = hasAppAccountForDiscord(uid, m.username);
          if (!friendMap.has(uid)) {
            friendMap.set(uid, {
              id: uid,
              username: String(m.username || ''),
              displayName: String(m.displayName || m.username || r.name || uid),
              avatarUrl: m.avatarUrl || null,
              presence: lp?.presence || m.presence || 'offline',
              playingGame: lp?.activity?.name || '',
              hasProtutechApp: hasApp,
              friendTypes: hasApp ? ['discord', 'app'] : ['discord'],
            });
          } else {
            const existing = friendMap.get(uid);
            if (lp?.presence || (m.presence && m.presence !== 'offline')) {
              existing.presence = lp?.presence || m.presence;
            }
            if (hasApp) {
              existing.hasProtutechApp = true;
              existing.friendTypes = ['discord', 'app'];
            }
          }
        }
      }
      sendJson(res, 200, {
        ok: true,
        connected: Boolean(activeToken),
        friends: Array.from(friendMap.values()),
      });
      return;
    }

    if (pathname === '/api/discord/group-dm' && method === 'POST') {
      const body = await readJsonBody(req);
      const cleanName = String(body.name || '').trim();
      const cleanTopic = String(body.topic || '').trim();
      const createOnDiscord = body.createOnDiscord !== false;
      const ownDcId = String(discordBridge.getStatus?.().user?.id || db.settings?.discordUserId || '');
      const rawIds = Array.isArray(body.recipientIds) ? body.recipientIds : [];
      const recipientIds = Array.from(
        new Set(
          rawIds
            .map((id) => String(id || '').trim())
            .filter((id) => /^\d{15,22}$/.test(id) && id !== ownDcId)
        )
      ).slice(0, 25);

      const activeToken = discordToken || discordBridge.getStatus?.().token;
      if (createOnDiscord && activeToken) {
        if (recipientIds.length === 0) {
          sendJson(res, 400, {
            ok: false,
            error: 'Select at least 1 Discord friend to create a Discord Group Chat (or uncheck "Also create on Discord").',
          });
          return;
        }
        const createRes = await fetchDiscordApi('/users/@me/channels', activeToken, {
          method: 'POST',
          body: { recipients: recipientIds },
        });
        if (!createRes.ok || !createRes.data?.id) {
          sendJson(res, createRes.status || 400, {
            ok: false,
            error:
              createRes.data?.message ||
              'Discord rejected Group DM creation (recipients must be your Discord friends).',
          });
          return;
        }
        let dcCh = createRes.data;
        if (cleanName && Number(dcCh.type) === 3) {
          const patchRes = await fetchDiscordApi(`/channels/${dcCh.id}`, activeToken, {
            method: 'PATCH',
            body: { name: cleanName.slice(0, 100) },
          });
          if (patchRes.ok && patchRes.data?.id) {
            dcCh = patchRes.data;
          }
        }
        const channelIdStr = String(dcCh.id);
        const roomId = `!disc_${channelIdStr}:local.protutech`;
        const recipients = Array.isArray(dcCh.recipients) ? dcCh.recipients : [];
        const mappedRecipients = recipients.map((u) => {
          const uid = String(u.id);
          return {
            userId: `@dc_${uid}:discord.bridge`,
            discordId: uid,
            username: String(u.username || ''),
            displayName: String(u.global_name || u.username || `User ${uid.slice(-4)}`),
            avatarUrl: u.avatar
              ? `https://cdn.discordapp.com/avatars/${uid}/${u.avatar}.${String(u.avatar).startsWith('a_') ? 'gif' : 'png'}?size=64`
              : undefined,
            presence: 'online',
          };
        });
        const fallbackName =
          cleanName ||
          dcCh.name ||
          mappedRecipients.map((m) => m.displayName).filter(Boolean).join(', ') ||
          'Discord Group';
        const isGroup = Number(dcCh.type) === 3 || recipientIds.length >= 2;
        let room = db.rooms.find(
          (r) => r.discordChannelId === channelIdStr || r.id === roomId
        );
        if (!room) {
          room = {
            id: roomId,
            name: fallbackName,
            topic: cleanTopic || 'Synced Discord Group Chat',
            isDirect: !isGroup,
            isGroupChat: isGroup,
            isVoice: false,
            isSynced: true,
            syncSource: 'discord',
            serverKind: 'discord',
            discordChannelId: channelIdStr,
            members: [db.users['@andrex:local.protutech'], ...mappedRecipients].filter(Boolean),
            unreadCount: 0,
            lastMessageTimestamp: Date.now(),
          };
          db.rooms.push(room);
          if (!db.messages[roomId]) db.messages[roomId] = [];
        } else {
          room.name = fallbackName;
          if (cleanTopic) room.topic = cleanTopic;
          room.isGroupChat = isGroup;
          room.isDirect = !isGroup;
          room.members = [db.users['@andrex:local.protutech'], ...mappedRecipients].filter(Boolean);
          room.lastMessageTimestamp = Date.now();
        }
        store.save();
        broadcastEvent('rooms_updated', { room });
        sendJson(res, 201, {
          ok: true,
          room,
          discordCreated: true,
          discordChannelId: channelIdStr,
          discordType: dcCh.type,
        });
        return;
      }

      const roomId = `!room_${Date.now()}_${crypto.randomBytes(3).toString('hex')}:local.protutech`;
      const room = {
        id: roomId,
        name: cleanName || 'New Group Chat',
        topic: cleanTopic,
        isDirect: false,
        isGroupChat: true,
        isVoice: false,
        isSynced: false,
        syncSource: 'matrix',
        serverKind: 'proprietary',
        members: [db.users['@andrex:local.protutech']].filter(Boolean),
        unreadCount: 0,
        lastMessageTimestamp: Date.now(),
      };
      db.rooms.push(room);
      db.messages[roomId] = [];
      store.save();
      broadcastEvent('rooms_updated', { room });
      sendJson(res, 201, { ok: true, room, discordCreated: false });
      return;
    }

    if (pathname === '/api/discord/bridge' && method === 'POST') {
      const body = await readJsonBody(req);
      const bridgeRes = await proxyLocalBridgeApi('/api/discord/bridge', 'POST', body);
      const bridgeType = body.type || 'server';
      const bridgedItems = Array.isArray(bridgeRes.data?.bridged_items)
        ? [...bridgeRes.data.bridged_items]
        : [];

      if (bridgeType === 'dm' || bridgeType === 'group') {
        const targetId = String(body.target_id || body.channel_ids?.[0] || `dm_${Date.now()}`);
        const catalogDm = db.discordCatalog.dms.find((d) => d.id === targetId);
        const existing = db.rooms.find(
          (r) => r.discordChannelId === targetId || (catalogDm?.mxid && r.id === catalogDm.mxid)
        );
        if (!existing) {
          const roomId = `!disc_${targetId}:local.protutech`;
          const newRoom = {
            id: roomId,
            name: catalogDm?.name || `Discord ${bridgeType === 'group' ? 'Group' : 'DM'}`,
            topic: 'Bridged Discord Conversation',
            isDirect: bridgeType === 'dm',
            isGroupChat: bridgeType === 'group',
            isVoice: false,
            isSynced: true,
            syncSource: 'discord',
            serverKind: 'discord',
            discordChannelId: targetId,
            members: [db.users['@andrex:local.protutech']].filter(Boolean),
            unreadCount: 0,
            lastMessageTimestamp: Date.now(),
          };
          db.rooms.push(newRoom);
          db.messages[roomId] = [
            {
              id: `msg_bridge_${Date.now()}`,
              roomId,
              sender: '@protutech_bot:local.protutech',
              senderName: 'Discord Hybrid Bridge',
              body: `Connected ${newRoom.name} via Protutech Hybrid Bridge.`,
              timestamp: Date.now(),
              source: 'discord',
            },
          ];
          if (catalogDm) {
            catalogDm.is_bridged = true;
            catalogDm.mxid = roomId;
          }
          bridgedItems.push(roomId);
        } else {
          bridgedItems.push(existing.id);
        }
        store.save();
        broadcastEvent('rooms_updated', { bridged_items: bridgedItems });
        sendJson(res, 200, { status: 'ok', bridged_items: bridgedItems });
        return;
      }

      const guildId = String(body.guild_id || '987654321098765432');
      let guildInfo = db.discordCatalog.guilds.find((g) => g.id === guildId);
      let channelList = db.discordCatalog.channelsByGuild[guildId] || [];

      if (discordToken) {
        const [gRemote, cRemote] = await Promise.all([
          fetchDiscordApi(`/guilds/${encodeURIComponent(guildId)}`, discordToken),
          fetchDiscordApi(`/guilds/${encodeURIComponent(guildId)}/channels`, discordToken),
        ]);
        if (gRemote.ok && gRemote.data) {
          guildInfo = {
            id: String(gRemote.data.id),
            name: String(gRemote.data.name || 'Discord Server'),
            avatar_url: gRemote.data.icon
              ? `https://cdn.discordapp.com/icons/${gRemote.data.id}/${gRemote.data.icon}.png`
              : null,
            bridged: true,
          };
        }
        if (cRemote.ok && Array.isArray(cRemote.data)) {
          channelList = cRemote.data
            .filter((c) => c.type !== 4)
            .map((c) => ({
              id: String(c.id),
              name: String(c.name || 'channel'),
              type: c.type === 2 || c.type === 13 ? 'voice' : 'text',
              type_id: Number(c.type || 0),
              is_bridged: true,
            }));
        }
      }

      const localGuildId = `guild_dc_${guildId}`;
      let localGuild = db.guilds.find(
        (g) => g.id === localGuildId || g.discordGuildId === guildId
      );
      if (!localGuild) {
        localGuild = {
          id: localGuildId,
          name: guildInfo?.name || `Discord Guild ${guildId.slice(-4)}`,
          iconUrl: guildInfo?.avatar_url || undefined,
          hasVoice: true,
          isAlwaysSynced: true,
          isProprietary: false,
          serverKind: 'discord',
          discordGuildId: guildId,
        };
        db.guilds.push(localGuild);
      }

      const selectedIds = Array.isArray(body.channel_ids) ? body.channel_ids.map(String) : [];
      const toBridge =
        body.entire === false && selectedIds.length > 0
          ? channelList.filter((c) => selectedIds.includes(c.id) && c.type !== 'category')
          : channelList.filter((c) => c.type !== 'category');

      for (const ch of toBridge) {
        const exists = db.rooms.find((r) => r.discordChannelId === ch.id);
        if (!exists) {
          const roomId = `!dc_${guildId}_${ch.id}:local.protutech`;
          db.rooms.push({
            id: roomId,
            name: ch.name,
            topic: `Bridged from Discord (${localGuild.name})`,
            isDirect: false,
            isGroupChat: false,
            isVoice: ch.type === 'voice',
            guildId: localGuild.id,
            guildName: localGuild.name,
            isSynced: true,
            syncSource: 'discord',
            serverKind: 'discord',
            discordGuildId: guildId,
            discordChannelId: ch.id,
            members: [db.users['@andrex:local.protutech']].filter(Boolean),
            unreadCount: 0,
            lastMessageTimestamp: Date.now(),
          });
          db.messages[roomId] = [];
          ch.is_bridged = true;
          ch.mxid = roomId;
          bridgedItems.push(roomId);
        } else {
          bridgedItems.push(exists.id);
        }
      }

      if (guildInfo) guildInfo.bridged = true;
      store.save();
      broadcastEvent('rooms_updated', { guildId: localGuild.id, bridged_items: bridgedItems });
      sendJson(res, 200, {
        status: 'ok',
        bridged_items: bridgedItems,
        guild: localGuild,
        discordForwarded: Boolean(discordToken),
      });
      return;
    }

    if (pathname === '/api/discord/create-local-room' && method === 'POST') {
      const body = await readJsonBody(req);
      const bridgeRes = await proxyLocalBridgeApi('/api/discord/create-local-room', 'POST', body);
      const roomId =
        bridgeRes.data?.room_id ||
        `!local_${Date.now()}_${crypto.randomBytes(3).toString('hex')}:local.protutech`;
      const newRoom = {
        id: roomId,
        name: String(body.name || 'new-chat'),
        topic: String(body.topic || ''),
        isDirect: Boolean(body.is_direct),
        isGroupChat: Boolean(body.is_group),
        isVoice: false,
        isSynced: false,
        syncSource: 'matrix',
        serverKind: 'proprietary',
        members: [db.users['@andrex:local.protutech']].filter(Boolean),
        unreadCount: 0,
        lastMessageTimestamp: Date.now(),
      };
      db.rooms.push(newRoom);
      db.messages[roomId] = [];
      store.save();
      broadcastEvent('rooms_updated', { room: newRoom });
      sendJson(res, 200, { status: 'ok', room_id: roomId, room: newRoom });
      return;
    }

    if (pathname === '/api/discord/quests' && method === 'GET') {
      let liveQuests = [];
      const activeDcToken = discordToken || discordBridge.getToken();
      if (activeDcToken) {
        try {
          const qRes = await discordBridge.api('/quests/@me', { token: activeDcToken });
          if (qRes.ok && qRes.data) {
            const rawQuests = Array.isArray(qRes.data.quests) ? qRes.data.quests : Array.isArray(qRes.data) ? qRes.data : [];
            liveQuests = rawQuests.map((q) => {
              const cfg = q.config || {};
              const userStatus = q.user_status || {};
              const tasks = cfg.task_config_v2?.tasks || cfg.task_config?.tasks || {};
              const firstTask = Object.values(tasks)[0] || {};
              const targetSec = Number(firstTask.target || 900);
              const curSec = Number(userStatus.progress?.[firstTask.type]?.value || 0);
              const rewards = Array.isArray(cfg.rewards_config?.rewards) ? cfg.rewards_config.rewards : [];
              const orbReward = rewards.find((r) => r.type === 4 || /orb/i.test(String(r.messages?.name || '')));
              return {
                id: String(q.id),
                title: String(cfg.messages?.quest_name || cfg.application?.name || 'Discord Quest'),
                game: String(cfg.application?.name || 'Discord'),
                reward: String(orbReward?.messages?.name || rewards[0]?.messages?.name || 'Discord Orbs'),
                isOrbs: Boolean(orbReward),
                enrolled: Boolean(userStatus.enrolled_at),
                completed: Boolean(userStatus.completed_at),
                claimed: Boolean(userStatus.claimed_at),
                targetSeconds: targetSec,
                progressSeconds: curSec,
                progressPct: targetSec > 0 ? Math.min(100, Math.round((curSec / targetSec) * 100)) : 0,
                kind: Object.keys(tasks)[0] || 'PLAY_ON_DESKTOP',
                source: 'discord',
              };
            });
          }
        } catch {
          // Fallback to local quests
        }
      }
      sendJson(res, 200, { ok: true, quests: [...liveQuests, ...db.quests], liveCount: liveQuests.length });
      return;
    }

    if (pathname === '/api/discord/quests/progress' && method === 'POST') {
      const body = await readJsonBody(req);
      const questId = String(body.questId || body.id || '');
      const quest = db.quests.find((q) => q.id === questId);
      if (!quest) {
        sendJson(res, 404, { error: 'Quest not found', quests: db.quests });
        return;
      }

      if (body.accept) quest.accepted = true;
      if (typeof body.progress === 'number') {
        quest.progress = Math.max(0, Math.min(quest.target, body.progress));
      } else if (typeof body.increment === 'number') {
        quest.accepted = true;
        quest.progress = Math.max(0, Math.min(quest.target, quest.progress + body.increment));
      } else if (body.autoComplete) {
        quest.accepted = true;
        quest.progress = quest.target;
      }
      if (quest.progress >= quest.target) {
        quest.completed = true;
      }
      if (body.claim && quest.completed) {
        quest.claimed = true;
      }

      store.save();
      broadcastEvent('quest', { quest });
      sendJson(res, 200, { status: 'ok', quest, quests: db.quests });
      return;
    }

    if (pathname === '/api/discord/settings' && method === 'GET') {
      let discordForwarded = false;
      if (discordToken) {
        const remote = await fetchDiscordApi('/users/@me/settings', discordToken);
        if (remote.ok && remote.data && typeof remote.data === 'object') {
          discordForwarded = true;
          const r = remote.data;
          if (r.status) db.settings.status = r.status;
          if (r.theme && ['dark', 'light', 'midnight'].includes(r.theme)) {
            db.settings.theme = r.theme;
          }
          if (typeof r.message_display_compact === 'boolean') {
            db.settings.messageDisplayCompact = r.message_display_compact;
          }
          if (typeof r.developer_mode === 'boolean') {
            db.settings.developerMode = r.developer_mode;
          }
          if (typeof r.animate_emoji === 'boolean') {
            db.settings.animateEmoji = r.animate_emoji;
          }
          if (typeof r.gif_auto_play === 'boolean') {
            db.settings.gifAutoPlay = r.gif_auto_play;
          }
          if (r.custom_status && typeof r.custom_status === 'object') {
            if (typeof r.custom_status.text === 'string') {
              db.settings.customStatusText = r.custom_status.text;
            }
            if (typeof r.custom_status.emoji_name === 'string') {
              db.settings.customStatusEmoji = r.custom_status.emoji_name;
            }
          }
          db.settings.syncedAt = Date.now();
          store.save();
        }
      }
      sendJson(res, 200, {
        settings: db.settings,
        syncedAt: db.settings.syncedAt || Date.now(),
        discordForwarded,
      });
      return;
    }

    if (pathname === '/api/discord/settings' && method === 'PATCH') {
      const body = await readJsonBody(req);
      const allowedKeys = [
        'syncEnabled',
        'status',
        'customStatusText',
        'customStatusEmoji',
        'displayName',
        'pronouns',
        'bio',
        'accentColor',
        'bannerColor',
        'theme',
        'messageDisplayCompact',
        'developerMode',
        'animateEmoji',
        'gifAutoPlay',
        'noiseSuppression',
        'echoCancellation',
        'automaticGainControl',
        'inputVolume',
        'outputVolume',
        'dmSpamFilter',
        'allowDmsFromServerMembers',
      ];
      for (const k of allowedKeys) {
        if (body[k] !== undefined) {
          db.settings[k] = body[k];
        }
      }

      const syncedAt = Date.now();
      db.settings.syncedAt = syncedAt;
      db.settings.discordTokenConnected = Boolean(discordToken);

      let discordForwarded = false;
      if (discordToken) {
        const discordPayload = {};
        if (body.status !== undefined) discordPayload.status = body.status;
        if (body.theme !== undefined) {
          discordPayload.theme = body.theme === 'midnight' ? 'dark' : body.theme;
        }
        if (body.messageDisplayCompact !== undefined) {
          discordPayload.message_display_compact = Boolean(body.messageDisplayCompact);
        }
        if (body.developerMode !== undefined) {
          discordPayload.developer_mode = Boolean(body.developerMode);
        }
        if (body.animateEmoji !== undefined) {
          discordPayload.animate_emoji = Boolean(body.animateEmoji);
        }
        if (body.gifAutoPlay !== undefined) {
          discordPayload.gif_auto_play = Boolean(body.gifAutoPlay);
        }
        if (body.customStatusText !== undefined || body.customStatusEmoji !== undefined) {
          discordPayload.custom_status = {
            text: db.settings.customStatusText || '',
            emoji_name: db.settings.customStatusEmoji || null,
          };
        }
        if (Object.keys(discordPayload).length > 0) {
          const remote = await fetchDiscordApi('/users/@me/settings', discordToken, {
            method: 'PATCH',
            body: discordPayload,
          });
          discordForwarded = remote.ok;
        }
      }

      db.settings.discordForwarded = discordForwarded;
      store.save();
      broadcastEvent('settings', { settings: db.settings, syncedAt, discordForwarded });
      sendJson(res, 200, { settings: db.settings, syncedAt, discordForwarded });
      return;
    }

    // ---------------------------------------------------------
    // 7. Scripts & Discord/Minecraft Webhook API
    // ---------------------------------------------------------
    if (pathname === '/api/scripts/webhooks' && method === 'GET') {
      sendJson(res, 200, { webhooks: db.webhooks });
      return;
    }

    if (pathname === '/api/scripts/webhooks' && method === 'POST') {
      const body = await readJsonBody(req);
      const id = body.id || `wh_${Date.now().toString(36)}`;
      const token = body.token || `pt_${crypto.randomBytes(6).toString('hex')}`;
      const room = resolveRoomByIdOrName(body.channelId || body.roomId);
      const webhook = {
        id,
        name: String(body.name || 'Bridge Webhook'),
        channelId: room ? room.id : String(body.channelId || '!proto_general:local.protutech'),
        channelName: body.channelName || room?.name || 'general',
        token,
        url: `/api/webhooks/${id}/${token}`,
        bridgeType: body.bridgeType || body.type || 'discord',
        enabled: body.enabled ?? true,
        createdAt: body.createdAt || Date.now(),
      };
      const existingIdx = db.webhooks.findIndex((w) => w.id === webhook.id);
      if (existingIdx >= 0) {
        db.webhooks[existingIdx] = webhook;
      } else {
        db.webhooks.push(webhook);
      }
      store.save();
      sendJson(res, 201, { webhook });
      return;
    }

    const deleteWebhookMatch = pathname.match(/^\/api\/scripts\/webhooks\/([^/]+)$/);
    if (deleteWebhookMatch && method === 'DELETE') {
      const whId = decodeURIComponent(deleteWebhookMatch[1]);
      db.webhooks = db.webhooks.filter((w) => w.id !== whId);
      store.save();
      sendJson(res, 200, { ok: true });
      return;
    }

    const webhookPostMatch = pathname.match(/^\/api\/webhooks\/([^/]+)\/([^/]+)$/);
    if (webhookPostMatch && method === 'POST') {
      const webhookId = decodeURIComponent(webhookPostMatch[1]);
      const webhookToken = decodeURIComponent(webhookPostMatch[2]);
      const body = await readJsonBody(req);
      const wh = db.webhooks.find((w) => w.id === webhookId);

      if (wh && wh.token !== webhookToken) {
        sendJson(res, 401, { error: 'Invalid webhook token' });
        return;
      }

      const targetRoomId = body.roomId || body.channelId || wh?.channelId || '!proto_general:local.protutech';
      const isMinecraft = Boolean(body.player || body.server || body.eventType || wh?.bridgeType === 'minecraft');
      const formattedBody = formatIngestBody(body);

      const message = appendMessageToRoom(targetRoomId, {
        sender: isMinecraft ? '@mc_bridge:local.protutech' : `@webhook_${webhookId}:local.protutech`,
        senderName: body.username || body.player || wh?.name || 'Webhook Bot',
        avatarUrl: body.avatar_url,
        body: formattedBody,
        source: isMinecraft ? 'app' : 'discord',
        webhookMeta: {
          username: body.username || body.player || wh?.name,
          avatarUrl: body.avatar_url,
          bridge: isMinecraft ? 'minecraft' : 'discord',
          serverName: body.server,
        },
      });

      if (wh) {
        wh.lastTriggeredAt = Date.now();
        store.save();
      }

      sendJson(res, 200, { ok: true, id: message.id, message });
      return;
    }

    if (pathname === '/api/scripts/ingest' && method === 'POST') {
      const body = await readJsonBody(req);
      const isMinecraft = Boolean(
        body.player || body.server || body.eventType || body.webhookMeta?.bridge === 'minecraft'
      );
      const targetRoomId =
        body.roomId ||
        body.channelId ||
        (isMinecraft ? '!proto_minecraft:local.protutech' : '!proto_scripts:local.protutech');

      const formattedBody = formatIngestBody(body);
      const senderName =
        body.senderName ||
        body.username ||
        (body.player ? `⛏️ ${body.player} (Minecraft)` : 'Script Ingest');

      const message = appendMessageToRoom(targetRoomId, {
        sender: isMinecraft ? '@mc_bridge:local.protutech' : '@script_bot:local.protutech',
        senderName,
        avatarUrl: body.avatar_url,
        body: formattedBody,
        source: body.webhookMeta?.bridge === 'discord' || (!isMinecraft && body.embeds) ? 'discord' : 'app',
        webhookMeta: body.webhookMeta || {
          username: body.username || body.player,
          avatarUrl: body.avatar_url,
          bridge: isMinecraft ? 'minecraft' : 'discord',
          serverName: body.server,
        },
      });

      sendJson(res, 200, { ok: true, id: message.id, message });
      return;
    }

    // ---------------------------------------------------------
    // 8. Large Chunked File Transfer
    // ---------------------------------------------------------
    if (pathname === '/api/files/init' && method === 'POST') {
      const body = await readJsonBody(req);
      const fileId = `file_${Date.now().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
      const name = sanitizeFileName(body.name || body.fileName || 'upload.bin');
      const uploadDir = path.join(store.stagingDir, fileId);
      fs.mkdirSync(uploadDir, { recursive: true });

      activeUploads.set(fileId, {
        fileId,
        name,
        size: Number(body.size || 0),
        mimeType: String(body.mimeType || 'application/octet-stream'),
        totalChunks: Number(body.totalChunks || 1),
        receivedChunks: new Set(),
        uploadDir,
        createdAt: Date.now(),
      });

      sendJson(res, 200, { fileId, uploadId: fileId });
      return;
    }

    if (pathname === '/api/files/chunk' && method === 'POST') {
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      let fileId = String(
        parsedUrl.searchParams.get('fileId') || req.headers['x-file-id'] || ''
      ).trim();
      let chunkIndex = Number(
        parsedUrl.searchParams.get('chunkIndex') ?? req.headers['x-chunk-index'] ?? 0
      );
      let chunkBuf;

      if (contentType.includes('application/json')) {
        const body = await readJsonBody(req);
        fileId = String(body.fileId || fileId).trim();
        chunkIndex = Number(body.chunkIndex ?? chunkIndex);
        chunkBuf = Buffer.from(String(body.dataBase64 || ''), 'base64');
      } else {
        chunkBuf = await readRawBody(req);
      }

      if (!fileId || !Number.isFinite(chunkIndex) || chunkIndex < 0) {
        sendJson(res, 400, { error: 'Missing fileId or valid chunkIndex' });
        return;
      }

      const uploadDir = path.join(store.stagingDir, path.basename(fileId));
      fs.mkdirSync(uploadDir, { recursive: true });
      const partPath = path.join(uploadDir, `${String(chunkIndex).padStart(8, '0')}.part`);
      fs.writeFileSync(partPath, chunkBuf);

      const session = activeUploads.get(fileId);
      if (session) {
        session.receivedChunks.add(chunkIndex);
      }

      sendJson(res, 200, {
        ok: true,
        fileId,
        chunkIndex,
        receivedBytes: chunkBuf.length,
      });
      return;
    }

    if (pathname === '/api/files/complete' && method === 'POST') {
      const body = await readJsonBody(req);
      const fileId = path.basename(String(body.fileId || '').trim());
      if (!fileId) {
        sendJson(res, 400, { error: 'Missing fileId' });
        return;
      }

      const session = activeUploads.get(fileId);
      const uploadDir = path.join(store.stagingDir, fileId);
      const fileName = sanitizeFileName(body.name || session?.name || `${fileId}.bin`);
      const mimeType = String(body.mimeType || session?.mimeType || 'application/octet-stream');
      const diskName = `${fileId}_${fileName}`;
      const finalPath = path.join(store.uploadsDir, diskName);

      const hash = crypto.createHash('sha256');
      let totalBytes = 0;

      const partFiles = fs.existsSync(uploadDir)
        ? fs
            .readdirSync(uploadDir)
            .filter((f) => f.endsWith('.part'))
            .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
        : [];

      const outFd = fs.openSync(finalPath, 'w');
      try {
        for (const part of partFiles) {
          const buf = fs.readFileSync(path.join(uploadDir, part));
          fs.writeSync(outFd, buf);
          hash.update(buf);
          totalBytes += buf.length;
        }
      } finally {
        fs.closeSync(outFd);
      }

      try {
        fs.rmSync(uploadDir, { recursive: true, force: true });
      } catch {
        // Ignore staging cleanup failures
      }
      activeUploads.delete(fileId);

      const sha256 = hash.digest('hex');
      const downloadUrl = `/api/files/download/${fileId}`;
      const record = {
        fileId,
        id: fileId,
        name: fileName,
        fileName,
        diskName,
        size: totalBytes || Number(body.size || 0),
        fileSize: totalBytes || Number(body.size || 0),
        mimeType,
        sha256,
        downloadUrl,
        createdAt: Date.now(),
      };

      db.files = db.files.filter((f) => f.fileId !== fileId);
      db.files.push(record);
      store.save();

      sendJson(res, 200, {
        fileId: record.fileId,
        name: record.name,
        size: record.size,
        sha256: record.sha256,
        mimeType: record.mimeType,
        downloadUrl: record.downloadUrl,
      });
      return;
    }

    if (pathname === '/api/files/list' && method === 'GET') {
      sendJson(res, 200, { files: db.files });
      return;
    }

    const fileDownloadMatch = pathname.match(/^\/api\/files\/download\/([^/]+)$/);
    if (fileDownloadMatch && method === 'GET') {
      const fileId = path.basename(decodeURIComponent(fileDownloadMatch[1]));
      let record = db.files.find((f) => f.fileId === fileId || f.id === fileId);
      let filePath = record ? path.join(store.uploadsDir, record.diskName) : '';

      if (!record || !fs.existsSync(filePath)) {
        const matchDisk = fs
          .readdirSync(store.uploadsDir)
          .find((name) => name.startsWith(`${fileId}_`));
        if (matchDisk) {
          filePath = path.join(store.uploadsDir, matchDisk);
          record = {
            name: matchDisk.slice(fileId.length + 1) || matchDisk,
            mimeType: 'application/octet-stream',
          };
        }
      }

      if (!filePath || !fs.existsSync(filePath)) {
        sendJson(res, 404, { error: 'File not found' });
        return;
      }

      const stat = fs.statSync(filePath);
      const inline = parsedUrl.searchParams.get('inline') === '1';
      const disposition = inline ? 'inline' : 'attachment';
      const safeHeaderName = String(record.name || 'download.bin').replace(/"/g, '');

      setCorsHeaders(res);
      res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `${disposition}; filename="${safeHeaderName}"`);
      res.setHeader('Accept-Ranges', 'bytes');

      const rangeHeader = req.headers.range;
      if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
        const [startStr, endStr] = rangeHeader.replace('bytes=', '').split('-');
        const start = startStr ? parseInt(startStr, 10) : 0;
        const end = endStr ? Math.min(stat.size - 1, parseInt(endStr, 10)) : stat.size - 1;
        if (start <= end && start < stat.size) {
          res.statusCode = 206;
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Content-Length', end - start + 1);
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }

      res.statusCode = 200;
      res.setHeader('Content-Length', stat.size);
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    // ---------------------------------------------------------
    // 9. Built-In Search Engine & Co-Browse Web Proxy
    // ---------------------------------------------------------
    if (pathname === '/api/search' && method === 'GET') {
      const q = parsedUrl.searchParams.get('q') || '';
      const type = parsedUrl.searchParams.get('type') || 'all';
      const payload = await performBuiltInSearch(q, type);
      sendJson(res, 200, payload);
      return;
    }

    if (pathname === '/api/proxy-page' && method === 'GET') {
      const targetParam = parsedUrl.searchParams.get('url') || '';
      let targetUrl;
      try {
        targetUrl = new URL(targetParam);
      } catch {
        sendHtml(
          res,
          400,
          '<html><body style="background:#0f172a;color:#e2e8f0;font-family:sans-serif;padding:24px;"><h2>Invalid Co-Browse URL</h2><p>Please enter a valid http:// or https:// URL.</p></body></html>'
        );
        return;
      }

      if (
        (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') ||
        isDisallowedProxyHost(targetUrl.hostname)
      ) {
        sendHtml(
          res,
          400,
          '<html><body style="background:#0f172a;color:#e2e8f0;font-family:sans-serif;padding:24px;"><h2>Unsupported Co-Browse Target</h2><p>Only external http:// and https:// pages are supported.</p></body></html>'
        );
        return;
      }

      try {
        const upstream = await fetch(targetUrl.toString(), {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(5000),
        });

        const contentType = upstream.headers.get('content-type') || 'text/html; charset=utf-8';
        if (contentType.toLowerCase().includes('text/html')) {
          const rawHtml = await upstream.text();
          const finalUrl = upstream.url || targetUrl.toString();
          const rewritten = rewriteHtmlForCoBrowse(rawHtml, finalUrl);
          sendHtml(res, 200, rewritten);
          return;
        }

        const buf = Buffer.from(await upstream.arrayBuffer());
        setCorsHeaders(res);
        res.statusCode = upstream.status || 200;
        res.setHeader('Content-Type', contentType);
        res.end(buf);
        return;
      } catch (err) {
        const safeUrl = targetUrl.toString().replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const msg = err instanceof Error ? err.message : String(err);
        sendHtml(
          res,
          200,
          `<!doctype html><html><body style="background:#090d16;color:#e2e8f0;font-family:system-ui,sans-serif;padding:32px;line-height:1.6;">
            <div style="max-width:640px;margin:0 auto;background:#111827;border:1px solid rgba(56,189,248,0.3);border-radius:14px;padding:24px;">
              <h2 style="margin-top:0;color:#38bdf8;">Co-Browse Proxy Notice</h2>
              <p>Could not load <code>${safeUrl}</code> inline (${msg.replace(/</g, '&lt;')}).</p>
              <a href="${safeUrl}" target="_blank" rel="noreferrer" style="display:inline-block;padding:10px 16px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none;font-weight:600;">Open Directly in New Tab</a>
            </div>
          </body></html>`
        );
        return;
      }
    }

    if (pathname === '/api/cobrowse/state') {
      if (method === 'GET') {
        sendJson(res, 200, db.cobrowse);
        return;
      }
      if (method === 'POST' || method === 'PUT') {
        const body = await readJsonBody(req);
        db.cobrowse = {
          url: body.url !== undefined ? String(body.url) : db.cobrowse.url,
          videoUrl: body.videoUrl !== undefined ? String(body.videoUrl) : db.cobrowse.videoUrl,
          isPlaying:
            body.isPlaying !== undefined ? Boolean(body.isPlaying) : db.cobrowse.isPlaying,
          currentTime:
            typeof body.currentTime === 'number' ? body.currentTime : db.cobrowse.currentTime,
          searchQuery:
            body.searchQuery !== undefined ? String(body.searchQuery) : db.cobrowse.searchQuery,
          updatedBy: String(body.updatedBy || 'andrex'),
          updatedAt: Date.now(),
        };
        store.save();
        broadcastEvent('cobrowse', db.cobrowse);
        sendJson(res, 200, db.cobrowse);
        return;
      }
    }

    // ---------------------------------------------------------
    // 9b. Soundboard Clips Persistence & Safe Audio Serving
    // ---------------------------------------------------------
    if (pathname === '/api/soundboard' && method === 'GET') {
      sendJson(res, 200, { clips: db.soundboard || [] });
      return;
    }

    if (pathname === '/api/soundboard' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawId = String(body.id || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, '');
      const clipId = rawId || `sb_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      const name = String(body.name || 'Custom Sound').trim().slice(0, 80) || 'Custom Sound';
      const emoji = String(body.emoji || '🎵').trim().slice(0, 16) || '🎵';
      const volume = Math.max(0, Math.min(200, Math.round(Number(body.volume ?? 100) || 100)));

      let mimeType = String(body.mimeType || 'audio/mpeg').split(';')[0].trim().toLowerCase();
      let base64Data = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';

      if (!base64Data && typeof body.dataUrl === 'string' && body.dataUrl.startsWith('data:')) {
        const commaIdx = body.dataUrl.indexOf(',');
        if (commaIdx > 0) {
          const header = body.dataUrl.slice(5, commaIdx);
          const semiIdx = header.indexOf(';');
          if (semiIdx > 0) {
            mimeType = header.slice(0, semiIdx).trim().toLowerCase() || mimeType;
          }
          base64Data = body.dataUrl.slice(commaIdx + 1).trim();
        }
      }

      const extMap = {
        'audio/mpeg': '.mp3',
        'audio/mp3': '.mp3',
        'audio/wav': '.wav',
        'audio/wave': '.wav',
        'audio/x-wav': '.wav',
        'audio/ogg': '.ogg',
        'audio/webm': '.webm',
        'audio/mp4': '.m4a',
        'audio/x-m4a': '.m4a',
        'audio/aac': '.aac',
        'audio/flac': '.flac',
      };
      const safeMime = extMap[mimeType] ? mimeType : 'application/octet-stream';
      const safeExt = extMap[mimeType] || '.bin';

      let diskName;
      let audioUrl;
      let size = 0;

      if (base64Data) {
        const buf = Buffer.from(base64Data, 'base64');
        const MAX_CLIP_BYTES = 15 * 1024 * 1024;
        if (buf.length > MAX_CLIP_BYTES) {
          sendJson(res, 413, { error: 'Soundboard clip exceeds 15MB limit' });
          return;
        }
        if (buf.length > 0) {
          diskName = `${path.basename(clipId)}${safeExt}`;
          const targetPath = path.resolve(store.soundboardDir, diskName);
          if (!targetPath.startsWith(store.soundboardDir + path.sep)) {
            sendJson(res, 400, { error: 'Invalid clip identifier' });
            return;
          }
          fs.writeFileSync(targetPath, buf);
          audioUrl = `/api/soundboard/${encodeURIComponent(clipId)}/audio`;
          size = buf.length;
        }
      }

      const existing = (db.soundboard || []).find((c) => c.id === clipId);
      const clipRecord = {
        id: clipId,
        name,
        emoji,
        category: 'custom',
        volume,
        favorite: body.favorite !== undefined ? Boolean(body.favorite) : Boolean(existing?.favorite),
        hotkey: body.hotkey !== undefined ? String(body.hotkey || '').slice(0, 16) : existing?.hotkey,
        durationMs: typeof body.durationMs === 'number' ? body.durationMs : existing?.durationMs || 1500,
        mimeType: safeMime,
        diskName: diskName || existing?.diskName,
        audioUrl: audioUrl || existing?.audioUrl,
        size: size || existing?.size || 0,
        createdAt: existing?.createdAt || Date.now(),
      };

      db.soundboard = (db.soundboard || []).filter((c) => c.id !== clipId);
      db.soundboard.push(clipRecord);
      store.save();

      sendJson(res, 201, { ok: true, clip: clipRecord });
      return;
    }

    const soundboardAudioMatch = pathname.match(/^\/api\/soundboard\/([^/]+)\/audio$/);
    if (soundboardAudioMatch && method === 'GET') {
      const clipId = path.basename(decodeURIComponent(soundboardAudioMatch[1]));
      const clip = (db.soundboard || []).find((c) => c.id === clipId);
      if (!clip || !clip.diskName) {
        sendJson(res, 404, { error: 'Soundboard clip audio not found' });
        return;
      }
      const safeFile = path.basename(String(clip.diskName));
      const filePath = path.resolve(store.soundboardDir, safeFile);
      if (!filePath.startsWith(store.soundboardDir + path.sep) || !fs.existsSync(filePath)) {
        sendJson(res, 404, { error: 'Soundboard clip file missing' });
        return;
      }
      const stat = fs.statSync(filePath);
      setCorsHeaders(res);
      res.statusCode = 200;
      res.setHeader('Content-Type', clip.mimeType || 'application/octet-stream');
      res.setHeader('Content-Length', stat.size);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000');
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    const soundboardDeleteMatch = pathname.match(/^\/api\/soundboard\/([^/]+)$/);
    if ((soundboardDeleteMatch || pathname === '/api/soundboard') && method === 'DELETE') {
      const clipId = soundboardDeleteMatch
        ? decodeURIComponent(soundboardDeleteMatch[1])
        : String(parsedUrl.searchParams.get('id') || '').trim();
      if (!clipId) {
        sendJson(res, 400, { error: 'Missing soundboard clip id' });
        return;
      }
      const existing = (db.soundboard || []).find((c) => c.id === clipId);
      if (existing && existing.diskName) {
        const safeFile = path.basename(String(existing.diskName));
        const filePath = path.resolve(store.soundboardDir, safeFile);
        if (filePath.startsWith(store.soundboardDir + path.sep) && fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
          } catch {
            // Ignore unlink error
          }
        }
      }
      db.soundboard = (db.soundboard || []).filter((c) => c.id !== clipId);
      store.save();
      sendJson(res, 200, { ok: true, id: clipId });
      return;
    }

    // ---------------------------------------------------------
    // 9c. Discord Guild Live Subscription & Component Interactions
    // ---------------------------------------------------------
    if (pathname === '/api/discord/subscribe-guild' && method === 'POST') {
      const body = await readJsonBody(req);
      const gid = String(body.guildId || '').replace(/^dc_guild_/, '').trim();
      const chId = body.channelId ? String(body.channelId).trim() : undefined;
      if (gid && typeof discordBridge.subscribeGuildForLiveEvents === 'function') {
        discordBridge.subscribeGuildForLiveEvents(gid, chId);
      }
      sendJson(res, 200, { ok: true, guildId: gid });
      return;
    }

    if (pathname === '/api/discord/interactions' && method === 'POST') {
      const body = await readJsonBody(req);
      const result = await discordBridge.sendComponentInteraction({
        channelId: body.channelId,
        guildId: body.guildId,
        messageId: body.messageId,
        customId: body.customId,
        componentType: body.componentType || 2,
      });
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    // ---------------------------------------------------------
    // 9d. Suggestions Inbox with Anti-Troll Filter
    // ---------------------------------------------------------
    if (!Array.isArray(db.suggestions)) db.suggestions = [];

    const validateSuggestion = (titleRaw, descRaw, existingList) => {
      const title = String(titleRaw || '').trim();
      const desc = String(descRaw || '').trim();
      const combined = `${title} ${desc}`.trim();
      if (title.length < 5) {
        return { valid: false, reason: 'Title is too short (minimum 5 characters). Please describe your suggestion clearly.' };
      }
      if (combined.length < 12) {
        return { valid: false, reason: 'Suggestion is too short (minimum 12 characters total). Add a bit more detail.' };
      }
      const words = combined.split(/\s+/).filter((w) => /[a-zA-Z0-9]{2,}/.test(w));
      if (words.length < 3) {
        return { valid: false, reason: 'Please write at least 3 real words so reviewers can understand your request.' };
      }
      if (/(.)\1{4,}/i.test(combined)) {
        return { valid: false, reason: 'Rejected by anti-spam filter: repeated character spam detected.' };
      }
      if (/(asdf|qwer|zxcv|hjkl|jkl;|uiop){1,}/i.test(combined)) {
        return { valid: false, reason: 'Rejected by anti-troll filter: keyboard-smash gibberish detected.' };
      }
      const lettersOnly = combined.replace(/[^a-zA-Z]/g, '');
      const upperCount = (combined.match(/[A-Z]/g) || []).length;
      if (lettersOnly.length >= 10 && upperCount / lettersOnly.length > 0.75) {
        return { valid: false, reason: 'Rejected by anti-spam filter: excessive ALL-CAPS shouting.' };
      }
      const nonAlpha = combined.replace(/[a-zA-Z0-9\s.,!?'"()-]/g, '').length;
      if (combined.length >= 12 && nonAlpha / combined.length > 0.4) {
        return { valid: false, reason: 'Rejected by anti-spam filter: excessive symbol spam.' };
      }
      const trollPatterns = [
        /\b(skibidi|ligma|deez\s*nuts|gyatt|rizzler|amogus|sus\s*baka|ur\s*mom|your\s*mom)\b/i,
        /\b(delete\s+this\s+app|trash\s+app|kys|kill\s+yourself|free\s+nitro|free\s+robux)\b/i,
        /^(test|testing|test123|first|hello|hi|lol|lmao|bruh|idk|none|nothing|aaa+)$/i,
      ];
      for (const pat of trollPatterns) {
        if (pat.test(title) || pat.test(combined)) {
          return { valid: false, reason: 'Rejected by anti-troll filter: troll, meme bait, or low-effort test submission.' };
        }
      }
      const newWords = new Set(words.map((w) => w.toLowerCase()));
      for (const ex of existingList) {
        const exWords = new Set(
          `${ex.title || ''} ${ex.description || ''}`
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 3)
        );
        if (exWords.size === 0) continue;
        let overlap = 0;
        for (const w of newWords) if (exWords.has(w)) overlap += 1;
        const union = new Set([...newWords, ...exWords]).size;
        if (union > 0 && overlap / union >= 0.75) {
          return { valid: false, reason: `Duplicate suggestion detected: very similar to "${ex.title}". Upvote that one instead!` };
        }
      }
      return { valid: true };
    };

    if (pathname === '/api/suggestions' && method === 'GET') {
      sendJson(res, 200, { suggestions: db.suggestions });
      return;
    }

    if (pathname === '/api/suggestions' && method === 'POST') {
      const body = await readJsonBody(req);
      const title = String(body.title || '').trim().slice(0, 120);
      const description = String(body.description || '').trim().slice(0, 1000);
      const category = String(body.category || 'Feature').trim().slice(0, 40);
      const author = String(body.author || 'andrex').trim().slice(0, 60);
      const check = validateSuggestion(title, description, db.suggestions);
      if (!check.valid) {
        sendJson(res, 400, { ok: false, error: check.reason, rejected: true });
        return;
      }
      const item = {
        id: `sug_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        title,
        description,
        category,
        author,
        status: 'Under Review',
        votes: [author],
        createdAt: Date.now(),
      };
      db.suggestions.unshift(item);
      store.save();
      sendJson(res, 201, { ok: true, suggestion: item });
      return;
    }

    const sugVoteMatch = pathname.match(/^\/api\/suggestions\/([^/]+)\/vote$/);
    if (sugVoteMatch && method === 'POST') {
      const id = decodeURIComponent(sugVoteMatch[1]);
      const body = await readJsonBody(req);
      const voter = String(body.voter || 'andrex').trim();
      const target = db.suggestions.find((s) => s.id === id);
      if (!target) {
        sendJson(res, 404, { error: 'Suggestion not found' });
        return;
      }
      if (!Array.isArray(target.votes)) target.votes = [];
      if (target.votes.includes(voter)) {
        target.votes = target.votes.filter((v) => v !== voter);
      } else {
        target.votes.push(voter);
      }
      store.save();
      sendJson(res, 200, { ok: true, suggestion: target });
      return;
    }

    const sugDelMatch = pathname.match(/^\/api\/suggestions\/([^/]+)$/);
    if (sugDelMatch && method === 'DELETE') {
      const id = decodeURIComponent(sugDelMatch[1]);
      db.suggestions = db.suggestions.filter((s) => s.id !== id);
      store.save();
      sendJson(res, 200, { ok: true, id });
      return;
    }

    // ---------------------------------------------------------
    // 9e. Real Minecraft Live Bridge (TCP SLP Ping + Source RCON)
    // ---------------------------------------------------------
    const writeVarInt = (val) => {
      const bytes = [];
      let v = val >>> 0;
      do {
        let temp = v & 0x7f;
        v >>>= 7;
        if (v !== 0) temp |= 0x80;
        bytes.push(temp);
      } while (v !== 0);
      return Buffer.from(bytes);
    };

    const pingMinecraftServer = (host, port = 25565) =>
      new Promise((resolve) => {
        const started = Date.now();
        const socket = net.createConnection({ host: String(host), port: Number(port) || 25565 });
        let settled = false;
        let chunks = Buffer.alloc(0);
        const finish = (payload) => {
          if (settled) return;
          settled = true;
          try {
            socket.destroy();
          } catch {
            // Ignore
          }
          resolve(payload);
        };
        socket.setTimeout(4000);
        socket.on('timeout', () => finish({ online: false, error: 'Connection timed out' }));
        socket.on('error', (err) => finish({ online: false, error: err?.message || 'Unreachable' }));
        socket.on('connect', () => {
          const hostBuf = Buffer.from(String(host), 'utf8');
          const portBuf = Buffer.alloc(2);
          portBuf.writeUInt16BE(Number(port) || 25565, 0);
          const handshakeData = Buffer.concat([
            writeVarInt(0x00),
            writeVarInt(765),
            writeVarInt(hostBuf.length),
            hostBuf,
            portBuf,
            writeVarInt(1),
          ]);
          const handshakePacket = Buffer.concat([writeVarInt(handshakeData.length), handshakeData]);
          const statusReq = Buffer.from([0x01, 0x00]);
          socket.write(Buffer.concat([handshakePacket, statusReq]));
        });
        socket.on('data', (data) => {
          chunks = Buffer.concat([chunks, data]);
          const text = chunks.toString('utf8');
          const jsonStart = text.indexOf('{');
          const jsonEnd = text.lastIndexOf('}');
          if (jsonStart !== -1 && jsonEnd > jsonStart) {
            try {
              const parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1));
              const motd =
                typeof parsed.description === 'string'
                  ? parsed.description
                  : parsed.description?.text || 'Minecraft Server';
              const players = Array.isArray(parsed.players?.sample)
                ? parsed.players.sample.map((p) => String(p.name || '')).filter(Boolean)
                : [];
              finish({
                online: true,
                latencyMs: Math.max(1, Date.now() - started),
                version: parsed.version?.name || 'Unknown',
                motd: String(motd).replace(/§[0-9a-fk-or]/gi, ''),
                playerCount: Number(parsed.players?.online || 0),
                maxPlayers: Number(parsed.players?.max || 20),
                players,
              });
            } catch {
              // Wait for more chunks
            }
          }
        });
      });

    const sendMinecraftRcon = (host, port = 25575, password = '', command = 'list') =>
      new Promise((resolve) => {
        const socket = net.createConnection({ host: String(host), port: Number(port) || 25575 });
        let settled = false;
        let authed = false;
        let buffer = Buffer.alloc(0);
        const buildPacket = (id, type, body) => {
          const bodyBuf = Buffer.from(String(body || ''), 'utf8');
          const len = 4 + 4 + bodyBuf.length + 2;
          const buf = Buffer.alloc(4 + len);
          buf.writeInt32LE(len, 0);
          buf.writeInt32LE(id, 4);
          buf.writeInt32LE(type, 8);
          bodyBuf.copy(buf, 12);
          buf.writeUInt16LE(0, 12 + bodyBuf.length);
          return buf;
        };
        const finish = (payload) => {
          if (settled) return;
          settled = true;
          try {
            socket.destroy();
          } catch {
            // Ignore
          }
          resolve(payload);
        };
        socket.setTimeout(5000);
        socket.on('timeout', () => finish({ ok: false, error: 'RCON timed out' }));
        socket.on('error', (err) => finish({ ok: false, error: err?.message || 'RCON connection failed' }));
        socket.on('connect', () => {
          socket.write(buildPacket(1, 3, password));
        });
        socket.on('data', (chunk) => {
          buffer = Buffer.concat([buffer, chunk]);
          while (buffer.length >= 14) {
            const len = buffer.readInt32LE(0);
            if (buffer.length < 4 + len) break;
            const reqId = buffer.readInt32LE(4);
            const respType = buffer.readInt32LE(8);
            const respBody = buffer.slice(12, 4 + len - 2).toString('utf8');
            buffer = buffer.slice(4 + len);
            if (!authed && respType === 2) {
              if (reqId === -1) {
                finish({ ok: false, error: 'RCON authentication failed (wrong password)' });
                return;
              }
              authed = true;
              socket.write(buildPacket(2, 2, command));
            } else if (authed && reqId === 2) {
              finish({ ok: true, response: respBody || 'Command executed.' });
              return;
            }
          }
        });
      });

    if (pathname === '/api/minecraft/ping' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.host) {
        sendJson(res, 400, { online: false, error: 'Missing host' });
        return;
      }
      const status = await pingMinecraftServer(body.host, body.gamePort || 25565);
      sendJson(res, 200, status);
      return;
    }

    if (pathname === '/api/minecraft/rcon' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.host) {
        sendJson(res, 400, { ok: false, error: 'Missing host' });
        return;
      }
      const cmd =
        body.action === 'chat' && body.message
          ? `say [Protutech] ${String(body.sender || 'User')}: ${String(body.message).replace(/[\r\n]+/g, ' ')}`
          : String(body.command || 'list');
      const result = await sendMinecraftRcon(body.host, body.rconPort || 25575, body.rconPassword || '', cmd);
      sendJson(res, result.ok ? 200 : 502, result);
      return;
    }

    // Essential Mod Local World Host & Live Log Monitor
    if (pathname === '/api/minecraft/essential/instances' && method === 'GET') {
      const os = require('node:os');
      const homeDir = os.homedir();
      const appDataDir = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
      const localAppDataDir = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
      const instances = [];

      const scanInstanceDir = (instPath, launcherLabel, fallbackName) => {
        try {
          if (!fs.existsSync(instPath) || !fs.statSync(instPath).isDirectory()) return;
          let name = fallbackName || path.basename(instPath);
          let gameVersion = '';
          let modLoader = '';
          let lastPlayed = '';

          const cfMetaPath = path.join(instPath, 'minecraftinstance.json');
          if (fs.existsSync(cfMetaPath)) {
            try {
              const meta = JSON.parse(fs.readFileSync(cfMetaPath, 'utf8'));
              if (meta?.name) name = String(meta.name);
              if (meta?.gameVersion) gameVersion = String(meta.gameVersion);
              if (meta?.baseModLoader?.name) modLoader = String(meta.baseModLoader.name);
              if (meta?.lastPlayed) lastPlayed = String(meta.lastPlayed);
            } catch {
              // Ignore metadata parse errors
            }
          }

          let hasEssential = fs.existsSync(path.join(instPath, 'essential'));
          if (!hasEssential) {
            const modsDir = path.join(instPath, 'mods');
            if (fs.existsSync(modsDir)) {
              try {
                const modFiles = fs.readdirSync(modsDir);
                hasEssential = modFiles.some((f) => /essential/i.test(f));
              } catch {
                // Ignore
              }
            }
          }

          const savesDir = path.join(instPath, 'saves');
          const worlds = [];
          if (fs.existsSync(savesDir)) {
            try {
              for (const wName of fs.readdirSync(savesDir)) {
                const wPath = path.join(savesDir, wName);
                if (!fs.statSync(wPath).isDirectory()) continue;
                let wLastPlayed = '';
                try {
                  const levelDat = path.join(wPath, 'level.dat');
                  const st = fs.existsSync(levelDat) ? fs.statSync(levelDat) : fs.statSync(wPath);
                  wLastPlayed = st.mtime.toISOString();
                } catch {
                  // Ignore
                }
                worlds.push({ name: wName, path: wPath, lastPlayed: wLastPlayed });
              }
              worlds.sort((a, b) => String(b.lastPlayed).localeCompare(String(a.lastPlayed)));
            } catch {
              // Ignore
            }
          }

          const hasLog = fs.existsSync(path.join(instPath, 'logs', 'latest.log'));
          instances.push({
            id: Buffer.from(instPath).toString('base64url').slice(0, 24),
            name,
            launcher: launcherLabel,
            path: instPath,
            gameVersion,
            modLoader,
            lastPlayed: lastPlayed || (worlds[0]?.lastPlayed || ''),
            hasEssential,
            hasLog,
            worlds,
          });
        } catch {
          // Ignore unreadable instance
        }
      };

      const cfInstancesDir = path.join(homeDir, 'curseforge', 'minecraft', 'Instances');
      if (fs.existsSync(cfInstancesDir)) {
        for (const d of fs.readdirSync(cfInstancesDir)) {
          scanInstanceDir(path.join(cfInstancesDir, d), 'CurseForge', d);
        }
      }
      const modrinthDir = path.join(appDataDir, 'ModrinthApp', 'profiles');
      if (fs.existsSync(modrinthDir)) {
        for (const d of fs.readdirSync(modrinthDir)) {
          scanInstanceDir(path.join(modrinthDir, d), 'Modrinth', d);
        }
      }
      const prismDir = path.join(appDataDir, 'PrismLauncher', 'instances');
      if (fs.existsSync(prismDir)) {
        for (const d of fs.readdirSync(prismDir)) {
          const mcSub = path.join(prismDir, d, '.minecraft');
          scanInstanceDir(fs.existsSync(mcSub) ? mcSub : path.join(prismDir, d), 'Prism', d);
        }
      }
      const vanillaDir = path.join(appDataDir, '.minecraft');
      if (fs.existsSync(vanillaDir)) {
        scanInstanceDir(vanillaDir, 'Official', 'Default (.minecraft)');
      }

      instances.sort((a, b) => String(b.lastPlayed || '').localeCompare(String(a.lastPlayed || '')));
      const curseForgeExe = path.join(localAppDataDir, 'Programs', 'CurseForge Windows', 'CurseForge.exe');
      const cfMinecraftExe = path.join(homeDir, 'curseforge', 'minecraft', 'Install', 'minecraft.exe');

      sendJson(res, 200, {
        ok: true,
        instances,
        launchers: {
          curseForgeExe: fs.existsSync(curseForgeExe) ? curseForgeExe : null,
          cfMinecraftExe: fs.existsSync(cfMinecraftExe) ? cfMinecraftExe : null,
        },
      });
      return;
    }

    if (pathname === '/api/minecraft/essential/log' && method === 'GET') {
      const os = require('node:os');
      const { execFileSync } = require('node:child_process');
      const instancePath = String(parsedUrl.searchParams.get('instancePath') || '').trim();
      const homeNorm = path.resolve(os.homedir()).toLowerCase();
      const resolvedInst = instancePath ? path.resolve(instancePath) : '';
      if (!resolvedInst || !resolvedInst.toLowerCase().startsWith(homeNorm) || !fs.existsSync(resolvedInst)) {
        sendJson(res, 400, { ok: false, error: 'Invalid or missing instancePath' });
        return;
      }

      let isRunning = false;
      try {
        if (!global.__ptMcProcCache || Date.now() - global.__ptMcProcCache.ts > 2500) {
          const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq javaw.exe', '/NH'], {
            encoding: 'utf8',
            timeout: 2000,
          });
          global.__ptMcProcCache = { ts: Date.now(), running: /javaw\.exe/i.test(out) };
        }
        isRunning = Boolean(global.__ptMcProcCache.running);
      } catch {
        isRunning = false;
      }

      const logFile = path.join(resolvedInst, 'logs', 'latest.log');
      let activeWorld = '';
      let isHosting = false;
      const onlineSet = new Set();
      const events = [];
      let rawTail = [];

      if (fs.existsSync(logFile)) {
        try {
          const stat = fs.statSync(logFile);
          const readBytes = Math.min(stat.size, 65536);
          const fd = fs.openSync(logFile, 'r');
          const buf = Buffer.alloc(readBytes);
          fs.readSync(fd, buf, 0, readBytes, Math.max(0, stat.size - readBytes));
          fs.closeSync(fd);
          const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean);
          rawTail = lines.slice(-50);

          for (const line of lines) {
            const worldMatch = line.match(/Preparing level "([^"]+)"|ServerLevel\[([^\]]+)\]/);
            if (worldMatch) {
              activeWorld = worldMatch[1] || worldMatch[2] || activeWorld;
            }
            if (/Local game hosted on port|Essential.*host|Started hosting/i.test(line)) {
              isHosting = true;
              events.push({ type: 'host', text: line.replace(/^\[[^\]]+\]\s*\[[^\]]+\]:\s*/, '').slice(0, 180) });
            }
            const joinMatch = line.match(/:\s+([A-Za-z0-9_]{3,16}) joined the game/);
            if (joinMatch) {
              onlineSet.add(joinMatch[1]);
              events.push({ type: 'join', player: joinMatch[1], text: `${joinMatch[1]} joined the world` });
            }
            const leaveMatch = line.match(/:\s+([A-Za-z0-9_]{3,16}) left the game/);
            if (leaveMatch) {
              onlineSet.delete(leaveMatch[1]);
              events.push({ type: 'leave', player: leaveMatch[1], text: `${leaveMatch[1]} left the world` });
            }
            const chatMatch = line.match(/:\s+<([A-Za-z0-9_]{3,16})>\s+(.+)$/);
            if (chatMatch) {
              events.push({ type: 'chat', player: chatMatch[1], text: `<${chatMatch[1]}> ${chatMatch[2]}` });
            }
          }
        } catch {
          // Ignore log read error
        }
      }

      sendJson(res, 200, {
        ok: true,
        isRunning,
        activeWorld,
        isHosting,
        onlinePlayers: Array.from(onlineSet),
        events: events.slice(-40),
        rawTail,
      });
      return;
    }

    if (pathname === '/api/minecraft/essential/launch' && method === 'POST') {
      const os = require('node:os');
      const { spawn } = require('node:child_process');
      const body = await readJsonBody(req);
      const homeDir = os.homedir();
      const localAppDataDir = process.env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
      const curseForgeExe = path.join(localAppDataDir, 'Programs', 'CurseForge Windows', 'CurseForge.exe');
      const cfMinecraftExe = path.join(homeDir, 'curseforge', 'minecraft', 'Install', 'minecraft.exe');
      const launcher = body?.launcher === 'curseforge' ? 'curseforge' : 'minecraft';

      if (launcher === 'curseforge' && fs.existsSync(curseForgeExe)) {
        spawn(curseForgeExe, [], { detached: true, stdio: 'ignore' }).unref();
        sendJson(res, 200, {
          ok: true,
          launched: 'CurseForge',
          tip: 'Click Play on your modpack, open your world, then click Host World in Essential.',
        });
        return;
      }
      if (fs.existsSync(cfMinecraftExe)) {
        spawn(cfMinecraftExe, ['--workDir', path.dirname(cfMinecraftExe)], {
          detached: true,
          stdio: 'ignore',
        }).unref();
        sendJson(res, 200, {
          ok: true,
          launched: 'Minecraft Launcher',
          tip: 'Click Play, open your selected world, then click Host World in Essential.',
        });
        return;
      }
      sendJson(res, 404, { ok: false, error: 'Could not find CurseForge or Minecraft Launcher executable.' });
      return;
    }

    if (pathname === '/api/minecraft/essential/action' && method === 'POST') {
      const os = require('node:os');
      const { spawn } = require('node:child_process');
      const body = await readJsonBody(req);
      const action = String(body?.action || '');
      const homeNorm = path.resolve(os.homedir()).toLowerCase();

      if (action === 'open_folder') {
        const instPath = path.resolve(String(body?.instancePath || ''));
        if (!instPath || !instPath.toLowerCase().startsWith(homeNorm) || !fs.existsSync(instPath)) {
          sendJson(res, 400, { ok: false, error: 'Invalid instancePath' });
          return;
        }
        const savesDir = path.join(instPath, 'saves');
        const target = fs.existsSync(savesDir) ? savesDir : instPath;
        spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
        sendJson(res, 200, { ok: true, opened: target });
        return;
      }
      if (action === 'focus') {
        spawn(
          'powershell.exe',
          [
            '-NoProfile',
            '-Command',
            '$p = Get-Process | Where-Object { $_.MainWindowTitle -like "Minecraft*" } | Select-Object -First 1; if ($p) { Add-Type -Name W -Namespace N -MemberDefinition "[DllImport(\\"user32.dll\\")] public static extern bool SetForegroundWindow(IntPtr hWnd);"; [N.W]::SetForegroundWindow($p.MainWindowHandle) | Out-Null }',
          ],
          { detached: true, stdio: 'ignore' }
        ).unref();
        sendJson(res, 200, { ok: true });
        return;
      }
      if (action === 'stop') {
        const args = body?.force ? ['/F', '/IM', 'javaw.exe'] : ['/IM', 'javaw.exe'];
        spawn('taskkill', args, { detached: true, stdio: 'ignore' }).unref();
        sendJson(res, 200, { ok: true });
        return;
      }
      sendJson(res, 400, { ok: false, error: 'Unsupported action' });
      return;
    }

    // ---------------------------------------------------------
    // 9f. Custom Bot & External API Linking Studio
    // ---------------------------------------------------------
    if (!Array.isArray(db.customBots)) db.customBots = [];

    const resolveJsonPath = (obj, pathStr) => {
      return String(pathStr || '')
        .split('.')
        .reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
    };

    const executeCustomBot = async (bot, { roomId, query = '', triggeredBy = 'User' }) => {
      try {
        const sub = (str) =>
          String(str || '')
            .replace(/\{\{query\}\}/g, encodeURIComponent(query))
            .replace(/\{\{raw_query\}\}/g, query)
            .replace(/\{\{user\}\}/g, triggeredBy)
            .replace(/\{\{channel\}\}/g, roomId || '');
        const url = sub(bot.apiUrl);
        let headers = { Accept: 'application/json' };
        if (bot.headersJson) {
          try {
            headers = { ...headers, ...JSON.parse(bot.headersJson) };
          } catch {
            // Ignore invalid custom headers
          }
        }
        const fetchOpts = {
          method: String(bot.method || 'GET').toUpperCase(),
          headers,
          signal: AbortSignal.timeout(8000),
        };
        if (fetchOpts.method !== 'GET' && fetchOpts.method !== 'HEAD' && bot.bodyTemplate) {
          fetchOpts.body = sub(bot.bodyTemplate);
          if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
        }
        const resp = await fetch(url, fetchOpts);
        const text = await resp.text();
        let data = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = { text };
        }
        let rendered = String(bot.responseTemplate || '{{text}}').replace(/\{\{([^}]+)\}\}/g, (_, key) => {
          const k = key.trim();
          if (k === 'text') return typeof data === 'string' ? data : text.slice(0, 600);
          if (k === 'query') return query;
          if (k === 'user') return triggeredBy;
          const val = resolveJsonPath(data, k);
          return val !== undefined ? String(val) : '';
        });
        if (!rendered.trim()) rendered = text.slice(0, 600) || `HTTP ${resp.status}`;
        if (roomId) {
          const botMsg = appendMessageToRoom(roomId, {
            sender: `@bot_${bot.id}:local.protutech`,
            senderName: bot.name,
            senderRoleColor: bot.accentColor || '#5865f2',
            isBot: true,
            isVerifiedBot: true,
            body: '',
            embeds: [
              {
                title: `${bot.name} • API Response`,
                description: rendered.slice(0, 1800),
                color: bot.accentColor || '#5865f2',
                footer: { text: `${fetchOpts.method} ${url.slice(0, 60)} • Triggered by ${triggeredBy}` },
              },
            ],
            webhookMeta: { bridge: 'webhook' },
          });
          return { ok: true, rendered, message: botMsg };
        }
        return { ok: true, rendered };
      } catch (err) {
        return { ok: false, error: err?.message || 'Bot execution failed' };
      }
    };

    if (pathname === '/api/bots' && method === 'GET') {
      sendJson(res, 200, { bots: db.customBots });
      return;
    }

    if (pathname === '/api/bots' && method === 'POST') {
      const body = await readJsonBody(req);
      const id = body.id ? String(body.id) : `bot_${Date.now().toString(36)}`;
      const botRecord = {
        id,
        name: String(body.name || 'Custom Bot').trim().slice(0, 60),
        accentColor: String(body.accentColor || '#5865f2').trim(),
        trigger: String(body.trigger || '!api').trim().slice(0, 40),
        triggerType: body.triggerType === 'keyword' ? 'keyword' : 'prefix',
        apiUrl: String(body.apiUrl || '').trim(),
        method: String(body.method || 'GET').toUpperCase(),
        headersJson: body.headersJson ? String(body.headersJson) : '',
        bodyTemplate: body.bodyTemplate ? String(body.bodyTemplate) : '',
        responseTemplate: String(body.responseTemplate || '{{text}}'),
        enabled: body.enabled !== false,
        createdAt: Date.now(),
      };
      db.customBots = db.customBots.filter((b) => b.id !== id);
      db.customBots.unshift(botRecord);
      store.save();
      sendJson(res, 201, { ok: true, bot: botRecord });
      return;
    }

    const botTriggerMatch = pathname.match(/^\/api\/bots\/([^/]+)\/trigger$/);
    if (botTriggerMatch && method === 'POST') {
      const id = decodeURIComponent(botTriggerMatch[1]);
      const bot = db.customBots.find((b) => b.id === id);
      if (!bot) {
        sendJson(res, 404, { ok: false, error: 'Bot not found' });
        return;
      }
      const body = await readJsonBody(req);
      const out = await executeCustomBot(bot, {
        roomId: body.roomId,
        query: body.query || '',
        triggeredBy: body.triggeredBy || 'andrex',
      });
      sendJson(res, out.ok ? 200 : 500, out);
      return;
    }

    const botDelMatch = pathname.match(/^\/api\/bots\/([^/]+)$/);
    if (botDelMatch && method === 'DELETE') {
      const id = decodeURIComponent(botDelMatch[1]);
      db.customBots = db.customBots.filter((b) => b.id !== id);
      store.save();
      sendJson(res, 200, { ok: true, id });
      return;
    }

    // ---------------------------------------------------------
    // 9g. Discord Server Events API
    // ---------------------------------------------------------
    if (!db.events || typeof db.events !== 'object') db.events = {};

    if (pathname === '/api/discord/events' && method === 'GET') {
      const guildId = String(parsedUrl.searchParams.get('guildId') || 'global');
      const localEvents = Array.isArray(db.events[guildId]) ? db.events[guildId] : [];
      let remoteEvents = [];
      const discordGuildId = guildId.startsWith('dc_guild_') ? guildId.replace(/^dc_guild_/, '') : '';
      const activeDcToken = discordToken || discordBridge.getToken();
      if (discordGuildId && activeDcToken) {
        const resRemote = await discordBridge.api(
          `/guilds/${encodeURIComponent(discordGuildId)}/scheduled-events?with_user_count=true`,
          { token: activeDcToken }
        );
        if (resRemote.ok && Array.isArray(resRemote.data)) {
          remoteEvents = resRemote.data.map((ev) => ({
            id: `dc_ev_${ev.id}`,
            guildId,
            title: String(ev.name || 'Scheduled Event'),
            description: String(ev.description || ''),
            startTime: ev.scheduled_start_time ? Date.parse(ev.scheduled_start_time) : Date.now(),
            location: ev.entity_metadata?.location || (ev.channel_id ? 'Voice Channel' : 'Discord Event'),
            interestedUsers: [],
            interestedCount: Number(ev.user_count || 1),
            source: 'discord',
          }));
        }
      }
      sendJson(res, 200, { events: [...remoteEvents, ...localEvents] });
      return;
    }

    if (pathname === '/api/discord/events' && method === 'POST') {
      const body = await readJsonBody(req);
      const guildId = String(body.guildId || 'global');
      if (!Array.isArray(db.events[guildId])) db.events[guildId] = [];
      const ev = {
        id: `ev_${Date.now().toString(36)}`,
        guildId,
        title: String(body.title || 'Community Event').trim().slice(0, 100),
        description: String(body.description || '').trim().slice(0, 600),
        startTime: Number(body.startTime || Date.now() + 3600000),
        location: String(body.location || 'Voice Lounge').trim().slice(0, 100),
        creator: String(body.creator || 'andrex'),
        interestedUsers: [String(body.creator || 'andrex')],
        interestedCount: 1,
        source: 'local',
      };
      db.events[guildId].unshift(ev);
      store.save();
      broadcastEvent('events_updated', { guildId });
      sendJson(res, 201, { ok: true, event: ev });
      return;
    }

    const evRsvpMatch = pathname.match(/^\/api\/discord\/events\/([^/]+)\/rsvp$/);
    if (evRsvpMatch && method === 'POST') {
      const id = decodeURIComponent(evRsvpMatch[1]);
      const body = await readJsonBody(req);
      const user = String(body.user || 'andrex');
      let updated = null;
      for (const list of Object.values(db.events)) {
        if (!Array.isArray(list)) continue;
        const ev = list.find((e) => e.id === id);
        if (ev) {
          if (!Array.isArray(ev.interestedUsers)) ev.interestedUsers = [];
          if (ev.interestedUsers.includes(user)) {
            ev.interestedUsers = ev.interestedUsers.filter((u) => u !== user);
          } else {
            ev.interestedUsers.push(user);
          }
          ev.interestedCount = ev.interestedUsers.length;
          updated = ev;
          break;
        }
      }
      if (updated) store.save();
      sendJson(res, updated ? 200 : 404, updated ? { ok: true, event: updated } : { error: 'Event not found' });
      return;
    }

    const evDelMatch = pathname.match(/^\/api\/discord\/events\/([^/]+)$/);
    if (evDelMatch && method === 'DELETE') {
      const id = decodeURIComponent(evDelMatch[1]);
      for (const gid of Object.keys(db.events)) {
        if (Array.isArray(db.events[gid])) {
          db.events[gid] = db.events[gid].filter((e) => e.id !== id);
        }
      }
      store.save();
      sendJson(res, 200, { ok: true, id });
      return;
    }

    // ---------------------------------------------------------
    // 9h. Discord Orb Quests Enroll/Heartbeat, Connections & Security
    // ---------------------------------------------------------
    if (pathname === '/api/discord/connections' && method === 'GET') {
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken) {
        sendJson(res, 200, { ok: true, connected: false, connections: [] });
        return;
      }
      const cRes = await discordBridge.api('/users/@me/connections', { token: activeDcToken });
      if (!cRes.ok || !Array.isArray(cRes.data)) {
        sendJson(res, 200, { ok: false, connected: true, connections: [] });
        return;
      }
      const connections = cRes.data.map((c) => ({
        id: `dc_conn_${c.type}_${c.id || c.name}`,
        platform: String(c.type || 'custom'),
        username: String(c.name || ''),
        url: '',
        verified: Boolean(c.verified),
        showOnProfile: c.visibility !== 0,
        syncedFromDiscord: true,
      }));
      sendJson(res, 200, { ok: true, connected: true, connections });
      return;
    }

    if (!db.externalActivities || typeof db.externalActivities !== 'object') db.externalActivities = {};
    if (!db.webhookSecret) {
      db.webhookSecret = crypto.randomBytes(16).toString('hex');
      store.save();
    }

    if (pathname === '/api/activity/discord-webhook' && method === 'GET') {
      sendJson(res, 200, { ok: true, secret: db.webhookSecret, activities: db.externalActivities });
      return;
    }

    if (pathname === '/api/activity/discord-webhook' && method === 'POST') {
      const body = await readJsonBody(req);
      if (body.secret && body.secret !== db.webhookSecret) {
        sendJson(res, 403, { ok: false, error: 'Invalid webhook secret' });
        return;
      }
      const uid = String(body.userId || 'andrex');
      const entry = {
        userId: uid,
        username: String(body.username || 'User'),
        gameName: String(body.gameName || '').trim(),
        platform: String(body.platform || 'console'),
        details: String(body.details || ''),
        state: String(body.state || ''),
        updatedAt: Date.now(),
      };
      if (entry.gameName) {
        db.externalActivities[uid] = entry;
      } else {
        delete db.externalActivities[uid];
      }
      store.save();
      broadcastEvent('discord_game_activity', entry);
      sendJson(res, 200, { ok: true, activity: entry });
      return;
    }

    // ---------------------------------------------------------
    // 10. Cross-Platform Social Friends & Game Activity (Steam, Epic, Riot, Xbox, PSN, Battle.net)
    // ---------------------------------------------------------
    const ensureSocialLinks = () => {
      if (!db.socialLinks || typeof db.socialLinks !== 'object') {
        db.socialLinks = {};
      }
      for (const p of ['steam', 'epic', 'riot', 'xbox', 'playstation', 'battlenet']) {
        if (!db.socialLinks[p] || typeof db.socialLinks[p] !== 'object') {
          db.socialLinks[p] = {
            enabled: false,
            username: '',
            accountId: '',
            region: p === 'riot' ? 'na1' : '',
            apiKey: '',
            customFriends: [],
          };
        }
        if (!Array.isArray(db.socialLinks[p].customFriends)) {
          db.socialLinks[p].customFriends = [];
        }
      }
      return db.socialLinks;
    };

    const sanitizeSocialPlatforms = (links) => {
      const out = {};
      for (const [k, v] of Object.entries(links || {})) {
        out[k] = {
          enabled: Boolean(v.enabled),
          username: String(v.username || ''),
          accountId: String(v.accountId || ''),
          region: String(v.region || ''),
          hasApiKey: Boolean(v.apiKey),
          customFriends: Array.isArray(v.customFriends) ? v.customFriends : [],
        };
      }
      return out;
    };

    if (pathname === '/api/social/platforms' && method === 'GET') {
      const links = ensureSocialLinks();
      sendJson(res, 200, { ok: true, platforms: sanitizeSocialPlatforms(links) });
      return;
    }

    if (pathname === '/api/social/platforms' && method === 'POST') {
      const body = await readJsonBody(req);
      const platform = String(body.platform || '').toLowerCase().trim();
      const links = ensureSocialLinks();
      if (!links[platform]) {
        sendJson(res, 400, { ok: false, error: 'Unsupported platform' });
        return;
      }
      const cur = links[platform];
      if (body.enabled !== undefined) cur.enabled = Boolean(body.enabled);
      if (body.username !== undefined) cur.username = String(body.username || '').trim();
      if (body.accountId !== undefined) cur.accountId = String(body.accountId || '').trim();
      if (body.region !== undefined) cur.region = String(body.region || '').trim();
      if (body.apiKey !== undefined && String(body.apiKey).trim() !== '') {
        cur.apiKey = String(body.apiKey).trim();
      }
      if (body.unlink) {
        cur.enabled = false;
        cur.username = '';
        cur.accountId = '';
        cur.apiKey = '';
      }
      // Resolve Steam vanity URL -> SteamID64 if apiKey is present
      if (platform === 'steam' && cur.enabled && cur.apiKey && cur.username && !/^\d{17}$/.test(cur.accountId || '')) {
        if (/^\d{17}$/.test(cur.username)) {
          cur.accountId = cur.username;
        } else {
          try {
            const vRes = await fetch(
              `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v1/?key=${encodeURIComponent(cur.apiKey)}&vanityurl=${encodeURIComponent(cur.username)}`,
              { signal: AbortSignal.timeout(4000) }
            );
            const vData = await vRes.json().catch(() => null);
            if (vData?.response?.success === 1 && vData.response.steamid) {
              cur.accountId = String(vData.response.steamid);
            }
          } catch {
            // Keep manual username
          }
        }
      }
      if (body.addFriend && typeof body.addFriend === 'object') {
        const fname = String(body.addFriend.displayName || body.addFriend.handle || '').trim();
        const fhandle = String(body.addFriend.handle || fname).trim();
        if (fname) {
          cur.customFriends.push({
            id: `${platform}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            displayName: fname,
            handle: fhandle,
            platform,
          });
          cur.enabled = true;
        }
      }
      if (body.removeFriendId) {
        const rid = String(body.removeFriendId);
        cur.customFriends = cur.customFriends.filter((f) => f.id !== rid);
      }
      store.save();
      sendJson(res, 200, { ok: true, platforms: sanitizeSocialPlatforms(links) });
      return;
    }

    if (pathname === '/api/social/friends' && method === 'GET') {
      const links = ensureSocialLinks();
      const friends = [];
      const livePresences =
        typeof discordBridge.getFriendPresences === 'function' ? discordBridge.getFriendPresences() : {};
      const seenDc = new Set();
      const ownDcId = String(discordBridge.getStatus?.().user?.id || db.settings?.discordUserId || '');

      const addDiscordFriend = (uid, displayName, username, avatarUrl, fallbackPresence) => {
        if (!uid || uid === ownDcId || seenDc.has(uid)) return;
        seenDc.add(uid);
        const lp = livePresences[uid];
        const act = lp?.activity || null;
        friends.push({
          id: `discord:${uid}`,
          platform: 'discord',
          displayName: displayName || username || `User ${uid.slice(-4)}`,
          username: username || '',
          avatarUrl: avatarUrl || null,
          status: lp?.presence || fallbackPresence || 'offline',
          inGame: Boolean(act && act.name),
          gameName: act?.name || '',
          gameDetails: [act?.details, act?.state].filter(Boolean).join(' • '),
          activityType: act?.type ?? 0,
        });
      };

      const activeDcToken = discordToken || discordBridge.getToken?.();
      if (activeDcToken) {
        try {
          const relRes = await fetchDiscordApi('/users/@me/relationships', activeDcToken);
          if (relRes.ok && Array.isArray(relRes.data)) {
            for (const rel of relRes.data) {
              if (!rel || Number(rel.type) !== 1) continue;
              const u = rel.user || {};
              const uid = String(u.id || rel.id || '');
              const avatarUrl = u.avatar
                ? `https://cdn.discordapp.com/avatars/${uid}/${u.avatar}.${String(u.avatar).startsWith('a_') ? 'gif' : 'png'}?size=64`
                : null;
              addDiscordFriend(uid, rel.nickname || u.global_name || u.username, u.username, avatarUrl, 'offline');
            }
          }
        } catch {
          // Fallback to DM contacts
        }
      }
      for (const r of db.rooms || []) {
        if (!r.isDirect || r.isGroupChat) continue;
        for (const m of r.members || []) {
          if (m?.discordId) {
            addDiscordFriend(String(m.discordId), m.displayName || m.username, m.username, m.avatarUrl, m.presence);
          }
        }
      }

      // Live Steam Friends (when SteamID64 + API key are linked)
      const steamCfg = links.steam;
      if (steamCfg?.enabled && steamCfg.apiKey && /^\d{17}$/.test(steamCfg.accountId || '')) {
        try {
          const flRes = await fetch(
            `https://api.steampowered.com/ISteamUser/GetFriendList/v1/?key=${encodeURIComponent(steamCfg.apiKey)}&steamid=${encodeURIComponent(steamCfg.accountId)}&relationship=friend`,
            { signal: AbortSignal.timeout(4500) }
          );
          const flData = await flRes.json().catch(() => null);
          const steamIds = Array.isArray(flData?.friendslist?.friends)
            ? flData.friendslist.friends.slice(0, 60).map((f) => String(f.steamid))
            : [];
          if (steamIds.length > 0) {
            const sumRes = await fetch(
              `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?key=${encodeURIComponent(steamCfg.apiKey)}&steamids=${steamIds.join(',')}`,
              { signal: AbortSignal.timeout(4500) }
            );
            const sumData = await sumRes.json().catch(() => null);
            const players = Array.isArray(sumData?.response?.players) ? sumData.response.players : [];
            for (const p of players) {
              const pState = Number(p.personastate || 0);
              const status = pState === 0 ? 'offline' : pState === 3 || pState === 4 ? 'idle' : pState === 2 ? 'dnd' : 'online';
              const gameName = p.gameextrainfo ? String(p.gameextrainfo) : '';
              friends.push({
                id: `steam:${p.steamid}`,
                platform: 'steam',
                displayName: String(p.personaname || p.steamid),
                username: String(p.steamid),
                avatarUrl: p.avatarfull || p.avatarmedium || null,
                status,
                inGame: Boolean(gameName),
                gameName,
                gameDetails: p.gameid ? `AppID ${p.gameid}` : '',
                activityType: 0,
              });
            }
          }
        } catch {
          // Ignore transient Steam API failure
        }
      }

      // Epic, Riot, Xbox, PlayStation, Battle.net & custom Steam tracked friends (cross-matched with live Discord activity)
      for (const plat of ['steam', 'epic', 'riot', 'xbox', 'playstation', 'battlenet']) {
        const cfg = links[plat];
        if (!cfg) continue;
        for (const cf of cfg.customFriends || []) {
          const handleNorm = String(cf.handle || cf.displayName || '').toLowerCase();
          const dcMatch = friends.find(
            (f) =>
              f.platform === 'discord' &&
              (f.displayName.toLowerCase() === handleNorm || f.username.toLowerCase() === handleNorm)
          );
          friends.push({
            id: cf.id,
            platform: plat,
            displayName: cf.displayName,
            username: cf.handle,
            avatarUrl: dcMatch?.avatarUrl || null,
            status: dcMatch?.status || 'online',
            inGame: Boolean(dcMatch?.inGame),
            gameName: dcMatch?.gameName || '',
            gameDetails: dcMatch?.gameDetails || '',
            activityType: 0,
          });
        }
      }

      friends.sort((a, b) => {
        if (a.inGame !== b.inGame) return a.inGame ? -1 : 1;
        const pOrder = { online: 3, dnd: 2, idle: 1, offline: 0 };
        return (pOrder[b.status] || 0) - (pOrder[a.status] || 0);
      });

      sendJson(res, 200, { ok: true, platforms: sanitizeSocialPlatforms(links), friends });
      return;
    }

    // ---------------------------------------------------------
    // 11. Admin Account Config (Admin Styles, Stealth Mode, Special Perms)
    // ---------------------------------------------------------
    const ensureAdminConfig = () => {
      if (!db.settings.adminConfig || typeof db.settings.adminConfig !== 'object') {
        db.settings.adminConfig = {
          isAdmin: true,
          adminStyle: 'obsidian_gold',
          showAdminBadge: true,
          adminBadgeText: 'ADMIN',
          stealthMode: false,
          hideTypingIndicator: false,
          hideVoiceActivity: false,
          hideGameActivity: false,
          permissions: {
            administrator: true,
            manageServer: true,
            manageChannels: true,
            manageRoles: true,
            kickMembers: true,
            banMembers: true,
            muteMembers: true,
            deafenMembers: true,
            moveMembers: true,
            deleteAnyMessage: true,
            bypassSlowmode: true,
            viewHiddenChannels: true,
            forceRing: true,
            customBadges: true,
          },
        };
      }
      return db.settings.adminConfig;
    };

    if (pathname === '/api/admin/config' && method === 'GET') {
      sendJson(res, 200, { ok: true, adminConfig: ensureAdminConfig() });
      return;
    }

    if (pathname === '/api/admin/config' && method === 'PATCH') {
      const body = await readJsonBody(req);
      const cur = ensureAdminConfig();
      if (body.isAdmin !== undefined) cur.isAdmin = Boolean(body.isAdmin);
      if (body.adminStyle !== undefined) cur.adminStyle = String(body.adminStyle);
      if (body.showAdminBadge !== undefined) cur.showAdminBadge = Boolean(body.showAdminBadge);
      if (body.adminBadgeText !== undefined) cur.adminBadgeText = String(body.adminBadgeText || 'ADMIN').slice(0, 12);
      if (body.stealthMode !== undefined) cur.stealthMode = Boolean(body.stealthMode);
      if (body.hideTypingIndicator !== undefined) cur.hideTypingIndicator = Boolean(body.hideTypingIndicator);
      if (body.hideVoiceActivity !== undefined) cur.hideVoiceActivity = Boolean(body.hideVoiceActivity);
      if (body.hideGameActivity !== undefined) cur.hideGameActivity = Boolean(body.hideGameActivity);
      if (body.permissions && typeof body.permissions === 'object') {
        cur.permissions = { ...cur.permissions, ...body.permissions };
      }
      if (cur.stealthMode) {
        if (db.users['@andrex:local.protutech']) {
          db.users['@andrex:local.protutech'].presence = 'offline';
        }
        void discordBridge.updateDiscordPresence({ status: 'offline' });
      }
      store.save();
      sendJson(res, 200, { ok: true, adminConfig: cur });
      return;
    }

    // ---------------------------------------------------------
    // 12. Instant Voice Leave, App Friends, Custom Discord Channels, Mini Notepad, Co-Browse Share URL & Polls
    // ---------------------------------------------------------
    if (pathname === '/api/voice/leave-fast' && method === 'POST') {
      const ownDcId = String(discordBridge.getStatus?.().user?.id || db.settings?.discordUserId || '');
      let cleared = 0;
      for (const r of db.rooms || []) {
        if (!r?.activeCall?.participants?.length) continue;
        const before = r.activeCall.participants.length;
        r.activeCall.participants = r.activeCall.participants.filter(
          (p) =>
            p &&
            String(p.userId) !== ownDcId &&
            p.userId !== '@andrex:local.protutech'
        );
        if (r.activeCall.participants.length !== before) {
          cleared++;
          if (r.activeCall.participants.length === 0) {
            delete r.activeCall;
          }
          broadcastEvent('voice_state_delta', {
            roomId: r.id,
            activeCall: r.activeCall || null,
          });
        }
      }
      if (typeof discordBridge.sendVoiceStateUpdate === 'function') {
        discordBridge.sendVoiceStateUpdate(null, null, false, false);
      }
      if (cleared > 0) store.save();
      sendJson(res, 200, { ok: true, cleared });
      return;
    }

    if (pathname === '/api/app/friends' && method === 'GET') {
      if (!Array.isArray(db.appFriends)) db.appFriends = [];
      sendJson(res, 200, { ok: true, friends: db.appFriends });
      return;
    }

    if (pathname === '/api/app/friends' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!Array.isArray(db.appFriends)) db.appFriends = [];
      const username = String(body.username || body.displayName || '').trim();
      if (!username) {
        sendJson(res, 400, { ok: false, error: 'Username is required' });
        return;
      }
      const discordId = body.discordId ? String(body.discordId).trim() : '';
      const existing = db.appFriends.find(
        (f) =>
          f.username?.toLowerCase() === username.toLowerCase() ||
          (discordId && f.discordId === discordId)
      );
      if (existing) {
        if (discordId) existing.discordId = discordId;
        if (body.displayName) existing.displayName = String(body.displayName).trim();
        store.save();
        sendJson(res, 200, { ok: true, friend: existing, friends: db.appFriends });
        return;
      }
      const entry = {
        id: `app_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        userId: `@${username.toLowerCase().replace(/[^a-z0-9_.-]/g, '')}:local.protutech`,
        username,
        displayName: String(body.displayName || username).trim(),
        discordId: discordId || undefined,
        avatarUrl: body.avatarUrl ? String(body.avatarUrl) : undefined,
        status: 'online',
        hasProtutechApp: true,
        addedAt: Date.now(),
      };
      db.appFriends.push(entry);
      store.save();
      sendJson(res, 201, { ok: true, friend: entry, friends: db.appFriends });
      return;
    }

    const delAppFriendMatch = pathname.match(/^\/api\/app\/friends\/([^/]+)$/);
    if (delAppFriendMatch && method === 'DELETE') {
      const fid = decodeURIComponent(delAppFriendMatch[1]);
      if (!Array.isArray(db.appFriends)) db.appFriends = [];
      db.appFriends = db.appFriends.filter((f) => f.id !== fid);
      store.save();
      sendJson(res, 200, { ok: true, friends: db.appFriends });
      return;
    }

    if (pathname === '/api/discord/channels' && method === 'POST') {
      const body = await readJsonBody(req);
      const rawGuildId = String(body.guildId || '').replace(/^dc_guild_/, '').trim();
      const name = String(body.name || '').trim();
      const type = Number(body.type ?? (body.isVoice ? 2 : 0));
      const activeDcToken = discordToken || discordBridge.getToken?.();
      if (!activeDcToken || !rawGuildId || !name) {
        sendJson(res, 400, { ok: false, error: 'Missing Discord token, guildId, or channel name' });
        return;
      }
      const createRes = await fetchDiscordApi(`/guilds/${rawGuildId}/channels`, activeDcToken, {
        method: 'POST',
        body: {
          name: type === 2 ? name : name.toLowerCase().replace(/\s+/g, '-'),
          type,
          ...(body.topic ? { topic: String(body.topic) } : {}),
          ...(body.nsfw !== undefined ? { nsfw: Boolean(body.nsfw) } : {}),
        },
      });
      if (!createRes.ok || !createRes.data?.id) {
        sendJson(res, createRes.status || 400, {
          ok: false,
          error: createRes.data?.message || 'Discord rejected channel creation (check Manage Channels permission).',
        });
        return;
      }
      const dcCh = createRes.data;
      const roomId = `!dc_${dcCh.id}:discord.bridge`;
      const localGuild = (db.guilds || []).find(
        (g) => g.discordGuildId === rawGuildId || g.id === `dc_guild_${rawGuildId}`
      );
      const newRoom = {
        id: roomId,
        name: String(dcCh.name || name),
        topic: String(dcCh.topic || ''),
        isDirect: false,
        isGroupChat: false,
        isVoice: Number(dcCh.type) === 2 || Number(dcCh.type) === 13,
        guildId: localGuild?.id || `dc_guild_${rawGuildId}`,
        guildName: localGuild?.name || 'Discord Server',
        discordGuildId: rawGuildId,
        discordChannelId: String(dcCh.id),
        isSynced: true,
        syncSource: 'discord',
        serverKind: 'discord',
        members: [],
        unreadCount: 0,
        lastMessageTimestamp: Date.now(),
      };
      db.rooms.push(newRoom);
      db.messages[roomId] = [];
      store.save();
      broadcastEvent('rooms_updated', { room: newRoom });
      sendJson(res, 201, { ok: true, room: newRoom });
      return;
    }

    // Mini Notepad CRUD
    if (pathname === '/api/notepad' && method === 'GET') {
      if (!Array.isArray(db.notepad)) db.notepad = [];
      sendJson(res, 200, { ok: true, notes: db.notepad });
      return;
    }
    if (pathname === '/api/notepad' && method === 'POST') {
      const body = await readJsonBody(req);
      if (!Array.isArray(db.notepad)) db.notepad = [];
      const note = {
        id: `note_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        title: String(body.title || 'Untitled Note').trim(),
        content: String(body.content || ''),
        pinned: Boolean(body.pinned),
        updatedAt: Date.now(),
      };
      db.notepad.unshift(note);
      store.save();
      sendJson(res, 201, { ok: true, note, notes: db.notepad });
      return;
    }
    const noteMatch = pathname.match(/^\/api\/notepad\/([^/]+)$/);
    if (noteMatch && method === 'PATCH') {
      const nid = decodeURIComponent(noteMatch[1]);
      if (!Array.isArray(db.notepad)) db.notepad = [];
      const note = db.notepad.find((n) => n.id === nid);
      if (!note) {
        sendJson(res, 404, { ok: false, error: 'Note not found' });
        return;
      }
      const body = await readJsonBody(req);
      if (body.title !== undefined) note.title = String(body.title);
      if (body.content !== undefined) note.content = String(body.content);
      if (body.pinned !== undefined) note.pinned = Boolean(body.pinned);
      note.updatedAt = Date.now();
      store.save();
      sendJson(res, 200, { ok: true, note, notes: db.notepad });
      return;
    }
    if (noteMatch && method === 'DELETE') {
      const nid = decodeURIComponent(noteMatch[1]);
      if (!Array.isArray(db.notepad)) db.notepad = [];
      db.notepad = db.notepad.filter((n) => n.id !== nid);
      store.save();
      sendJson(res, 200, { ok: true, notes: db.notepad });
      return;
    }

    // Co-Browse Shareable URL & Host Per-User Controls
    if (!db.coBrowseSessions || typeof db.coBrowseSessions !== 'object') {
      db.coBrowseSessions = {};
    }
    if (pathname === '/api/cobrowse/session' && method === 'POST') {
      const body = await readJsonBody(req);
      const sessionId = String(body.sessionId || `cb_${crypto.randomBytes(4).toString('hex')}`);
      const existing = db.coBrowseSessions[sessionId];
      const joinToken = existing?.joinToken || crypto.randomBytes(6).toString('hex');
      const session = {
        sessionId,
        joinToken,
        hostUserId: '@andrex:local.protutech',
        url: String(body.url || existing?.url || 'https://www.youtube.com'),
        title: String(body.title || existing?.title || 'Co-Browse'),
        isPlaying: body.isPlaying !== undefined ? Boolean(body.isPlaying) : Boolean(existing?.isPlaying),
        currentTime: Number(body.currentTime ?? existing?.currentTime ?? 0),
        participants: existing?.participants || [
          {
            id: '@andrex:local.protutech',
            name: 'Andrex (Host)',
            role: 'host',
            controls: { canNavigate: true, canClick: true, canMedia: true },
          },
        ],
        updatedAt: Date.now(),
      };
      db.coBrowseSessions[sessionId] = session;
      const host = req.headers.host || '127.0.0.1:4175';
      sendJson(res, 200, {
        ok: true,
        session,
        joinUrl: `http://${host}/cobrowse/${encodeURIComponent(sessionId)}?token=${encodeURIComponent(joinToken)}`,
      });
      return;
    }
    const cbMatch = pathname.match(/^\/api\/cobrowse\/session\/([^/]+)(?:\/(join|permissions))?$/);
    if (cbMatch) {
      const sid = decodeURIComponent(cbMatch[1]);
      const sub = cbMatch[2] || '';
      const session = db.coBrowseSessions[sid];
      if (!session) {
        sendJson(res, 404, { ok: false, error: 'Co-Browse session not found' });
        return;
      }
      if (!sub && method === 'GET') {
        sendJson(res, 200, { ok: true, session });
        return;
      }
      if (sub === 'join' && method === 'POST') {
        const body = await readJsonBody(req);
        const guestName = String(body.name || 'Guest').trim().slice(0, 32);
        const guestId = String(body.participantId || `guest_${crypto.randomBytes(3).toString('hex')}`);
        let p = session.participants.find((x) => x.id === guestId);
        if (!p) {
          p = {
            id: guestId,
            name: guestName,
            role: 'guest',
            controls: { canNavigate: false, canClick: false, canMedia: true },
          };
          session.participants.push(p);
        }
        sendJson(res, 200, { ok: true, participant: p, session });
        return;
      }
      if (sub === 'permissions' && method === 'PATCH') {
        const body = await readJsonBody(req);
        const pid = String(body.participantId || '');
        if (body.kick) {
          session.participants = session.participants.filter((x) => x.id !== pid || x.role === 'host');
        } else {
          const p = session.participants.find((x) => x.id === pid);
          if (p && body.controls && typeof body.controls === 'object') {
            p.controls = { ...p.controls, ...body.controls };
          }
        }
        sendJson(res, 200, { ok: true, session });
        return;
      }
    }
    const cbPageMatch = pathname.match(/^\/cobrowse\/([^/]+)$/);
    if (cbPageMatch && method === 'GET') {
      const sid = decodeURIComponent(cbPageMatch[1]);
      const session = db.coBrowseSessions[sid];
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html><head><meta charset="utf-8"/><title>Protutech Co-Browse</title><style>body{margin:0;background:#0e1015;color:#fff;font-family:system-ui,sans-serif;display:flex;flex-direction:column;height:100vh}header{padding:10px 16px;background:#161922;border-bottom:1px solid #2b2f3d;display:flex;justify-content:space-between;align-items:center}iframe{flex:1;border:0;width:100%;background:#000}</style></head><body><header><div><strong>Protutech Co-Browse</strong> — ${session ? session.title : 'Session'}</div><div id="perm">Synced</div></header><iframe id="frame" src="${session ? session.url : 'about:blank'}"></iframe><script>setInterval(async()=>{try{const r=await fetch('/api/cobrowse/session/${encodeURIComponent(sid)}');const d=await r.json();if(d.ok&&d.session&&d.session.url&&document.getElementById('frame').src!==d.session.url){document.getElementById('frame').src=d.session.url;}}catch{}},2500);</script></body></html>`
      );
      return;
    }

    // Easy Cross-Platform Social Auto-Detect & Discord Connections Import
    if (pathname === '/api/social/auto-detect' && method === 'GET') {
      const detected = { steam: null, epic: null, riot: null, discordConnections: [] };
      try {
        const vdfPath = 'C:\\Program Files (x86)\\Steam\\config\\loginusers.vdf';
        if (fs.existsSync(vdfPath)) {
          const vdf = fs.readFileSync(vdfPath, 'utf8');
          const idMatch = vdf.match(/"(7656119\d{10})"/);
          const nameMatch = vdf.match(/"PersonaName"\s+"([^"]+)"/);
          if (idMatch) {
            detected.steam = { accountId: idMatch[1], username: nameMatch ? nameMatch[1] : idMatch[1] };
          }
        }
      } catch {
        // Ignore
      }
      try {
        const epicPath = path.join(
          process.env.LOCALAPPDATA || '',
          'EpicGamesLauncher',
          'Saved',
          'Config',
          'WindowsEditor',
          'GameUserSettings.ini'
        );
        if (fs.existsSync(epicPath)) {
          detected.epic = { detected: true };
        }
      } catch {
        // Ignore
      }
      try {
        const riotPath = path.join(
          process.env.LOCALAPPDATA || '',
          'Riot Games',
          'Riot Client',
          'Data',
          'RiotGamesPrivateSettings.yaml'
        );
        if (fs.existsSync(riotPath)) {
          detected.riot = { detected: true };
        }
      } catch {
        // Ignore
      }
      const conns = db.users['@andrex:local.protutech']?.connections;
      if (Array.isArray(conns)) {
        detected.discordConnections = conns
          .filter((c) => ['steam', 'epicgames', 'riotgames', 'xbox', 'playstation', 'battlenet'].includes(String(c.type || '').toLowerCase()))
          .map((c) => ({ type: String(c.type).toLowerCase(), id: String(c.id || ''), name: String(c.name || '') }));
      }
      sendJson(res, 200, { ok: true, detected });
      return;
    }

    if (pathname === '/api/social/import-discord-connections' && method === 'POST') {
      const links = ensureSocialLinks();
      const conns = db.users['@andrex:local.protutech']?.connections || [];
      let imported = 0;
      const mapType = {
        steam: 'steam',
        epicgames: 'epic',
        riotgames: 'riot',
        xbox: 'xbox',
        playstation: 'playstation',
        battlenet: 'battlenet',
      };
      for (const c of conns) {
        const key = mapType[String(c.type || '').toLowerCase()];
        if (!key || !links[key]) continue;
        links[key].enabled = true;
        if (c.name) links[key].username = String(c.name);
        if (c.id) links[key].accountId = String(c.id);
        imported++;
      }
      store.save();
      sendJson(res, 200, { ok: true, imported, platforms: sanitizeSocialPlatforms(links) });
      return;
    }

    // ---------------------------------------------------------
    // 13. Discord Quest Completer & Nitro + Protutech Clone Shop
    // ---------------------------------------------------------
    if (pathname === '/api/discord/quests' && method === 'GET') {
      const activeDcToken = discordToken || discordBridge.getToken?.();
      let quests = [];
      if (activeDcToken) {
        try {
          const qRes = await fetchDiscordApi('/quests/@me', activeDcToken);
          if (qRes.ok && Array.isArray(qRes.data?.quests)) {
            quests = qRes.data.quests.map((q) => ({
              id: String(q.id),
              title: q.config?.messages?.quest_name || 'Discord Quest',
              game: q.config?.messages?.game_title || 'Discord',
              enrolled: Boolean(q.user_status?.enrolled_at),
              completed: Boolean(q.user_status?.completed_at),
              progress: Number(q.user_status?.progress?.PLAY_ON_DESKTOP?.value || q.user_status?.progress?.STREAM_ON_DESKTOP?.value || 0),
              target: Number(q.config?.task_config?.tasks?.PLAY_ON_DESKTOP?.target || q.config?.task_config?.tasks?.STREAM_ON_DESKTOP?.target || 900),
              rewardLabel: q.config?.rewards_config?.rewards?.[0]?.messages?.name || 'Discord Orbs / Decoration',
              source: 'discord',
            }));
          }
        } catch {
          // Fallback below
        }
      }
      sendJson(res, 200, { ok: true, connected: Boolean(activeDcToken), quests });
      return;
    }

    if (pathname.startsWith('/api/discord/quests/') && pathname.endsWith('/enroll') && method === 'POST') {
      const qid = decodeURIComponent(pathname.split('/')[4] || '');
      const activeDcToken = discordToken || discordBridge.getToken?.();
      if (!activeDcToken) {
        sendJson(res, 400, { ok: false, error: 'Discord not connected' });
        return;
      }
      const r = await fetchDiscordApi(`/quests/${encodeURIComponent(qid)}/enroll`, activeDcToken, {
        method: 'POST',
        body: { location: 11, is_targeted: false },
      });
      sendJson(res, r.ok ? 200 : r.status || 400, { ok: r.ok, data: r.data });
      return;
    }

    if (pathname.startsWith('/api/discord/quests/') && pathname.endsWith('/heartbeat') && method === 'POST') {
      const qid = decodeURIComponent(pathname.split('/')[4] || '');
      const body = await readJsonBody(req);
      const activeDcToken = discordToken || discordBridge.getToken?.();
      if (!activeDcToken) {
        sendJson(res, 400, { ok: false, error: 'Discord not connected' });
        return;
      }
      const r = await fetchDiscordApi(`/quests/${encodeURIComponent(qid)}/heartbeat`, activeDcToken, {
        method: 'POST',
        body: { stream_key: body.streamKey || `call:0:0`, terminal: Boolean(body.terminal) },
      });
      sendJson(res, r.ok ? 200 : r.status || 400, { ok: r.ok, data: r.data });
      return;
    }

    if (pathname === '/api/discord/shop' && method === 'GET') {
      const activeDcToken = discordToken || discordBridge.getToken?.();
      let discordItems = [];
      if (activeDcToken) {
        try {
          const sRes = await fetchDiscordApi('/collectibles-categories', activeDcToken);
          if (sRes.ok && Array.isArray(sRes.data)) {
            for (const cat of sRes.data.slice(0, 8)) {
              for (const prod of (cat.products || []).slice(0, 6)) {
                const item = prod.items?.[0];
                discordItems.push({
                  id: String(prod.sku_id || prod.id),
                  name: String(prod.name || 'Nitro Collectible'),
                  category: String(cat.name || 'Discord Shop'),
                  type: Number(item?.type || 0) === 2 ? 'nameplate' : Number(item?.type || 0) === 1 ? 'effect' : 'decoration',
                  assetUrl: item?.asset
                    ? `https://cdn.discordapp.com/avatar-decoration-presets/${item.asset}.png?size=160`
                    : undefined,
                  priceLabel: prod.prices?.country_prices?.prices?.[0]?.amount
                    ? `$${(prod.prices.country_prices.prices[0].amount / 100).toFixed(2)}`
                    : 'Nitro',
                  source: 'discord',
                });
              }
            }
          }
        } catch {
          // Fallback to Protutech Clone Shop
        }
      }
      const protutechShop = [
        { id: 'pt_cyber_ring', name: 'Cyber Neon Ring', category: 'Protutech Shop', type: 'decoration', decorationId: 'cyber_ring', priceLabel: 'Free (Protutech)', source: 'protutech' },
        { id: 'pt_plasma_aura', name: 'Plasma Aura', category: 'Protutech Shop', type: 'decoration', decorationId: 'plasma_aura', priceLabel: 'Free (Protutech)', source: 'protutech' },
        { id: 'pt_amethyst_plate', name: 'Cosmic Twilight Amethyst', category: 'Protutech Shop', type: 'nameplate', nameplateId: 'cosmic_twilight', priceLabel: 'Free (Protutech)', source: 'protutech' },
        { id: 'pt_obsidian_gold', name: 'Obsidian Gold Admin', category: 'Protutech Shop', type: 'style', adminStyle: 'obsidian_gold', priceLabel: 'Free (Protutech)', source: 'protutech' },
      ];
      sendJson(res, 200, { ok: true, discordItems, protutechShop });
      return;
    }

    if (pathname === '/api/security/status' && method === 'GET') {
      const keyPath = path.join(dataDir, '.secret.key');
      if (!fs.existsSync(keyPath)) {
        try {
          fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
        } catch {
          // Ignore
        }
      }
      sendJson(res, 200, { ok: true, encryption: 'AES-256-GCM', transport: 'HTTPS/TLS', secretsIgnoredByGit: true });
      return;
    }

    if (pathname.startsWith('/api/discord/quests/') && pathname.endsWith('/enroll') && method === 'POST') {
      const qid = decodeURIComponent(pathname.split('/')[4] || '');
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken) {
        sendJson(res, 401, { ok: false, error: 'Discord not connected' });
        return;
      }
      const eRes = await discordBridge.api(`/quests/${encodeURIComponent(qid)}/enroll`, {
        method: 'POST',
        token: activeDcToken,
        body: { location: 11, is_targeted: false },
      });
      sendJson(res, eRes.ok ? 200 : 400, { ok: eRes.ok, data: eRes.data });
      return;
    }

    const questHbMatch = pathname.match(/^\/api\/discord\/quests\/([^/]+)\/heartbeat$/);
    if (questHbMatch && method === 'POST') {
      const qid = decodeURIComponent(questHbMatch[1]);
      const body = await readJsonBody(req);
      const activeDcToken = discordToken || discordBridge.getToken();
      if (!activeDcToken) {
        sendJson(res, 401, { ok: false, error: 'Discord not connected' });
        return;
      }
      const endpoint =
        body.kind === 'WATCH_VIDEO' || body.kind === 'WATCH_VIDEO_ON_MOBILE'
          ? `/quests/${encodeURIComponent(qid)}/video-progress`
          : `/quests/${encodeURIComponent(qid)}/heartbeat`;
      const payload =
        endpoint.endsWith('video-progress')
          ? { timestamp: Number(body.timestamp || 15) }
          : { stream_key: body.streamKey || `call:0:0`, terminal: Boolean(body.terminal) };
      const hbRes = await discordBridge.api(endpoint, { method: 'POST', token: activeDcToken, body: payload });
      sendJson(res, hbRes.ok ? 200 : 400, { ok: hbRes.ok, data: hbRes.data });
      return;
    }

    // ---------------------------------------------------------
    // 9i. Server / Group Invites & Web Guest Join API
    // ---------------------------------------------------------
    if (!db.invites || typeof db.invites !== 'object') db.invites = {};

    if (pathname === '/api/invites' && method === 'POST') {
      const body = await readJsonBody(req);
      const code = crypto.randomBytes(4).toString('hex');
      const invite = {
        code,
        guildId: body.guildId || null,
        roomId: body.roomId || null,
        guildName: String(body.guildName || 'Protutech Server').slice(0, 80),
        roomName: String(body.roomName || 'general').slice(0, 80),
        inviterName: String(body.inviterName || 'andrex').slice(0, 60),
        createdAt: Date.now(),
        uses: 0,
        maxUses: Number(body.maxUses || 0),
      };
      db.invites[code] = invite;
      store.save();
      sendJson(res, 201, { ok: true, invite, webUrl: `?invite=${code}` });
      return;
    }

    const inviteGetMatch = pathname.match(/^\/api\/invites\/([^/]+)$/);
    if (inviteGetMatch && method === 'GET') {
      const code = decodeURIComponent(inviteGetMatch[1]);
      const invite = db.invites[code];
      if (!invite) {
        sendJson(res, 404, { ok: false, error: 'Invite not found or expired' });
        return;
      }
      sendJson(res, 200, { ok: true, invite });
      return;
    }

    const inviteAcceptMatch = pathname.match(/^\/api\/invites\/([^/]+)\/accept$/);
    if (inviteAcceptMatch && method === 'POST') {
      const code = decodeURIComponent(inviteAcceptMatch[1]);
      const invite = db.invites[code];
      if (!invite) {
        sendJson(res, 404, { ok: false, error: 'Invite not found or expired' });
        return;
      }
      const body = await readJsonBody(req);
      const guestName = String(body.guestName || 'Web Guest').trim().slice(0, 40) || 'Web Guest';
      invite.uses = Number(invite.uses || 0) + 1;
      store.save();
      sendJson(res, 200, {
        ok: true,
        roomId: invite.roomId,
        guildId: invite.guildId,
        invite,
        guestUser: {
          userId: `@guest_${crypto.randomBytes(3).toString('hex')}:local.protutech`,
          displayName: guestName,
          platform: 'web',
        },
      });
      return;
    }

    // ---------------------------------------------------------
    // 9j. Live Voice-to-Text Translation Proxy
    // ---------------------------------------------------------
    if (pathname === '/api/translate' && method === 'POST') {
      const body = await readJsonBody(req);
      const text = String(body.text || '').trim().slice(0, 1000);
      const from = String(body.from || 'auto').split('-')[0];
      const to = String(body.to || 'en').split('-')[0];
      if (!text) {
        sendJson(res, 200, { ok: true, translatedText: '', detectedLang: from });
        return;
      }
      try {
        const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(to)}&dt=t&q=${encodeURIComponent(text)}`;
        const trRes = await fetch(url, { signal: AbortSignal.timeout(4000) });
        if (trRes.ok) {
          const data = await trRes.json();
          const translatedText = Array.isArray(data?.[0])
            ? data[0].map((seg) => seg?.[0] || '').join('')
            : text;
          const detectedLang = typeof data?.[2] === 'string' ? data[2] : from;
          sendJson(res, 200, { ok: true, translatedText: translatedText || text, detectedLang });
          return;
        }
      } catch {
        // Fallback to original text if offline
      }
      sendJson(res, 200, { ok: true, translatedText: text, detectedLang: from });
      return;
    }

    // ---------------------------------------------------------
    // 9k. Seafile Cloud & Local Clip Storage API
    // ---------------------------------------------------------
    if (pathname === '/api/clips/seafile-auth' && method === 'POST') {
      const body = await readJsonBody(req);
      const serverUrl = String(body.serverUrl || '').replace(/\/+$/, '');
      if (!serverUrl || !/^https?:\/\//i.test(serverUrl)) {
        sendJson(res, 400, { ok: false, error: 'Valid Seafile server URL required' });
        return;
      }
      let sfToken = String(body.token || '').trim();
      try {
        if (!sfToken && body.username && body.password) {
          const authRes = await fetch(`${serverUrl}/api2/auth-token/`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ username: String(body.username), password: String(body.password) }),
            signal: AbortSignal.timeout(8000),
          });
          const authData = await authRes.json().catch(() => null);
          if (!authRes.ok || !authData?.token) {
            sendJson(res, 401, { ok: false, error: 'Seafile authentication failed' });
            return;
          }
          sfToken = String(authData.token);
        }
        if (!sfToken) {
          sendJson(res, 400, { ok: false, error: 'Seafile token or username/password required' });
          return;
        }
        const reposRes = await fetch(`${serverUrl}/api2/repos/`, {
          headers: { Authorization: `Token ${sfToken}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        const reposData = await reposRes.json().catch(() => []);
        if (!reposRes.ok || !Array.isArray(reposData)) {
          sendJson(res, 400, { ok: false, error: 'Could not list Seafile libraries' });
          return;
        }
        const repos = reposData.map((r) => ({ id: String(r.id), name: String(r.name || 'Library'), size: Number(r.size || 0) }));
        sendJson(res, 200, { ok: true, token: sfToken, repos });
      } catch (err) {
        sendJson(res, 502, { ok: false, error: err?.message || 'Seafile server unreachable' });
      }
      return;
    }

    if (pathname === '/api/clips/seafile-upload' && method === 'POST') {
      const body = await readJsonBody(req);
      const serverUrl = String(body.serverUrl || '').replace(/\/+$/, '');
      const sfToken = String(body.token || '').trim();
      const repoId = String(body.repoId || '').trim();
      const category = String(body.category || 'General').replace(/[<>:"/\\|?*]+/g, '_').trim() || 'General';
      const fileName = path.basename(String(body.fileName || `clip_${Date.now()}.webm`));
      const base64Data = String(body.base64Data || '');
      if (!serverUrl || !sfToken || !repoId || !base64Data) {
        sendJson(res, 400, { ok: false, error: 'Missing Seafile upload parameters' });
        return;
      }
      try {
        // 1. Ensure category directory exists in Seafile library
        await fetch(`${serverUrl}/api2/repos/${encodeURIComponent(repoId)}/dir/?p=/${encodeURIComponent(category)}`, {
          method: 'POST',
          headers: { Authorization: `Token ${sfToken}`, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ operation: 'mkdir' }),
          signal: AbortSignal.timeout(6000),
        }).catch(() => {});

        // 2. Get upload link
        const linkRes = await fetch(
          `${serverUrl}/api2/repos/${encodeURIComponent(repoId)}/upload-link/?p=/${encodeURIComponent(category)}`,
          { headers: { Authorization: `Token ${sfToken}` }, signal: AbortSignal.timeout(6000) }
        );
        const uploadUrl = (await linkRes.text()).replace(/^"+|"+$/g, '').trim();
        if (!linkRes.ok || !/^https?:\/\//i.test(uploadUrl)) {
          sendJson(res, 502, { ok: false, error: 'Failed to obtain Seafile upload link' });
          return;
        }

        // 3. Upload clip binary via FormData
        const buf = Buffer.from(base64Data, 'base64');
        const form = new FormData();
        form.append('file', new Blob([buf], { type: body.mimeType || 'video/webm' }), fileName);
        form.append('parent_dir', `/${category}`);
        form.append('replace', '1');
        const upRes = await fetch(uploadUrl, {
          method: 'POST',
          headers: { Authorization: `Token ${sfToken}` },
          body: form,
          signal: AbortSignal.timeout(30000),
        });
        if (!upRes.ok) {
          sendJson(res, 502, { ok: false, error: `Seafile upload returned HTTP ${upRes.status}` });
          return;
        }
        sendJson(res, 200, { ok: true, remotePath: `/${category}/${fileName}` });
      } catch (err) {
        sendJson(res, 502, { ok: false, error: err?.message || 'Seafile upload failed' });
      }
      return;
    }

    if (pathname === '/api/clips/local-file' && method === 'GET') {
      const rawPath = String(parsedUrl.searchParams.get('path') || '').trim();
      if (!rawPath || !/\.(webm|mp4|ogg)$/i.test(rawPath) || !fs.existsSync(rawPath)) {
        sendJson(res, 404, { error: 'Clip file not found' });
        return;
      }
      const stat = fs.statSync(rawPath);
      const ct = rawPath.endsWith('.mp4') ? 'video/mp4' : rawPath.endsWith('.ogg') ? 'audio/ogg' : 'video/webm';
      setCorsHeaders(res);
      res.statusCode = 200;
      res.setHeader('Content-Type', ct);
      res.setHeader('Content-Length', stat.size);
      fs.createReadStream(rawPath).pipe(res);
      return;
    }

    // ---------------------------------------------------------
    // 10. Not Found Fallback
    // ---------------------------------------------------------
    sendJson(res, 404, {
      error: `Route not found: ${method} ${pathname}`,
    });
  };
}

function startStandaloneServer(port = 4175, dataDir = DEFAULT_DATA_DIR, host = '127.0.0.1') {
  const handler = createRequestHandler(dataDir);
  const server = http.createServer((req, res) => {
    void Promise.resolve(handler(req, res)).catch((err) => {
      console.error('[selfHostedServer] Unhandled request error:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error' });
      }
    });
  });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.warn(`[selfHostedServer] Port ${port} already in use; reusing existing server.`);
    } else {
      console.error('[selfHostedServer] Server error:', err);
    }
  });

  server.listen(port, host, () => {
    console.log(`[selfHostedServer] Listening on http://${host}:${port} (dataDir=${dataDir})`);
  });

  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 4175);
  const dataDir = process.env.DATA_DIR || DEFAULT_DATA_DIR;
  const host = process.env.HOST || '0.0.0.0';
  startStandaloneServer(port, dataDir, host);
}

module.exports = {
  createRequestHandler,
  startStandaloneServer,
};
