'use strict';

/**
 * Live Discord REST + Gateway WebSocket bridge for modded-client interaction.
 * Allows Protutech to connect with a user's Discord token, sync guilds/channels/DMs,
 * receive real-time messages/reactions/typing/voice states, send/edit/delete/react,
 * and join Discord voice channels.
 */

const DISCORD_API_BASE = 'https://discord.com/api/v10';
const fs = require('node:fs');
const path = require('node:path');
const DISCORD_GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';

function decodeProtoFields(buf) {
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    let tag = 0;
    let shift = 0;
    while (pos < buf.length) {
      const b = buf[pos++];
      tag |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    const fieldNum = tag >>> 3;
    const wireType = tag & 0x7;
    if (wireType === 0) {
      let val = 0n;
      let s = 0n;
      while (pos < buf.length) {
        const b = buf[pos++];
        val |= BigInt(b & 0x7f) << s;
        if ((b & 0x80) === 0) break;
        s += 7n;
      }
      fields.push({ fieldNum, wireType, val });
    } else if (wireType === 2) {
      let len = 0;
      let s = 0;
      while (pos < buf.length) {
        const b = buf[pos++];
        len |= (b & 0x7f) << s;
        if ((b & 0x80) === 0) break;
        s += 7;
      }
      const slice = buf.subarray(pos, pos + len);
      pos += len;
      fields.push({ fieldNum, wireType, bytes: slice });
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function decodeUserSettingsProtoStatus(b64) {
  if (!b64 || typeof b64 !== 'string') return null;
  try {
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0) return null;
    const top = decodeProtoFields(buf);
    const statusField = top.find((f) => f.fieldNum === 11 && f.wireType === 2);
    if (!statusField?.bytes) return null;
    const sub = decodeProtoFields(statusField.bytes);
    const out = {};
    const stWrap = sub.find((f) => f.fieldNum === 1 && f.wireType === 2);
    if (stWrap?.bytes) {
      const inner = decodeProtoFields(stWrap.bytes).find((f) => f.fieldNum === 1 && f.wireType === 2);
      if (inner?.bytes) out.status = inner.bytes.toString('utf8');
    }
    const csWrap = sub.find((f) => f.fieldNum === 2 && f.wireType === 2);
    if (csWrap?.bytes) {
      const csFields = decodeProtoFields(csWrap.bytes);
      const textF = csFields.find((f) => f.fieldNum === 1 && f.wireType === 2);
      const emojiF = csFields.find((f) => f.fieldNum === 3 && f.wireType === 2);
      out.customStatusText = textF?.bytes ? textF.bytes.toString('utf8') : '';
      out.customStatusEmoji = emojiF?.bytes ? emojiF.bytes.toString('utf8') : '';
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

function encodeProtoVarint(num) {
  const bytes = [];
  let n = Number(num) >>> 0;
  while (n >= 0x80) {
    bytes.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  bytes.push(n);
  return Buffer.from(bytes);
}

function encodeProtoBytes(fieldNum, buf) {
  const tag = encodeProtoVarint((fieldNum << 3) | 2);
  const len = encodeProtoVarint(buf.length);
  return Buffer.concat([tag, len, buf]);
}

function encodeUserSettingsProtoStatus({ status, customStatusText, customStatusEmoji }) {
  const parts = [];
  if (status) {
    const strVal = encodeProtoBytes(1, Buffer.from(String(status), 'utf8'));
    parts.push(encodeProtoBytes(1, strVal));
  }
  if (customStatusText !== undefined || customStatusEmoji !== undefined) {
    const csParts = [];
    if (customStatusText) csParts.push(encodeProtoBytes(1, Buffer.from(String(customStatusText), 'utf8')));
    if (customStatusEmoji) csParts.push(encodeProtoBytes(3, Buffer.from(String(customStatusEmoji), 'utf8')));
    parts.push(encodeProtoBytes(2, Buffer.concat(csParts)));
  }
  const statusSettings = Buffer.concat(parts);
  return encodeProtoBytes(11, statusSettings).toString('base64');
}

function toClientMediaUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return trimmed;
  return `/api/discord/media?url=${encodeURIComponent(trimmed)}`;
}

function extractGuildTag(userObj) {
  const pg = userObj?.primary_guild || userObj?.clan;
  if (!pg || !pg.tag || pg.identity_enabled === false) return undefined;
  const gid = pg.identity_guild_id ? String(pg.identity_guild_id) : undefined;
  const badgeUrl =
    gid && pg.badge
      ? `https://cdn.discordapp.com/clan-badges/${gid}/${pg.badge}.png?size=32`
      : undefined;
  if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
    tag: String(pg.tag).slice(0, 8),
    guildId: gid,
    badgeUrl,
  };
}

function detectMediaTypeFromUrl(url, contentType = '') {
  const ct = String(contentType || '').toLowerCase();
  if (ct.startsWith('image/')) return 'image';
  if (ct.startsWith('video/')) return 'video';
  if (ct.startsWith('audio/')) return 'audio';
  const clean = String(url || '').split('?')[0].toLowerCase();
  if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(clean)) return 'image';
  if (/\.(mp4|webm|mov|m4v|ogv)$/.test(clean)) return 'video';
  if (/\.(mp3|ogg|wav|m4a|flac|opus)$/.test(clean)) return 'audio';
  return undefined;
}

function normalizeDiscordMessage(raw, roomId, lookupCtx = null) {
  const author = raw.author || {};
  const avatarUrl = author.avatar
    ? `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.${String(author.avatar).startsWith('a_') ? 'gif' : 'png'}?size=64`
    : undefined;

  let body = String(raw.content || '');
  const mentionMap = new Map();
  if (Array.isArray(raw.mentions)) {
    for (const m of raw.mentions) {
      if (m?.id) {
        mentionMap.set(String(m.id), String(m.member?.nick || m.global_name || m.username || 'User'));
      }
    }
  }
  const formatDiscordTextTokens = (text) => {
    if (!text) return '';
    let out = String(text);
    out = out.replace(/<@!?(\d+)>/g, (_, id) => {
      const fromMsg = mentionMap.get(id);
      const fromCache = lookupCtx?.resolveUserName?.(id);
      const name = fromMsg || fromCache || 'User';
      return `<@user:${id}:${name}>`;
    });
    out = out.replace(/<#(\d+)>/g, (_, chId) => {
      const chName = lookupCtx?.resolveChannelName?.(chId) || 'channel';
      return `<#chan:${chId}:${chName}>`;
    });
    out = out.replace(/<@&(\d+)>/g, (_, roleId) => {
      const role = lookupCtx?.resolveRole?.(roleId);
      const rName = role?.name || 'role';
      const rColor = role?.color || '#5865f2';
      return `<@role:${roleId}:${rName}:${rColor}>`;
    });
    return out;
  };
  if (body) {
    body = formatDiscordTextTokens(body);
    // Keep </cmd:id>, <a?:name:id>, and <t:ts:style> intact so ChatArea renders them 1:1!
  }
  const attachments = Array.isArray(raw.attachments) ? raw.attachments : [];
  let mediaUrl;
  let mediaType;

  // 1. Attachments (images, GIFs, videos, audio, files)
  if (attachments.length > 0) {
    const first = attachments[0];
    const rawMediaUrl = first.proxy_url || first.url;
    mediaType = detectMediaTypeFromUrl(rawMediaUrl, first.content_type) || 'file';
    mediaUrl = toClientMediaUrl(rawMediaUrl);
    if (!body && first.filename) {
      body = `📎 ${first.filename}`;
    }
  }

  // 2. Discord Embeds (Tenor / Giphy gifv videos, image links, video embeds)
  if (!mediaUrl && Array.isArray(raw.embeds) && raw.embeds.length > 0) {
    for (const emb of raw.embeds) {
      if (!emb || typeof emb !== 'object') continue;
      if (emb.type === 'gifv' || emb.video?.proxy_url || emb.video?.url) {
        const vUrl = emb.video?.proxy_url || emb.video?.url;
        if (vUrl) {
          mediaUrl = toClientMediaUrl(vUrl);
          mediaType = 'video';
          // Hide raw Tenor/Giphy URL if it was the only text in the message
          if (/^https?:\/\/(tenor\.com|giphy\.com|media\.tenor\.com|c\.tenor\.com)\S*$/i.test(body.trim())) {
            body = '';
          }
          break;
        }
      }
      if (emb.image?.proxy_url || emb.image?.url) {
        const iUrl = emb.image.proxy_url || emb.image.url;
        mediaUrl = toClientMediaUrl(iUrl);
        mediaType = 'image';
        break;
      }
      if (emb.thumbnail?.proxy_url || emb.thumbnail?.url) {
        const tUrl = emb.thumbnail.proxy_url || emb.thumbnail.url;
        mediaUrl = toClientMediaUrl(tUrl);
        mediaType = detectMediaTypeFromUrl(tUrl) || 'image';
        break;
      }
    }
  }

  // 3. Inline Tenor / Giphy / direct image or video URL in plain message text
  if (!mediaUrl && body) {
    const urlMatch = body.match(/https?:\/\/[^\s<>"]+[^\s<>.,:;"')\]!]/i);
    if (urlMatch) {
      const found = urlMatch[0];
      if (/^https?:\/\/(tenor\.com\/view\/|giphy\.com\/gifs\/)/i.test(found)) {
        mediaUrl = toClientMediaUrl(found);
        mediaType = 'image';
        if (body.trim() === found) body = '';
      } else {
        const detected = detectMediaTypeFromUrl(found);
        if (detected === 'image' || detected === 'video') {
          mediaUrl = toClientMediaUrl(found);
          mediaType = detected;
          if (body.trim() === found) body = '';
        }
      }
    }
  }

  // 4. Discord Stickers
  if (!mediaUrl && Array.isArray(raw.sticker_items) && raw.sticker_items.length > 0) {
    const st = raw.sticker_items[0];
    if (st?.id) {
      mediaUrl = toClientMediaUrl(`https://media.discordapp.net/stickers/${st.id}.png?size=160`);
      mediaType = 'image';
      if (!body && st.name) body = st.name;
    }
  }

  // 5. Forwarded messages (message_snapshots)
  if (!body && Array.isArray(raw.message_snapshots) && raw.message_snapshots.length > 0) {
    const snap = raw.message_snapshots[0]?.message;
    if (snap) {
      if (snap.content) body = `↪️ Forwarded: ${String(snap.content)}`;
      if (!mediaUrl && Array.isArray(snap.attachments) && snap.attachments.length > 0) {
        const fa = snap.attachments[0];
        const rawUrl = fa.proxy_url || fa.url;
        mediaType = detectMediaTypeFromUrl(rawUrl, fa.content_type) || 'file';
        mediaUrl = toClientMediaUrl(rawUrl);
        if (!body) body = `↪️ Forwarded: 📎 ${fa.filename || 'Attachment'}`;
      }
    }
  }

  // 6. Discord Native Polls
  if (!body && raw.poll && raw.poll.question?.text) {
    const numEmojis = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
    const answers = Array.isArray(raw.poll.answers) ? raw.poll.answers : [];
    body = [
      `📊 **POLL: ${raw.poll.question.text}**`,
      ...answers.map((a, idx) => `${numEmojis[idx] || `${idx + 1}.`} ${a?.poll_media?.text || ''}`),
    ].join('\n');
  }

  // 7. Discord System Messages (CALL, RECIPIENT_ADD/REMOVE, PIN, JOIN, BOOST, THREAD, etc.)
  const authorDisplay = String(author.global_name || author.username || 'User');
  const mentionNames = Array.isArray(raw.mentions)
    ? raw.mentions.map((u) => String(u.global_name || u.username || 'User')).join(', ')
    : '';
  const msgType = Number(raw.type || 0);
  if (!body && !mediaUrl) {
    if (msgType === 3) {
      if (raw.call?.ended_timestamp && raw.timestamp) {
        const mins = Math.max(
          1,
          Math.round((Date.parse(raw.call.ended_timestamp) - Date.parse(raw.timestamp)) / 60000)
        );
        body = `📞 ${authorDisplay} started a call that lasted ${mins} min.`;
      } else {
        body = `📞 ${authorDisplay} started a call.`;
      }
    } else if (msgType === 1) {
      body = `➡️ ${authorDisplay} added ${mentionNames || 'someone'} to the group.`;
    } else if (msgType === 2) {
      body = `⬅️ ${authorDisplay} removed ${mentionNames || 'someone'} from the group.`;
    } else if (msgType === 4) {
      body = `✏️ ${authorDisplay} changed the channel name.`;
    } else if (msgType === 5) {
      body = `🖼️ ${authorDisplay} changed the channel icon.`;
    } else if (msgType === 6) {
      body = `📌 ${authorDisplay} pinned a message to this channel.`;
    } else if (msgType === 7) {
      body = `👋 ${authorDisplay} joined the server!`;
    } else if (msgType === 8 || msgType === 9 || msgType === 10 || msgType === 11) {
      body = `💎 ${authorDisplay} just boosted the server!`;
    } else if (msgType === 18) {
      body = `🧵 ${authorDisplay} started a thread.`;
    } else if (msgType === 20 || msgType === 23) {
      body = `⚡ ${authorDisplay} used /${raw.interaction?.name || 'command'}.`;
    }
  }

  if (!body && !mediaUrl && (!Array.isArray(raw.embeds) || raw.embeds.length === 0) && (!Array.isArray(raw.components) || raw.components.length === 0)) {
    // Only fall back when truly empty
  }

  // Extract structured Discord Rich Embeds
  const embeds = [];
  if (Array.isArray(raw.embeds)) {
    for (const emb of raw.embeds) {
      if (!emb || typeof emb !== 'object') continue;
      if (emb.type === 'gifv') continue; // Already promoted to mediaUrl
      const colorHex = typeof emb.color === 'number' && emb.color > 0
        ? `#${emb.color.toString(16).padStart(6, '0')}`
        : undefined;
      const mapped = {
        title: emb.title ? formatDiscordTextTokens(emb.title) : undefined,
        description: emb.description ? formatDiscordTextTokens(emb.description) : undefined,
        url: emb.url || undefined,
        color: colorHex,
        timestamp: emb.timestamp || undefined,
        author: emb.author?.name
          ? {
              name: String(emb.author.name),
              iconUrl: emb.author.icon_url ? toClientMediaUrl(emb.author.icon_url) : undefined,
              url: emb.author.url || undefined,
            }
          : undefined,
        footer: emb.footer?.text
          ? {
              text: String(emb.footer.text),
              iconUrl: emb.footer.icon_url ? toClientMediaUrl(emb.footer.icon_url) : undefined,
            }
          : undefined,
        thumbnail: emb.thumbnail?.proxy_url || emb.thumbnail?.url
          ? toClientMediaUrl(emb.thumbnail.proxy_url || emb.thumbnail.url)
          : undefined,
        image: emb.image?.proxy_url || emb.image?.url
          ? toClientMediaUrl(emb.image.proxy_url || emb.image.url)
          : undefined,
        fields: Array.isArray(emb.fields)
          ? emb.fields.map((f) => ({
              name: formatDiscordTextTokens(f.name || ''),
              value: formatDiscordTextTokens(f.value || ''),
              inline: Boolean(f.inline),
            }))
          : undefined,
      };
      if (mapped.title || mapped.description || mapped.image || mapped.thumbnail || (mapped.fields && mapped.fields.length > 0)) {
        embeds.push(mapped);
      }
    }
  }

  // Extract structured Discord Component Action Rows (Buttons & Select Menus)
  const components = [];
  if (Array.isArray(raw.components)) {
    for (const row of raw.components) {
      if (!row || !Array.isArray(row.components)) continue;
      const mappedComps = row.components
        .filter((c) => c && typeof c === 'object')
        .map((c) => ({
          type: Number(c.type || 2),
          style: c.style !== undefined ? Number(c.style) : undefined,
          label: c.label ? String(c.label) : undefined,
          customId: c.custom_id ? String(c.custom_id) : undefined,
          url: c.url ? String(c.url) : undefined,
          disabled: Boolean(c.disabled),
          emoji: c.emoji
            ? {
                name: c.emoji.name || undefined,
                id: c.emoji.id ? String(c.emoji.id) : undefined,
                animated: Boolean(c.emoji.animated),
              }
            : undefined,
          placeholder: c.placeholder ? String(c.placeholder) : undefined,
          options: Array.isArray(c.options)
            ? c.options.slice(0, 25).map((o) => ({
                label: String(o.label || ''),
                value: String(o.value || ''),
                description: o.description ? String(o.description) : undefined,
              }))
            : undefined,
        }));
      if (mappedComps.length > 0) {
        components.push({ type: Number(row.type || 1), components: mappedComps });
      }
    }
  }

  // Extract Slash Command Interaction Metadata
  let interaction;
  const rawInter = raw.interaction_metadata || raw.interaction;
  if (rawInter && (rawInter.name || rawInter.user)) {
    const iu = rawInter.user || {};
    const iuid = iu.id ? String(iu.id) : '';
    interaction = {
      id: rawInter.id ? String(rawInter.id) : undefined,
      name: String(rawInter.name || 'command'),
      userName: String(iu.global_name || iu.username || (iuid && lookupCtx?.resolveUserName?.(iuid)) || 'User'),
      userAvatar: iu.avatar && iuid ? `https://cdn.discordapp.com/avatars/${iuid}/${iu.avatar}.png?size=32` : undefined,
      userRoleColor: iuid ? lookupCtx?.resolveMemberColor?.(iuid) : undefined,
      userGuildTag: extractGuildTag(iu) || (iuid ? lookupCtx?.resolveGuildTag?.(iuid) : undefined),
    };
  }

  const isBot = Boolean(author.bot);
  const isVerifiedBot = Boolean(author.bot && ((Number(author.public_flags || 0) & 65536) !== 0));
  const senderRoleColor = author.id ? lookupCtx?.resolveMemberColor?.(String(author.id)) : undefined;
  const senderGuildTag = extractGuildTag(author) || (author.id ? lookupCtx?.resolveGuildTag?.(String(author.id)) : undefined);

  const reactions = {};
  if (Array.isArray(raw.reactions)) {
    for (const r of raw.reactions) {
      const key = r.emoji?.id
        ? `:${r.emoji.name}:`
        : String(r.emoji?.name || '');
      if (!key) continue;
      const count = Math.max(1, Number(r.count || 1));
      reactions[key] = Array.from({ length: count }, (_, idx) =>
        idx === 0 && r.me ? '@andrex:local.protutech' : `discord_reactor_${idx}`
      );
    }
  }

  let replyTo;
  if (raw.referenced_message) {
    replyTo = {
      id: String(raw.referenced_message.id),
      sender: String(
        raw.referenced_message.author?.global_name ||
          raw.referenced_message.author?.username ||
          'Discord User'
      ),
      body: String(raw.referenced_message.content || '[Attachment]').slice(0, 140),
    };
  }

  if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
    id: `dc_${raw.id}`,
    discordMessageId: String(raw.id),
    discordGuildId: raw.guild_id ? String(raw.guild_id) : lookupCtx?.guildId,
    discordChannelId: raw.channel_id ? String(raw.channel_id) : undefined,
    roomId,
    sender: author.id ? `@dc_${author.id}:discord.bridge` : '@discord_user:discord.bridge',
    senderName: String(raw.member?.nick || author.global_name || author.username || 'Discord User'),
    senderRoleColor,
    isBot,
    isVerifiedBot,
    senderGuildTag,
    avatarUrl,
    body: body || (!mediaUrl && embeds.length === 0 && components.length === 0 ? '[Message]' : ''),
    timestamp: raw.timestamp ? Date.parse(raw.timestamp) || Date.now() : Date.now(),
    isEdited: Boolean(raw.edited_timestamp),
    mediaUrl,
    mediaType,
    embeds: embeds.length > 0 ? embeds : undefined,
    components: components.length > 0 ? components : undefined,
    interaction,
    replyTo,
    reactions: Object.keys(reactions).length > 0 ? reactions : undefined,
    source: 'discord',
  };
}

function createDiscordClientBridge({ store, broadcastEvent }) {
  let token = '';
  let ws = null;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let seq = null;
  let gatewayStatus = 'disconnected'; // 'disconnected' | 'connecting' | 'connected' | 'error'
  let lastError = null;
  let currentUser = null;
  const sessionTokenFile = store.resolvedDir ? path.join(store.resolvedDir, '.discord-session') : '';
  let manualDisconnect = false;
  let ownSessionId = '';
  let currentPresence = {
    status: 'online', // 'online' | 'idle' | 'dnd' | 'offline'
    customStatusText: '',
    customStatusEmoji: '',
  };
  const friendPresenceMap = new Map(); // discordUserId -> { presence, statusMsg }
  const knownUsersMap = new Map(); // discordUserId -> { username, globalName, avatarUrl }
  const voiceStatesByChannel = new Map();
  const guildMembersMap = new Map(); // discordGuildId -> Map<discordUserId, MatrixUser>
  const guildRolesMap = new Map(); // discordGuildId -> Map<roleId, { id, name, color, position, hoist }>
  const memberRoleColorMap = new Map(); // `${discordGuildId}:${discordUserId}` -> { color, name, position }
  const roomByIdMap = new Map();
  const roomByDiscordChannelIdMap = new Map();
  const guildByDiscordIdMap = new Map();
  const subscribedGuildsSet = new Set();

  function registerRoom(room) {
    if (!room) return;
    if (room.id) roomByIdMap.set(String(room.id), room);
    if (room.discordChannelId) roomByDiscordChannelIdMap.set(String(room.discordChannelId), room);
  }

  function registerGuild(guild) {
    if (!guild) return;
    if (guild.discordGuildId) guildByDiscordIdMap.set(String(guild.discordGuildId), guild);
  }

  function rebuildIndexes() {
    roomByIdMap.clear();
    roomByDiscordChannelIdMap.clear();
    guildByDiscordIdMap.clear();
    for (const r of store.db.rooms || []) registerRoom(r);
    for (const g of store.db.guilds || []) registerGuild(g);
    if (store.db.guildRoles && typeof store.db.guildRoles === 'object') {
      for (const [gid, rolesArr] of Object.entries(store.db.guildRoles)) {
        if (Array.isArray(rolesArr)) {
          const rMap = new Map();
          for (const r of rolesArr) {
            if (r?.id) rMap.set(String(r.id), r);
          }
          guildRolesMap.set(String(gid), rMap);
        }
      }
    }
  }
  rebuildIndexes();

  function upsertGuildRoles(discordGuildId, rolesArray) {
    const gid = String(discordGuildId || '');
    if (!gid || !Array.isArray(rolesArray)) return;
    const rMap = guildRolesMap.get(gid) || new Map();
    const compact = [];
    for (const r of rolesArray) {
      if (!r || !r.id) continue;
      const colorNum = Number(r.color || 0);
      const roleObj = {
        id: String(r.id),
        name: String(r.name || 'role'),
        color: colorNum > 0 ? `#${colorNum.toString(16).padStart(6, '0')}` : null,
        position: Number(r.position || 0),
        hoist: Boolean(r.hoist),
      };
      rMap.set(roleObj.id, roleObj);
      compact.push(roleObj);
    }
    guildRolesMap.set(gid, rMap);
    if (!store.db.guildRoles || typeof store.db.guildRoles !== 'object') {
      store.db.guildRoles = {};
    }
    store.db.guildRoles[gid] = compact;
  }

  function resolveHighestRole(discordGuildId, roleIds) {
    const gid = String(discordGuildId || '');
    if (!gid || !Array.isArray(roleIds) || roleIds.length === 0) return null;
    const rMap = guildRolesMap.get(gid);
    if (!rMap) return null;
    let bestColorRole = null;
    let bestHoistRole = null;
    for (const rid of roleIds) {
      const r = rMap.get(String(rid));
      if (!r) continue;
      if (r.color && (!bestColorRole || r.position > bestColorRole.position)) {
        bestColorRole = r;
      }
      if (r.hoist && (!bestHoistRole || r.position > bestHoistRole.position)) {
        bestHoistRole = r;
      }
    }
    if (!bestColorRole && !bestHoistRole) return null;
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
      color: bestColorRole?.color || undefined,
      name: bestHoistRole?.name || bestColorRole?.name || undefined,
      position: bestHoistRole?.position ?? bestColorRole?.position ?? 0,
    };
  }

  function upsertGuildMember(discordGuildId, rawMemberOrUser, presenceOverride) {
    const gid = String(discordGuildId || '');
    if (!gid || !rawMemberOrUser) return null;
    const u = rawMemberOrUser.user || rawMemberOrUser;
    const uid = u?.id ? String(u.id) : '';
    if (!uid) return null;
    rememberDiscordUser(u);
    const cached = knownUsersMap.get(uid);
    const displayName = String(
      rawMemberOrUser.nick ||
        u.global_name ||
        u.username ||
        cached?.globalName ||
        cached?.username ||
        `User ${uid.slice(-4)}`
    );
    const avatarUrl = u.avatar
      ? `https://cdn.discordapp.com/avatars/${uid}/${u.avatar}.png?size=64`
      : cached?.avatarUrl;
    const fp = friendPresenceMap.get(uid);
    const rawPresence = presenceOverride || fp?.presence || 'offline';
    const presence =
      rawPresence === 'online' || rawPresence === 'idle' || rawPresence === 'dnd'
        ? rawPresence
        : 'offline';
    if (!guildMembersMap.has(gid)) guildMembersMap.set(gid, new Map());
    const roleIds = Array.isArray(rawMemberOrUser.roles) ? rawMemberOrUser.roles : [];
    const highestRole = resolveHighestRole(gid, roleIds);
    const existingMember = guildMembersMap.get(gid).get(uid);
    const roleColor = highestRole?.color || existingMember?.roleColor;
    const roleName = highestRole?.name || existingMember?.roleName;
    const rolePosition = highestRole?.position ?? existingMember?.rolePosition;
    if (roleColor) {
      memberRoleColorMap.set(`${gid}:${uid}`, { color: roleColor, name: roleName, position: rolePosition });
    }
    const isBot = Boolean(u.bot || existingMember?.isBot);
    const isVerifiedBot = Boolean(
      isBot && ((Number(u.public_flags || 0) & 65536) !== 0 || existingMember?.isVerifiedBot)
    );
    const memberObj = {
      userId: `@dc_${uid}:discord.bridge`,
      displayName,
      avatarUrl,
      presence,
      discordId: uid,
      isDiscordBridged: true,
      hasProtutechApp: false,
      roleColor,
      roleName,
      rolePosition,
      isBot,
      isVerifiedBot,
      guildTag: extractGuildTag(u) || existingMember?.guildTag || knownUsersMap.get(uid)?.guildTag,
      avatarDecorationUrl: u.avatar_decoration_data?.asset
        ? `https://cdn.discordapp.com/avatar-decoration-presets/${u.avatar_decoration_data.asset}.png?size=96`
        : existingMember?.avatarDecorationUrl,
      nameplateUrl: u.collectibles?.nameplate?.asset
        ? `https://cdn.discordapp.com/assets/collectibles/${u.collectibles.nameplate.asset}static.png`
        : existingMember?.nameplateUrl,
      platform: fp?.platform || existingMember?.platform,
      platforms: fp?.platforms || existingMember?.platforms || [],
      statusMsg: fp?.statusMsg !== undefined ? fp.statusMsg : existingMember?.statusMsg,
      activityName: fp?.activity?.name || existingMember?.activityName || '',
      activityType: fp?.activity?.type ?? existingMember?.activityType ?? 0,
      activityDetails: fp?.activity
        ? [fp.activity.details, fp.activity.state].filter(Boolean).join(' — ')
        : existingMember?.activityDetails || '',
      isOwner: Boolean(guildByDiscordIdMap.get(gid)?.ownerId && guildByDiscordIdMap.get(gid)?.ownerId === uid),
    };
    guildMembersMap.get(gid).set(uid, memberObj);
    return memberObj;
  }

  function applyGuildMembersToRooms(discordGuildId) {
    const gid = String(discordGuildId || '');
    if (!gid) return;
    const map = guildMembersMap.get(gid);
    if (!map || map.size === 0) return;
    const selfUser = store.db.users['@andrex:local.protutech'];
    const memberList = [selfUser, ...Array.from(map.values())].filter(Boolean).slice(0, 500);
    if (!store.db.guildMembers || typeof store.db.guildMembers !== 'object') {
      store.db.guildMembers = {};
    }
    store.db.guildMembers[gid] = memberList;
  }

  function subscribeGuildForLiveEvents(discordGuildId, optionalChannelId) {
    const gid = String(discordGuildId || '');
    if (!ws || ws.readyState !== 1 || !gid) return false;
    const subKey = optionalChannelId ? `${gid}:${optionalChannelId}` : gid;
    if (subscribedGuildsSet.has(subKey)) return true;
    subscribedGuildsSet.add(subKey);
    try {
      const payload = {
        guild_id: gid,
        typing: true,
        threads: true,
        activities: true,
      };
      if (optionalChannelId) {
        payload.channels = {
          [String(optionalChannelId)]: [
            [0, 99],
            [100, 199],
          ],
        };
      }
      ws.send(JSON.stringify({ op: 14, d: payload }));
      return true;
    } catch {
      return false;
    }
  }

  function subscribeGuildMemberList(discordGuildId, discordChannelId) {
    return subscribeGuildForLiveEvents(discordGuildId, discordChannelId);
  }

  async function syncGuildMembers(discordGuildId, discordChannelId) {
    const gid = String(discordGuildId || '');
    if (!gid) return 0;
    if (discordChannelId) subscribeGuildMemberList(gid, discordChannelId);
    if (!token) return guildMembersMap.get(gid)?.size || 0;
    try {
      const res = await api(`/guilds/${encodeURIComponent(gid)}/members?limit=1000`, { token });
      if (res.ok && Array.isArray(res.data)) {
        for (const m of res.data) {
          upsertGuildMember(gid, m);
        }
        applyGuildMembersToRooms(gid);
        store.save();
        broadcastEvent('guild_members_delta', { guildId: `dc_guild_${gid}`, discordGuildId: gid, count: guildMembersMap.get(gid)?.size || 0 });
      }
    } catch {
      // Some servers restrict REST /members; OP 14 GW subscription still populates guildMembersMap
    }
    return guildMembersMap.get(gid)?.size || 0;
  }

  async function syncAllGuildEmojis() {
    if (!token) return { ok: false, guildCount: 0, emojiCount: 0 };
    if (!store.db.discordEmojis || typeof store.db.discordEmojis !== 'object') {
      store.db.discordEmojis = {};
    }
    const discordGuilds = (store.db.guilds || []).filter((g) => g.discordGuildId);
    let guildCount = 0;
    let emojiCount = 0;
    for (const lg of discordGuilds) {
      const gid = String(lg.discordGuildId);
      try {
        const res = await api(`/guilds/${encodeURIComponent(gid)}/emojis`, { token });
        if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
          const mapped = res.data
            .filter((e) => e && e.id && e.name)
            .map((e) => ({
              id: String(e.id),
              name: String(e.name),
              animated: Boolean(e.animated),
              managed: Boolean(e.managed),
              url: `https://cdn.discordapp.com/emojis/${e.id}.${e.animated ? 'gif' : 'webp'}?size=64&quality=lossless`,
              token: `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`,
            }));
          store.db.discordEmojis[gid] = {
            guildId: lg.id,
            discordGuildId: gid,
            guildName: lg.name || 'Discord Server',
            guildIcon: lg.iconUrl,
            emojis: mapped,
          };
          guildCount += 1;
          emojiCount += mapped.length;
        }
      } catch {
        // Ignore per-guild emoji fetch errors
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (guildCount > 0) {
      store.save();
      broadcastEvent('rooms_updated', { source: 'sync_all_emojis', guildCount, emojiCount });
    }
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: true, guildCount, emojiCount };
  }

  function rememberDiscordUser(u) {
    if (!u || !u.id) return;
    const id = String(u.id);
    const existing = knownUsersMap.get(id) || {};
    const username = u.username ? String(u.username) : existing.username || '';
    const globalName = u.global_name
      ? String(u.global_name)
      : existing.globalName || username;
    const avatarUrl = u.avatar
      ? `https://cdn.discordapp.com/avatars/${id}/${u.avatar}.png?size=64`
      : existing.avatarUrl;
    const guildTag = extractGuildTag(u) || existing.guildTag;
    knownUsersMap.set(id, { username, globalName, avatarUrl, guildTag });
  }

  function resolveUserInfo(discordUserId) {
    const id = String(discordUserId || '');
    if (!id) return null;
    if (currentUser && String(currentUser.id) === id) {
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
        username: currentUser.username,
        globalName: currentUser.globalName || currentUser.username,
        avatarUrl: currentUser.avatar || undefined,
      };
    }
    const cached = knownUsersMap.get(id);
    if (cached && (cached.globalName || cached.username)) return cached;
    for (const r of store.db.rooms || []) {
      for (const m of r.members || []) {
        if (String(m.discordId || '') === id || m.userId === `@dc_${id}:discord.bridge`) {
          const info = {
            username: m.displayName || '',
            globalName: m.displayName || '',
            avatarUrl: m.avatarUrl,
          };
          knownUsersMap.set(id, info);
          return info;
        }
      }
    }
    return null;
  }

  function createLookupCtx(guildId) {
    const gid = guildId ? String(guildId) : '';
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
      guildId: gid || undefined,
      resolveUserName: (id) => {
        if (gid) {
          const gm = guildMembersMap.get(gid)?.get(String(id));
          if (gm?.displayName) return gm.displayName;
        }
        const info = resolveUserInfo(id);
        return info?.globalName || info?.username || null;
      },
      resolveChannelName: (chId) => {
        const r = roomByDiscordChannelIdMap.get(String(chId)) || (store.db.rooms || []).find((rm) => String(rm.discordChannelId || '') === String(chId));
        return r?.name || null;
      },
      resolveRole: (roleId) => {
        if (!gid) return null;
        return guildRolesMap.get(gid)?.get(String(roleId)) || null;
      },
      resolveMemberColor: (uid) => {
        if (!gid) return undefined;
        return memberRoleColorMap.get(`${gid}:${uid}`)?.color || guildMembersMap.get(gid)?.get(String(uid))?.roleColor;
      },
      resolveGuildTag: (uid) => resolveUserInfo(uid)?.guildTag,
    };
  }

  function normalizeMessageWithContext(raw, roomId, guildIdOverride) {
    if (raw?.author) rememberDiscordUser(raw.author);
    if (Array.isArray(raw?.mentions)) {
      for (const m of raw.mentions) rememberDiscordUser(m);
    }
    const gid = raw?.guild_id || guildIdOverride || roomByIdMap.get(roomId)?.discordGuildId;
    if (gid && raw?.author?.id && Array.isArray(raw?.member?.roles)) {
      const hr = resolveHighestRole(gid, raw.member.roles);
      if (hr?.color) {
        memberRoleColorMap.set(`${gid}:${raw.author.id}`, hr);
      }
    }
    return normalizeDiscordMessage(raw, roomId, createLookupCtx(gid));
  }

  function normalizePresenceStatus(raw) {
    const s = String(raw || '').toLowerCase();
    if (s === 'dnd') return 'dnd';
    if (s === 'idle') return 'idle';
    if (s === 'invisible' || s === 'offline') return 'offline';
    return 'online';
  }

  function applyOwnDiscordStatus({ status, customStatusText, customStatusEmoji }, shouldBroadcast = true) {
    if (status !== undefined) {
      currentPresence.status = normalizePresenceStatus(status);
    }
    if (customStatusText !== undefined) {
      currentPresence.customStatusText = String(customStatusText || '');
    }
    if (customStatusEmoji !== undefined) {
      currentPresence.customStatusEmoji = String(customStatusEmoji || '');
    }
    if (store.db.settings) {
      store.db.settings.status = currentPresence.status;
      store.db.settings.customStatusText = currentPresence.customStatusText;
      store.db.settings.customStatusEmoji = currentPresence.customStatusEmoji;
    }
    const localUser = store.db.users['@andrex:local.protutech'];
    if (localUser) {
      localUser.presence = currentPresence.status;
      localUser.statusMsg = currentPresence.customStatusText;
    }
    if (currentUser?.id) {
      const ownKey = String(currentUser.id);
      const ownMxid = `@dc_${ownKey}:discord.bridge`;
      for (const gMap of guildMembersMap.values()) {
        const gm = gMap.get(ownKey);
        if (gm) {
          gm.presence = currentPresence.status;
          gm.statusMsg = currentPresence.customStatusText;
        }
      }
      if (store.db.guildMembers) {
        for (const arr of Object.values(store.db.guildMembers)) {
          if (!Array.isArray(arr)) continue;
          const gm = arr.find((m) => String(m.discordId || '') === ownKey || m.userId === ownMxid);
          if (gm) {
            gm.presence = currentPresence.status;
            gm.statusMsg = currentPresence.customStatusText;
          }
        }
      }
    }
    store.save();
    if (shouldBroadcast) {
      broadcastEvent('discord_user_status', { ...currentPresence });
      broadcastEvent('presence', {
        userId: '@andrex:local.protutech',
        presence: currentPresence.status,
        statusMsg: currentPresence.customStatusText,
      });
      if (currentUser?.id) {
        broadcastEvent('presence', {
          userId: `@dc_${currentUser.id}:discord.bridge`,
          discordId: String(currentUser.id),
          presence: currentPresence.status,
          statusMsg: currentPresence.customStatusText,
        });
      }
    }
  }

  function applyFriendDiscordPresence(discordUserId, rawStatus, activities, shouldBroadcast = true, clientStatus = null) {
    if (!discordUserId) return;
    const key = String(discordUserId);
    const mappedStatus = normalizePresenceStatus(rawStatus);
    const customAct = Array.isArray(activities) ? activities.find((a) => a && a.type === 4) : null;
    const gameAct = Array.isArray(activities)
      ? activities.find(
          (a) =>
            a &&
            (a.type === 0 || a.type === 1 || a.type === 2 || a.type === 3 || a.type === 5) &&
            a.name
        )
      : null;
    const activity = gameAct
      ? {
          name: String(gameAct.name),
          type: Number(gameAct.type || 0),
          details: gameAct.details ? String(gameAct.details) : undefined,
          state: gameAct.state ? String(gameAct.state) : undefined,
        }
      : Array.isArray(activities)
        ? null
        : undefined;
    const activityDetails = activity
      ? [activity.details, activity.state].filter(Boolean).join(' — ')
      : '';
    const statusMsg = customAct
      ? [customAct.emoji?.name, customAct.state].filter(Boolean).join(' ').trim()
      : undefined;
    const platforms = [];
    if (mappedStatus !== 'offline' && clientStatus && typeof clientStatus === 'object') {
      if (clientStatus.desktop && clientStatus.desktop !== 'offline') platforms.push('desktop');
      if (clientStatus.mobile && clientStatus.mobile !== 'offline') platforms.push('mobile');
      if (clientStatus.web && clientStatus.web !== 'offline') platforms.push('web');
    }
    const platform =
      mappedStatus === 'offline'
        ? undefined
        : platforms.includes('mobile')
          ? 'mobile'
          : platforms[0] || undefined;
    const prevFp = friendPresenceMap.get(key);
    const changed =
      !prevFp ||
      prevFp.presence !== mappedStatus ||
      (statusMsg !== undefined && prevFp.statusMsg !== statusMsg) ||
      (activity !== undefined && prevFp.activity?.name !== activity?.name) ||
      JSON.stringify(prevFp.platforms || []) !== JSON.stringify(platforms);
    friendPresenceMap.set(key, {
      presence: mappedStatus,
      statusMsg: mappedStatus === 'offline' ? undefined : statusMsg !== undefined ? statusMsg : prevFp?.statusMsg,
      platform,
      platforms,
      activity: mappedStatus === 'offline' ? null : activity !== undefined ? activity : prevFp?.activity || null,
    });
    const targetMxid = `@dc_${key}:discord.bridge`;
    for (const gMap of guildMembersMap.values()) {
      const gm = gMap.get(key);
      if (gm) {
        gm.presence = mappedStatus;
        if (statusMsg !== undefined) gm.statusMsg = statusMsg;
        if (platform) gm.platform = platform;
        if (activity !== undefined) {
          gm.activityName = activity?.name || '';
          gm.activityType = activity?.type ?? 0;
          gm.activityDetails = activityDetails;
        }
      }
    }
    if (store.db.guildMembers) {
      for (const arr of Object.values(store.db.guildMembers)) {
        if (!Array.isArray(arr)) continue;
        const gm = arr.find((m) => String(m.discordId || '') === key || m.userId === targetMxid);
        if (gm) {
          gm.presence = mappedStatus;
          if (statusMsg !== undefined) gm.statusMsg = statusMsg;
          if (platform) gm.platform = platform;
          if (activity !== undefined) {
            gm.activityName = activity?.name || '';
            gm.activityType = activity?.type ?? 0;
            gm.activityDetails = activityDetails;
          }
        }
      }
    }
    for (const room of store.db.rooms || []) {
      if (!room.isDirect && !room.isGroupChat) continue;
      if (!Array.isArray(room.members)) continue;
      for (const m of room.members) {
        if (String(m.discordId || '') === key || m.userId === targetMxid) {
          m.presence = mappedStatus;
          if (statusMsg !== undefined) m.statusMsg = statusMsg;
          if (platform) m.platform = platform;
          if (activity !== undefined) {
            m.activityName = activity?.name || '';
            m.activityType = activity?.type ?? 0;
          }
        }
      }
    }
    if (changed && shouldBroadcast) {
      broadcastEvent('presence', {
        userId: targetMxid,
        discordId: key,
        presence: mappedStatus,
        statusMsg,
        platform,
      });
    }
  }

  async function api(endpoint, options = {}, attempt = 0) {
    const activeToken = options.token || token;
    if (!activeToken) return { ok: false, status: 401, data: null };
    try {
      const res = await fetch(`${DISCORD_API_BASE}${endpoint}`, {
        method: options.method || 'GET',
        headers: {
          Authorization: activeToken,
          'Content-Type': 'application/json',
          ...(options.headers || {}),
        },
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (res.status === 204) {
        if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: true, status: 204, data: null };
      }
      const data = await res.json().catch(() => null);
      if (res.status === 429 && attempt < 2) {
        const retrySec = Number(data?.retry_after || 1);
        const waitMs = Math.max(250, Math.min(3500, Math.ceil(retrySec * 1000) + 100));
        await new Promise((r) => setTimeout(r, waitMs));
        return api(endpoint, options, attempt + 1);
      }
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: res.ok, status: res.status, data };
    } catch (err) {
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: false, status: 0, data: { message: err?.message || 'Network error' } };
    }
  }

  function clearTimers() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function disconnect() {
    manualDisconnect = true;
    token = '';
    if (sessionTokenFile) {
      try {
        if (fs.existsSync(sessionTokenFile)) fs.unlinkSync(sessionTokenFile);
      } catch {
        // Ignore
      }
    }
    gatewayStatus = 'disconnected';
    lastError = null;
    currentUser = null;
    seq = null;
    if (clearAllDiscordActiveCalls()) {
      store.save();
      broadcastEvent('rooms_updated', { source: 'discord_disconnect' });
    }
    clearTimers();
    if (ws) {
      try {
        ws.close(1000, 'Client disconnect');
      } catch {
        // Ignore close errors
      }
      ws = null;
    }
  }

  function clearAllDiscordActiveCalls() {
    voiceStatesByChannel.clear();
    let cleared = false;
    for (const room of store.db.rooms || []) {
      if ((room.discordChannelId || room.syncSource === 'discord') && room.activeCall) {
        delete room.activeCall;
        cleared = true;
      }
    }
    return cleared;
  }

  // Wipe any stale activeCall persisted from a previous session on boot
  if (clearAllDiscordActiveCalls()) {
    store.save();
  }

  function syncRoomActiveCall(channelId, ringing = false) {
    if (!channelId) return null;
    const room = findRoomByDiscordChannelId(channelId);
    if (!room) return null;
    const participants = Array.from((voiceStatesByChannel.get(String(channelId)) || new Map()).values());
    if (participants.length > 0) {
      room.activeCall = {
        participants,
        startedAt: room.activeCall?.startedAt || Date.now(),
        ringing,
      };
    } else {
      delete room.activeCall;
    }
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { roomId: room.id, channelId: String(channelId), activeCall: room.activeCall || null };
  }

  function applyVoiceStateEntry(vs, usersMap) {
    if (!vs || !vs.user_id) return null;
    const chId = vs.channel_id ? String(vs.channel_id) : null;
    const uid = String(vs.user_id);
    const affectedChannels = new Set();
    for (const [existingCh, map] of voiceStatesByChannel.entries()) {
      if (map.has(uid) && existingCh !== chId) {
        map.delete(uid);
        affectedChannels.add(existingCh);
      }
    }
    if (chId) {
      if (!voiceStatesByChannel.has(chId)) voiceStatesByChannel.set(chId, new Map());
      const uObj = vs.member?.user || (usersMap ? usersMap.get(uid) : null);
      if (uObj) rememberDiscordUser(uObj);
      const resolved = resolveUserInfo(uid);
      const avatarUrl = uObj?.avatar
        ? `https://cdn.discordapp.com/avatars/${uid}/${uObj.avatar}.png?size=64`
        : resolved?.avatarUrl;
      const displayName = String(
        uObj?.global_name ||
          uObj?.username ||
          resolved?.globalName ||
          resolved?.username ||
          `User ${uid.slice(-4)}`
      );
      const guildIdStr = vs.guild_id ? String(vs.guild_id) : undefined;
      const isStreaming = Boolean(vs.self_stream);
      const streamKey = isStreaming
        ? guildIdStr
          ? `guild:${guildIdStr}:${chId}:${uid}`
          : `call:${chId}:${uid}`
        : undefined;
      voiceStatesByChannel.get(chId).set(uid, {
        userId: uid,
        username: displayName,
        avatarUrl,
        selfMute: Boolean(vs.self_mute || vs.mute),
        selfDeaf: Boolean(vs.self_deaf || vs.deaf),
        selfVideo: Boolean(vs.self_video),
        selfStream: isStreaming,
        streamKey,
        guildId: guildIdStr,
        channelId: chId,
      });
      affectedChannels.add(chId);
    } else {
      for (const room of store.db.rooms || []) {
        if (room.activeCall && Array.isArray(room.activeCall.participants)) {
          const before = room.activeCall.participants.length;
          room.activeCall.participants = room.activeCall.participants.filter(
            (p) => String(p.userId) !== uid
          );
          if (room.activeCall.participants.length !== before) {
            if (room.activeCall.participants.length === 0) {
              delete room.activeCall;
            }
          }
        }
      }
    }
    for (const cid of affectedChannels) {
      syncRoomActiveCall(cid);
    }
    return chId;
  }

  function findRoomByDiscordChannelId(channelId) {
    if (!channelId) return null;
    const key = String(channelId);
    const cached = roomByDiscordChannelIdMap.get(key);
    if (cached) return cached;
    const found = store.db.rooms.find((r) => String(r.discordChannelId || '') === key) || null;
    if (found) registerRoom(found);
    return found;
  }

  function snowflakeToMs(snowflake) {
    if (!snowflake) return Date.now();
    try {
      return Number((BigInt(String(snowflake)) >> 22n) + 1420070400000n);
    } catch {
      return Date.now();
    }
  }

  function upsertDiscordGuildFromGateway(g) {
    if (!g || !g.id) return false;
    const props = g.properties || g;
    const gId = `dc_guild_${g.id}`;
    const iconHash = props.icon || g.icon;
    const iconUrl = iconHash ? `https://cdn.discordapp.com/icons/${g.id}/${iconHash}.png` : undefined;
    const guildName = String(props.name || g.name || 'Discord Server');
    let localGuild = store.db.guilds.find((lg) => lg.id === gId || lg.discordGuildId === String(g.id));
    if (!localGuild) {
      localGuild = {
        id: gId,
        name: guildName,
        iconUrl,
        hasVoice: true,
        isAlwaysSynced: true,
        serverKind: 'discord',
        discordGuildId: String(g.id),
        ownerId: g.owner_id || props.owner_id ? String(g.owner_id || props.owner_id) : undefined,
      };
      store.db.guilds.push(localGuild);
      registerGuild(localGuild);
    } else {
      localGuild.name = guildName;
      if (iconUrl) localGuild.iconUrl = iconUrl;
      if (g.owner_id || props.owner_id) localGuild.ownerId = String(g.owner_id || props.owner_id);
      localGuild.isAlwaysSynced = true;
      registerGuild(localGuild);
    }

    if (Array.isArray(g.roles) && g.roles.length > 0) {
      upsertGuildRoles(g.id, g.roles);
    }

    // Clone ALL custom emojis from this Discord server 1:1 into store.db.discordEmojis (including animated & Nitro)
    if (Array.isArray(g.emojis) && g.emojis.length > 0) {
      if (!store.db.discordEmojis || typeof store.db.discordEmojis !== 'object') {
        store.db.discordEmojis = {};
      }
      store.db.discordEmojis[String(g.id)] = {
        guildId: localGuild.id,
        discordGuildId: String(g.id),
        guildName,
        guildIcon: iconUrl,
        emojis: g.emojis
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

    const rawThreads = Array.isArray(g.threads)
      ? g.threads.filter((t) => t && !t.thread_metadata?.archived).slice(0, 15)
      : [];
    const channels = [
      ...(Array.isArray(g.channels) ? g.channels : []),
      ...rawThreads,
    ];
    if (channels.length > 0) {
      const cats = new Map();
      for (const c of channels) {
        if (c.type === 4) cats.set(c.id, c.name);
      }
      const allowedTypes = new Set([0, 2, 5, 10, 11, 12, 13, 15, 16]);
      for (const ch of channels) {
        if (!allowedTypes.has(Number(ch.type))) continue;
        const roomId = `!dc_${ch.id}:discord.bridge`;
        const isVoice = ch.type === 2 || ch.type === 13;
        const existingRoom =
          roomByIdMap.get(roomId) || roomByDiscordChannelIdMap.get(String(ch.id));
        const channelMeta = {
          name: String(ch.name || 'channel'),
          topic: ch.topic ? String(ch.topic) : undefined,
          isVoice,
          guildId: localGuild.id,
          guildName: localGuild.name,
          categoryId: ch.parent_id || undefined,
          categoryName: ch.parent_id ? cats.get(ch.parent_id) : undefined,
          bitrate: isVoice && ch.bitrate ? Math.max(8, Math.min(384, Math.round(ch.bitrate / 1000))) : undefined,
          userLimit: isVoice && typeof ch.user_limit === 'number' ? ch.user_limit : undefined,
          slowmodeSeconds: !isVoice && typeof ch.rate_limit_per_user === 'number' ? ch.rate_limit_per_user : 0,
          nsfw: Boolean(ch.nsfw),
        };
        if (!existingRoom) {
          const newRoom = {
            id: roomId,
            ...channelMeta,
            isDirect: false,
            isGroupChat: false,
            isSynced: true,
            syncSource: 'discord',
            serverKind: 'discord',
            discordGuildId: String(g.id),
            discordChannelId: String(ch.id),
            members: [],
            unreadCount: 0,
            lastMessageTimestamp: ch.last_message_id ? snowflakeToMs(ch.last_message_id) : Date.now(),
          };
          store.db.rooms.push(newRoom);
          registerRoom(newRoom);
        } else {
          Object.assign(existingRoom, channelMeta);
          registerRoom(existingRoom);
        }
      }
    }
    if (Array.isArray(g.members)) {
      for (const m of g.members) {
        upsertGuildMember(g.id, m);
      }
    }
    if (Array.isArray(g.presences)) {
      for (const p of g.presences) {
        if (p?.user?.id || p?.user_id) {
          upsertGuildMember(g.id, p.user || { id: p.user_id }, p.status);
        }
      }
    }
    applyGuildMembersToRooms(String(g.id));
    return true;
  }

  function upsertDiscordPrivateChannel(dm, usersMap) {
    if (!dm || !dm.id || (dm.type !== 1 && dm.type !== 3)) return false;
    const isGroup = dm.type === 3;
    let recipients = Array.isArray(dm.recipients) ? dm.recipients : [];
    if (recipients.length === 0 && Array.isArray(dm.recipient_ids) && usersMap) {
      recipients = dm.recipient_ids.map((id) => usersMap.get(String(id))).filter(Boolean);
    }
    const primary = recipients[0];
    const displayName = isGroup
      ? String(
          dm.name ||
            recipients
              .map((u) => u.global_name || u.username)
              .filter(Boolean)
              .join(', ') ||
            'Discord Group'
        )
      : String(primary?.global_name || primary?.username || 'Discord DM');
    const avatarUrl = isGroup
      ? dm.icon
        ? `https://cdn.discordapp.com/channel-icons/${dm.id}/${dm.icon}.png`
        : undefined
      : primary?.avatar
        ? `https://cdn.discordapp.com/avatars/${primary.id}/${primary.avatar}.png`
        : undefined;
    const mappedMembers = recipients.map((u) => {
      const cachedP = friendPresenceMap.get(String(u.id));
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
        userId: `@dc_${u.id}:discord.bridge`,
        displayName: String(u.global_name || u.username || 'Discord User'),
        avatarUrl: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png` : undefined,
        presence: cachedP?.presence || 'offline',
        statusMsg: cachedP?.statusMsg,
        discordId: String(u.id),
        isDiscordBridged: true,
        hasProtutechApp: false,
      };
    });
    const lastTs = dm.last_message_id ? snowflakeToMs(dm.last_message_id) : 0;
    const roomId = `!dc_dm_${dm.id}:discord.bridge`;
    const existingDm =
      roomByIdMap.get(roomId) || roomByDiscordChannelIdMap.get(String(dm.id));
    if (!existingDm) {
      store.db.rooms.push({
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
        members: [store.db.users['@andrex:local.protutech'], ...mappedMembers].filter(Boolean),
        unreadCount: 0,
        lastMessageTimestamp: lastTs,
      });
      if (!store.db.messages[roomId]) store.db.messages[roomId] = [];
    } else {
      existingDm.name = displayName;
      if (avatarUrl) existingDm.avatarUrl = avatarUrl;
      existingDm.lastMessageTimestamp = lastTs;
      if (mappedMembers.length > 0) {
        existingDm.members = [store.db.users['@andrex:local.protutech'], ...mappedMembers].filter(Boolean);
      }
    }
    return true;
  }

  function handleDispatch(eventName, d) {
    if (!d || typeof d !== 'object') return;

    if (eventName === 'READY') {
      gatewayStatus = 'connected';
      lastError = null;
      ownSessionId = String(d.session_id || '');
      if (d.user) {
        currentUser = {
          id: String(d.user.id),
          username: String(d.user.username || ''),
          globalName: String(d.user.global_name || d.user.username || ''),
          avatar: d.user.avatar
            ? `https://cdn.discordapp.com/avatars/${d.user.id}/${d.user.avatar}.png?size=64`
            : null,
        };
      }

      // Immediately sync ALL servers, channels, DMs & Group Chats from Gateway READY (zero REST rate limits!)
      const usersMap = new Map();
      if (Array.isArray(d.users)) {
        for (const u of d.users) {
          if (u?.id) {
            usersMap.set(String(u.id), u);
            rememberDiscordUser(u);
          }
        }
      }
      let hydratedAny = false;
      if (Array.isArray(d.guilds)) {
        for (const g of d.guilds) {
          if (upsertDiscordGuildFromGateway(g)) hydratedAny = true;
        }
      }
      if (Array.isArray(d.private_channels)) {
        for (const dm of d.private_channels) {
          if (upsertDiscordPrivateChannel(dm, usersMap)) hydratedAny = true;
        }
      }
      if (hydratedAny) {
        store.save();
        broadcastEvent('rooms_updated', { source: 'gateway_ready' });
      }

      // Sync YOUR real Discord status & custom status from Gateway READY (Protobuf v10 + legacy fallback)
      const protoStatus = decodeUserSettingsProtoStatus(d.user_settings_proto);
      const settingsStatus = protoStatus?.status || d.user_settings?.status;
      const extSession = Array.isArray(d.sessions)
        ? d.sessions.find((s) => s && s.session_id !== ownSessionId && s.status) || d.sessions[0]
        : null;
      const sessionStatus = extSession?.status;
      const cs = d.user_settings?.custom_status;
      applyOwnDiscordStatus({
        status: settingsStatus || sessionStatus || currentPresence.status,
        customStatusText:
          protoStatus?.customStatusText !== undefined
            ? protoStatus.customStatusText
            : cs?.text !== undefined
              ? String(cs.text || '')
              : currentPresence.customStatusText,
        customStatusEmoji:
          protoStatus?.customStatusEmoji !== undefined
            ? protoStatus.customStatusEmoji
            : cs?.emoji_name !== undefined
              ? String(cs.emoji_name || '')
              : currentPresence.customStatusEmoji,
      });
      if (ws && ws.readyState === 1) {
        try {
          const dcStatus = currentPresence.status === 'offline' ? 'invisible' : currentPresence.status;
          ws.send(
            JSON.stringify({
              op: 3,
              d: {
                since: dcStatus === 'idle' ? Date.now() : 0,
                activities: [],
                status: dcStatus,
                afk: dcStatus === 'idle',
              },
            })
          );
        } catch {
          // Ignore transient WS send error
        }
      }

      // Clear stale presences from previous session before ingesting fresh READY presences
      friendPresenceMap.clear();
      if (store.db.guildMembers) {
        for (const arr of Object.values(store.db.guildMembers)) {
          if (!Array.isArray(arr)) continue;
          for (const m of arr) {
            if (m && m.userId !== '@andrex:local.protutech' && (!currentUser?.id || String(m.discordId || '') !== String(currentUser.id))) {
              m.presence = 'offline';
              m.platform = undefined;
              m.platforms = [];
              m.activityName = '';
              m.activityDetails = '';
            }
          }
        }
      }
      for (const rm of store.db.rooms || []) {
        if (!rm?.isDirect && !rm?.isGroupChat) continue;
        for (const m of rm.members || []) {
          if (m && m.userId !== '@andrex:local.protutech' && (!currentUser?.id || String(m.discordId || '') !== String(currentUser.id))) {
            m.presence = 'offline';
            m.platform = undefined;
            m.platforms = [];
            m.activityName = '';
            m.activityDetails = '';
          }
        }
      }

      // Sync friends' & DM contacts' real Discord presences from Gateway READY
      const ingestPresenceList = (list) => {
        if (!Array.isArray(list)) return;
        for (const p of list) {
          if (!p || typeof p !== 'object') continue;
          const uid = p.user?.id || p.user_id;
          if (uid) applyFriendDiscordPresence(uid, p.status, p.activities, false, p.client_status);
        }
      };
      ingestPresenceList(d.presences);
      ingestPresenceList(d.merged_presences?.friends);
      if (Array.isArray(d.merged_presences?.guilds)) {
        for (const guildPresences of d.merged_presences.guilds) {
          ingestPresenceList(guildPresences);
        }
      }
      clearAllDiscordActiveCalls();
      if (Array.isArray(d.guilds)) {
        for (const g of d.guilds) {
          ingestPresenceList(g?.presences);
          if (Array.isArray(g?.voice_states)) {
            for (const vs of g.voice_states) {
              applyVoiceStateEntry({ ...vs, guild_id: vs.guild_id || g.id }, usersMap);
            }
          }
        }
      }
      if (Array.isArray(d.calls)) {
        for (const c of d.calls) {
          if (c?.channel_id && !c.unavailable) {
            if (Array.isArray(c.voice_states)) {
              for (const vs of c.voice_states) {
                applyVoiceStateEntry({ ...vs, channel_id: c.channel_id }, usersMap);
              }
            }
            syncRoomActiveCall(c.channel_id, Array.isArray(c.ringing) && c.ringing.length > 0);
          }
        }
      }
      store.save();
      broadcastEvent('rooms_updated', { source: 'gateway_presences' });
      broadcastEvent('discord_status', getStatus());

      // Auto-subscribe priority guilds (Polar Ice Caps, voice-active guilds, and top 20 guilds) via OP 14 so live streams & voice states flow immediately
      void (async () => {
        try {
          const allGuilds = Array.isArray(store.db.guilds) ? store.db.guilds.filter((g) => g.discordGuildId) : [];
          const priority = [];
          const rest = [];
          for (const g of allGuilds) {
            if (/polar\s*ice/i.test(String(g.name || ''))) {
              priority.push(g);
            } else {
              rest.push(g);
            }
          }
          const toSubscribe = [...priority, ...rest].slice(0, 25);
          for (const g of toSubscribe) {
            if (!ws || ws.readyState !== 1) break;
            subscribeGuildForLiveEvents(g.discordGuildId);
            await new Promise((r) => setTimeout(r, 60));
          }
        } catch {
          // Ignore subscription warmup errors
        }
      })();

      // Auto-paginate /users/@me/guilds?limit=200 in background so 100% of servers (even lazy/unavailable ones) are ALWAYS synced!
      void (async () => {
        try {
          if (!token) return;
          let afterId = null;
          let addedAny = false;
          for (let page = 0; page < 10; page += 1) {
            const qs = afterId
              ? `/users/@me/guilds?limit=200&after=${encodeURIComponent(afterId)}`
              : '/users/@me/guilds?limit=200';
            const res = await api(qs, { token });
            if (!res.ok || !Array.isArray(res.data) || res.data.length === 0) break;
            for (const g of res.data) {
              if (upsertDiscordGuildFromGateway(g)) addedAny = true;
            }
            if (res.data.length < 200) break;
            afterId = res.data[res.data.length - 1]?.id;
            if (!afterId) break;
          }
          if (addedAny) {
            store.save();
            broadcastEvent('rooms_updated', { source: 'auto_rest_guilds' });
          }

          // Hydrate channels for any Discord guild that still has 0 channels in store.db.rooms
          const guildsMissingChannels = (store.db.guilds || []).filter(
            (lg) =>
              lg.discordGuildId &&
              !(store.db.rooms || []).some((r) => String(r.discordGuildId || '') === String(lg.discordGuildId))
          );
          let syncedChannelsCount = 0;
          for (const lg of guildsMissingChannels) {
            if (!token) break;
            try {
              const chRes = await api(`/guilds/${encodeURIComponent(lg.discordGuildId)}/channels`, { token });
              if (chRes.ok && Array.isArray(chRes.data)) {
                upsertDiscordGuildFromGateway({ id: lg.discordGuildId, name: lg.name, channels: chRes.data });
                syncedChannelsCount += 1;
                if (syncedChannelsCount % 5 === 0) {
                  store.save();
                  broadcastEvent('rooms_updated', { source: 'auto_rest_channels' });
                }
              }
            } catch {
              // Ignore per-guild channel fetch errors
            }
            await new Promise((r) => setTimeout(r, 180));
          }
          if (syncedChannelsCount > 0) {
            store.save();
            broadcastEvent('rooms_updated', { source: 'auto_rest_channels_done' });
          }

          // Clone 100% of custom emojis (including Nitro animated) across all guilds
          await syncAllGuildEmojis();
        } catch (err) {
          console.error('[DiscordBridge] Auto REST guild sync error:', err);
        }
      })();
      return;
    }

    if (eventName === 'READY_SUPPLEMENTAL') {
      // Discord Gateway v10 with capabilities sends all live friend & guild presences, voice_states, and calls here!
      const ingestSupplemental = (list) => {
        if (!Array.isArray(list)) return 0;
        let count = 0;
        for (const p of list) {
          if (!p || typeof p !== 'object') continue;
          const uid = p.user?.id || p.user_id;
          if (uid) {
            applyFriendDiscordPresence(uid, p.status, p.activities, false, p.client_status);
            count += 1;
          }
        }
        return count;
      };
      let updated = 0;
      updated += ingestSupplemental(d.merged_presences?.friends);
      if (Array.isArray(d.merged_presences?.guilds)) {
        for (const guildPresences of d.merged_presences.guilds) {
          updated += ingestSupplemental(guildPresences);
        }
      }
      if (Array.isArray(d.lazy_private_channels)) {
        for (const dm of d.lazy_private_channels) {
          if (upsertDiscordPrivateChannel(dm, null)) updated += 1;
        }
      }
      if (Array.isArray(d.guilds)) {
        for (const g of d.guilds) {
          if (Array.isArray(g?.voice_states)) {
            for (const vs of g.voice_states) {
              applyVoiceStateEntry({ ...vs, guild_id: vs.guild_id || g.id }, null);
              updated += 1;
            }
          }
        }
      }
      if (Array.isArray(d.calls)) {
        for (const c of d.calls) {
          if (c?.channel_id && !c.unavailable) {
            if (Array.isArray(c.voice_states)) {
              for (const vs of c.voice_states) {
                applyVoiceStateEntry({ ...vs, channel_id: c.channel_id }, null);
                updated += 1;
              }
            }
            syncRoomActiveCall(c.channel_id, Array.isArray(c.ringing) && c.ringing.length > 0);
          }
        }
      }
      if (updated > 0) {
        store.save();
        broadcastEvent('rooms_updated', { source: 'ready_supplemental', count: updated });
      }
      return;
    }

    if (eventName === 'SESSIONS_REPLACE') {
      const sessions = Array.isArray(d) ? d : [];
      const externalSessions = sessions.filter((s) => s && s.session_id !== ownSessionId);
      const pool = externalSessions.length > 0 ? externalSessions : sessions;
      if (pool.length > 0) {
        const prio = { dnd: 4, online: 3, idle: 2, invisible: 1, offline: 0 };
        const best = [...pool].sort((a, b) => (prio[b?.status] || 0) - (prio[a?.status] || 0))[0];
        const customAct = Array.isArray(best?.activities)
          ? best.activities.find((a) => a && a.type === 4)
          : null;
        applyOwnDiscordStatus({
          ...(best?.status ? { status: best.status } : {}),
          ...(customAct
            ? {
                customStatusText: String(customAct.state || ''),
                customStatusEmoji: String(customAct.emoji?.name || ''),
              }
            : externalSessions.length > 0
              ? { customStatusText: '', customStatusEmoji: '' }
              : {}),
        });
        if (externalSessions.length > 0 && best?.status && ws && ws.readyState === 1) {
          try {
            const dcStatus = best.status === 'offline' ? 'invisible' : best.status;
            ws.send(
              JSON.stringify({
                op: 3,
                d: {
                  since: dcStatus === 'idle' ? Date.now() : 0,
                  activities: customAct ? [customAct] : [],
                  status: dcStatus,
                  afk: dcStatus === 'idle',
                },
              })
            );
          } catch {
            // Ignore
          }
        }
      }
      return;
    }

    if (eventName === 'USER_SETTINGS_PROTO_UPDATE') {
      const protoB64 = typeof d.settings === 'string' ? d.settings : d.settings?.proto;
      const decoded = decodeUserSettingsProtoStatus(protoB64);
      if (decoded) {
        applyOwnDiscordStatus(decoded);
      }
      return;
    }

    if (eventName === 'USER_SETTINGS_UPDATE') {
      const patch = {};
      if (d.status !== undefined) patch.status = d.status;
      if (d.custom_status !== undefined) {
        patch.customStatusText = d.custom_status?.text ? String(d.custom_status.text) : '';
        patch.customStatusEmoji = d.custom_status?.emoji_name ? String(d.custom_status.emoji_name) : '';
      }
      if (Object.keys(patch).length > 0) {
        applyOwnDiscordStatus(patch);
      }
      return;
    }

    if (eventName === 'PRESENCE_UPDATE') {
      const uid = d.user?.id || d.user_id;
      if (uid && currentUser && String(uid) === String(currentUser.id)) {
        const customAct = Array.isArray(d.activities) ? d.activities.find((a) => a && a.type === 4) : null;
        applyOwnDiscordStatus({
          status: d.status,
          customStatusText: customAct ? String(customAct.state || '') : '',
          customStatusEmoji: customAct ? String(customAct.emoji?.name || '') : '',
        });
      } else if (uid) {
        applyFriendDiscordPresence(uid, d.status, d.activities, true, d.client_status);
        const gameAct = Array.isArray(d.activities) ? d.activities.find((a) => a && a.type === 0 && a.name) : null;
        if (gameAct) {
          broadcastEvent('discord_game_activity', {
            userId: String(uid),
            gameName: String(gameAct.name),
            platform: String(gameAct.platform || d.client_status?.desktop ? 'desktop' : 'console'),
            details: gameAct.details ? String(gameAct.details) : '',
            state: gameAct.state ? String(gameAct.state) : '',
            updatedAt: Date.now(),
          });
        }
      }
      return;
    }

    if (eventName === 'READY_SUPPLEMENTAL') {
      const ingestSuppPresenceList = (list) => {
        if (!Array.isArray(list)) return;
        for (const p of list) {
          if (!p || typeof p !== 'object') continue;
          const uid = p.user?.id || p.user_id;
          if (uid) applyFriendDiscordPresence(uid, p.status, p.activities, false, p.client_status);
        }
      };
      ingestSuppPresenceList(d.merged_presences?.friends);
      if (Array.isArray(d.merged_presences?.guilds)) {
        for (const guildPresences of d.merged_presences.guilds) {
          ingestSuppPresenceList(guildPresences);
        }
      }
      if (Array.isArray(d.guilds)) {
        for (const g of d.guilds) {
          if (Array.isArray(g?.voice_states)) {
            for (const vs of g.voice_states) {
              applyVoiceStateEntry({ ...vs, guild_id: vs.guild_id || g.id }, null);
            }
          }
        }
      }
      if (Array.isArray(d.calls)) {
        for (const c of d.calls) {
          if (c?.channel_id && !c.unavailable) {
            if (Array.isArray(c.voice_states)) {
              for (const vs of c.voice_states) {
                applyVoiceStateEntry({ ...vs, channel_id: c.channel_id }, null);
              }
            }
            syncRoomActiveCall(c.channel_id, Array.isArray(c.ringing) && c.ringing.length > 0);
          }
        }
      }
      store.save();
      broadcastEvent('rooms_updated', { source: 'ready_supplemental' });
      return;
    }

    if (eventName === 'GUILD_CREATE') {
      const ok = upsertDiscordGuildFromGateway(d);
      if (Array.isArray(d.presences)) {
        for (const p of d.presences) {
          const uid = p?.user?.id || p?.user_id;
          if (uid) applyFriendDiscordPresence(uid, p.status, p.activities, false);
        }
      }
      const guildIdStr = String(d.id || '');
      if (guildIdStr) {
        for (const r of store.db.rooms || []) {
          if (String(r.discordGuildId || '') === guildIdStr && r.discordChannelId) {
            voiceStatesByChannel.delete(String(r.discordChannelId));
            syncRoomActiveCall(String(r.discordChannelId), false);
          }
        }
      }
      if (Array.isArray(d.voice_states)) {
        for (const vs of d.voice_states) {
          applyVoiceStateEntry({ ...vs, guild_id: vs.guild_id || d.id }, null);
        }
      }
      if (ok || (Array.isArray(d.presences) && d.presences.length > 0) || (Array.isArray(d.voice_states) && d.voice_states.length > 0)) {
        store.save();
        broadcastEvent('rooms_updated', { source: 'guild_create', guildId: String(d.id || '') });
      }
      return;
    }

    if (eventName === 'CALL_CREATE' || eventName === 'CALL_UPDATE') {
      const chId = d.channel_id ? String(d.channel_id) : null;
      if (chId) {
        if (d.unavailable === true) {
          voiceStatesByChannel.delete(chId);
        } else if (eventName === 'CALL_CREATE' || Array.isArray(d.voice_states)) {
          voiceStatesByChannel.delete(chId);
          if (Array.isArray(d.voice_states)) {
            for (const vs of d.voice_states) {
              applyVoiceStateEntry({ ...vs, channel_id: chId }, null);
            }
          }
        }
        const delta = syncRoomActiveCall(chId, d.unavailable !== true && Array.isArray(d.ringing) && d.ringing.length > 0);
        store.save();
        if (delta) {
          broadcastEvent('voice_state_delta', delta);
        }
      }
      return;
    }

    if (eventName === 'CALL_DELETE') {
      const chId = d.channel_id ? String(d.channel_id) : null;
      if (chId) {
        voiceStatesByChannel.delete(chId);
        const delta = syncRoomActiveCall(chId, false);
        store.save();
        if (delta) {
          broadcastEvent('voice_state_delta', delta);
        }
      }
      return;
    }

    if (eventName === 'CHANNEL_CREATE') {
      const chId = d.id ? String(d.id) : '';
      if (!chId || findRoomByDiscordChannelId(chId)) return;
      if (d.type === 1 || d.type === 3) {
        const isGroup = d.type === 3;
        const recipients = Array.isArray(d.recipients) ? d.recipients : [];
        const primary = recipients[0];
        const displayName = isGroup
          ? String(
              d.name ||
                recipients
                  .map((u) => u.global_name || u.username)
                  .filter(Boolean)
                  .join(', ') ||
                'Discord Group'
            )
          : String(primary?.global_name || primary?.username || 'Discord DM');
        const avatarUrl = isGroup
          ? d.icon
            ? `https://cdn.discordapp.com/channel-icons/${chId}/${d.icon}.png`
            : undefined
          : primary?.avatar
            ? `https://cdn.discordapp.com/avatars/${primary.id}/${primary.avatar}.png`
            : undefined;
        const mappedMembers = recipients.map((u) => ({
          userId: `@dc_${u.id}:discord.bridge`,
          displayName: String(u.global_name || u.username || 'Discord User'),
          avatarUrl: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png` : undefined,
          presence: 'online',
          discordId: String(u.id),
          isDiscordBridged: true,
          hasProtutechApp: false,
        }));
        const roomId = `!dc_dm_${chId}:discord.bridge`;
        store.db.rooms.push({
          id: roomId,
          name: displayName,
          avatarUrl,
          isDirect: !isGroup,
          isGroupChat: isGroup,
          isVoice: false,
          isSynced: true,
          syncSource: 'discord',
          serverKind: 'discord',
          discordChannelId: chId,
          members: [store.db.users['@andrex:local.protutech'], ...mappedMembers].filter(Boolean),
          unreadCount: 0,
          lastMessageTimestamp: Date.now(),
        });
        if (!store.db.messages[roomId]) store.db.messages[roomId] = [];
        store.save();
        broadcastEvent('rooms_updated', { channelId: chId });
      } else if (d.guild_id && [0, 2, 5, 13, 15].includes(d.type)) {
        const localGuild = store.db.guilds.find((g) => g.discordGuildId === String(d.guild_id));
        if (localGuild) {
          const isVoice = d.type === 2 || d.type === 13;
          const roomId = `!dc_${chId}:discord.bridge`;
          store.db.rooms.push({
            id: roomId,
            name: String(d.name || 'channel'),
            topic: d.topic ? String(d.topic) : undefined,
            isDirect: false,
            isGroupChat: false,
            isVoice,
            guildId: localGuild.id,
            guildName: localGuild.name,
            isSynced: true,
            syncSource: 'discord',
            serverKind: 'discord',
            discordGuildId: String(d.guild_id),
            discordChannelId: chId,
            members: [store.db.users['@andrex:local.protutech']].filter(Boolean),
            unreadCount: 0,
            lastMessageTimestamp: Date.now(),
          });
          if (!store.db.messages[roomId]) store.db.messages[roomId] = [];
          store.save();
          broadcastEvent('rooms_updated', { channelId: chId });
        }
      }
      return;
    }

    if (eventName === 'GUILD_MEMBER_LIST_UPDATE') {
      const gid = d.guild_id ? String(d.guild_id) : '';
      if (!gid || !Array.isArray(d.ops)) return;
      let changed = 0;
      for (const op of d.ops) {
        const items = Array.isArray(op?.items) ? op.items : op?.item ? [op.item] : [];
        for (const item of items) {
          if (item?.member) {
            const mUid = item.member.user?.id || item.member.user_id;
            if (mUid && item.member.presence) {
              applyFriendDiscordPresence(
                mUid,
                item.member.presence.status,
                item.member.presence.activities,
                false,
                item.member.presence.client_status
              );
            }
            upsertGuildMember(gid, item.member, item.member?.presence?.status);
            changed += 1;
          }
        }
      }
      if (changed > 0) {
        applyGuildMembersToRooms(gid);
        store.save();
        broadcastEvent('guild_members_delta', { guildId: `dc_guild_${gid}`, discordGuildId: gid, count: guildMembersMap.get(gid)?.size || 0 });
      }
      return;
    }

    if (eventName === 'GUILD_MEMBERS_CHUNK') {
      const gid = d.guild_id ? String(d.guild_id) : '';
      if (!gid || !Array.isArray(d.members)) return;
      for (const m of d.members) {
        upsertGuildMember(gid, m);
      }
      applyGuildMembersToRooms(gid);
      store.save();
      broadcastEvent('guild_members_delta', { guildId: `dc_guild_${gid}`, discordGuildId: gid, count: guildMembersMap.get(gid)?.size || 0 });
      return;
    }

    if (eventName === 'MESSAGE_CREATE') {
      if (d.guild_id && d.author?.id) {
        upsertGuildMember(d.guild_id, { user: d.author, nick: d.member?.nick });
        applyGuildMembersToRooms(d.guild_id);
      }
      let room = findRoomByDiscordChannelId(d.channel_id);
      if (!room && !d.guild_id && d.channel_id) {
        // Auto-create DM room on the fly when a brand-new Discord DM message arrives
        const author = d.author || {};
        const roomId = `!dc_dm_${d.channel_id}:discord.bridge`;
        const avatarUrl = author.avatar
          ? `https://cdn.discordapp.com/avatars/${author.id}/${author.avatar}.png`
          : undefined;
        room = {
          id: roomId,
          name: String(author.global_name || author.username || 'Discord DM'),
          avatarUrl,
          isDirect: true,
          isGroupChat: false,
          isVoice: false,
          isSynced: true,
          syncSource: 'discord',
          serverKind: 'discord',
          discordChannelId: String(d.channel_id),
          members: [
            store.db.users['@andrex:local.protutech'],
            author.id
              ? {
                  userId: `@dc_${author.id}:discord.bridge`,
                  displayName: String(author.global_name || author.username || 'Discord User'),
                  avatarUrl,
                  presence: 'online',
                  discordId: String(author.id),
                  isDiscordBridged: true,
                  hasProtutechApp: false,
                }
              : null,
          ].filter(Boolean),
          unreadCount: 0,
          lastMessageTimestamp: Date.now(),
        };
        store.db.rooms.push(room);
        if (!store.db.messages[roomId]) store.db.messages[roomId] = [];
        store.save();
        broadcastEvent('rooms_updated', { channelId: String(d.channel_id) });
      }
      if (!room) return;
      const msg = normalizeMessageWithContext(d, room.id);
      const list = store.db.messages[room.id] || [];
      if (!list.some((m) => m.id === msg.id)) {
        list.push(msg);
        store.db.messages[room.id] = list.slice(-250);
        room.lastMessageTimestamp = msg.timestamp;
        store.save();
        broadcastEvent('message', { roomId: room.id, message: msg });
      }
      return;
    }

    if (eventName === 'MESSAGE_UPDATE') {
      const room = findRoomByDiscordChannelId(d.channel_id);
      if (!room) return;
      const list = store.db.messages[room.id] || [];
      const target = list.find((m) => m.id === `dc_${d.id}` || m.discordMessageId === String(d.id));
      if (Number(d.type || 0) === 3 || d.call) {
        if (d.call?.ended_timestamp && d.channel_id) {
          voiceStatesByChannel.delete(String(d.channel_id));
          syncRoomActiveCall(String(d.channel_id), false);
          broadcastEvent('rooms_updated', { source: 'call_message_ended', channelId: String(d.channel_id) });
        }
        if (target) {
          if (d.call?.ended_timestamp) {
            const startMs = d.timestamp ? Date.parse(d.timestamp) : target.timestamp;
            const mins = Math.max(1, Math.round((Date.parse(d.call.ended_timestamp) - startMs) / 60000));
            target.body = `📞 ${target.senderName || 'User'} started a call that lasted ${mins} min.`;
          }
          store.save();
          broadcastEvent('edit', { roomId: room.id, eventId: target.id, body: target.body });
        }
        return;
      }
      if (target) {
        const mergedRaw = {
          ...d,
          id: d.id,
          channel_id: d.channel_id,
          guild_id: d.guild_id || target.discordGuildId,
          author: d.author || {
            id: target.sender?.replace(/^@dc_|:discord\.bridge$/g, ''),
            username: target.senderName,
            bot: target.isBot,
          },
          content: d.content !== undefined ? d.content : target.body,
          timestamp: d.timestamp || new Date(target.timestamp || Date.now()).toISOString(),
          edited_timestamp: d.edited_timestamp || new Date().toISOString(),
        };
        const renormalized = normalizeMessageWithContext(mergedRaw, room.id, mergedRaw.guild_id);
        if (d.content !== undefined) target.body = renormalized.body;
        if (d.embeds !== undefined) target.embeds = renormalized.embeds;
        if (d.components !== undefined) target.components = renormalized.components;
        if (d.edited_timestamp !== undefined) target.isEdited = true;
        store.save();
        broadcastEvent('edit', {
          roomId: room.id,
          eventId: target.id,
          body: target.body,
          embeds: target.embeds,
          components: target.components,
          isEdited: target.isEdited,
        });
      }
      return;
    }

    if (eventName === 'MESSAGE_DELETE') {
      const room = findRoomByDiscordChannelId(d.channel_id);
      if (!room) return;
      const list = store.db.messages[room.id] || [];
      const targetId = `dc_${d.id}`;
      if (list.some((m) => m.id === targetId)) {
        store.db.messages[room.id] = list.filter((m) => m.id !== targetId);
        store.save();
        broadcastEvent('redaction', { roomId: room.id, eventId: targetId });
      }
      return;
    }

    if (eventName === 'MESSAGE_REACTION_ADD' || eventName === 'MESSAGE_REACTION_REMOVE') {
      const room = findRoomByDiscordChannelId(d.channel_id);
      if (!room) return;
      const emojiName = String(d.emoji?.name || '');
      if (!emojiName) return;
      const list = store.db.messages[room.id] || [];
      const target = list.find((m) => m.id === `dc_${d.message_id}`);
      if (!target) return;
      if (!target.reactions) target.reactions = {};
      const actor =
        currentUser && String(d.user_id) === currentUser.id
          ? '@andrex:local.protutech'
          : `@dc_${d.user_id}:discord.bridge`;
      const cur = target.reactions[emojiName] || [];
      if (eventName === 'MESSAGE_REACTION_ADD') {
        if (!cur.includes(actor)) {
          target.reactions[emojiName] = [...cur, actor];
          store.save();
          broadcastEvent('reaction', { roomId: room.id, eventId: target.id, emoji: emojiName, sender: actor });
        }
      } else {
        target.reactions[emojiName] = cur.filter((u) => u !== actor);
        if (target.reactions[emojiName].length === 0) delete target.reactions[emojiName];
        store.save();
      }
      return;
    }

    if (eventName === 'VOICE_STATE_UPDATE') {
      const chId = applyVoiceStateEntry(d, null);
      store.save();
      broadcastEvent('discord_voice_state', { channelId: chId });
      if (chId) {
        const room = findRoomByDiscordChannelId(chId);
        if (room) {
          broadcastEvent('voice_state_delta', {
            roomId: room.id,
            channelId: chId,
            activeCall: room.activeCall || null,
          });
        }
      }
      return;
    }

    if (eventName === 'STREAM_CREATE' || eventName === 'STREAM_UPDATE' || eventName === 'STREAM_DELETE') {
      const streamKey = String(d.stream_key || '');
      const parts = streamKey.split(':');
      // Format: guild:<guildId>:<channelId>:<userId> OR call:<channelId>:<userId>
      let chId = null;
      let uid = null;
      let gid = null;
      if (parts[0] === 'guild' && parts.length >= 4) {
        gid = parts[1];
        chId = parts[2];
        uid = parts[3];
      } else if (parts[0] === 'call' && parts.length >= 3) {
        chId = parts[1];
        uid = parts[2];
      }
      if (chId && uid) {
        const isStreaming = eventName !== 'STREAM_DELETE';
        if (!voiceStatesByChannel.has(chId)) voiceStatesByChannel.set(chId, new Map());
        const chMap = voiceStatesByChannel.get(chId);
        const existing = chMap.get(uid);
        if (existing) {
          existing.selfStream = isStreaming;
          existing.streamKey = isStreaming ? streamKey : undefined;
        } else if (isStreaming) {
          const resolved = resolveUserInfo(uid);
          chMap.set(uid, {
            userId: uid,
            username: resolved?.globalName || resolved?.username || `User ${uid.slice(-4)}`,
            avatarUrl: resolved?.avatarUrl,
            selfMute: false,
            selfDeaf: false,
            selfVideo: false,
            selfStream: true,
            streamKey,
            guildId: gid || undefined,
            channelId: chId,
          });
        }
        const delta = syncRoomActiveCall(chId, false);
        store.save();
        if (delta) {
          broadcastEvent('voice_state_delta', delta);
        }
      }
      return;
    }

    if (eventName === 'GUILD_ROLE_CREATE' || eventName === 'GUILD_ROLE_UPDATE') {
      if (d.guild_id && d.role) {
        upsertGuildRoles(d.guild_id, [d.role]);
        store.save();
      }
      return;
    }

    if (eventName === 'GUILD_ROLE_DELETE') {
      if (d.guild_id && d.role_id) {
        const gid = String(d.guild_id);
        guildRolesMap.get(gid)?.delete(String(d.role_id));
        if (Array.isArray(store.db.guildRoles?.[gid])) {
          store.db.guildRoles[gid] = store.db.guildRoles[gid].filter((r) => r.id !== String(d.role_id));
        }
        store.save();
      }
      return;
    }
  }

  function connectGateway(nextToken) {
    if (!nextToken) return;
    if (typeof WebSocket === 'undefined') {
      gatewayStatus = 'error';
      lastError = 'WebSocket not available in this Node runtime.';
      return;
    }

    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
      ws = null;
    }

    subscribedGuildsSet.clear();
    gatewayStatus = 'connecting';
    lastError = null;
    try {
      const socket = new WebSocket(DISCORD_GATEWAY_URL);
      ws = socket;

      let heartbeatAcked = true;
      socket.addEventListener('message', (evt) => {
        let payload;
        try {
          payload = JSON.parse(String(evt.data));
        } catch {
          return;
        }
        if (payload.s !== null && payload.s !== undefined) {
          seq = payload.s;
        }
        if (payload.op === 11) {
          heartbeatAcked = true;
          return;
        }
        if (payload.op === 1) {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ op: 1, d: seq }));
          }
          return;
        }
        if (payload.op === 10 && payload.d?.heartbeat_interval) {
          heartbeatAcked = true;
          const intervalMs = Number(payload.d.heartbeat_interval);
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          heartbeatTimer = setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) {
              if (!heartbeatAcked) {
                try {
                  socket.close(4000, 'Heartbeat ACK timeout');
                } catch {
                  // Ignore
                }
                return;
              }
              heartbeatAcked = false;
              socket.send(JSON.stringify({ op: 1, d: seq }));
            }
          }, intervalMs);

          socket.send(
            JSON.stringify({
              op: 2,
              d: {
                token: nextToken,
                capabilities: 16381,
                properties: {
                  os: 'Windows',
                  browser: 'Chrome',
                  device: '',
                },
              },
            })
          );
        } else if (payload.op === 0 && payload.t) {
          handleDispatch(payload.t, payload.d);
        } else if (payload.op === 7 || payload.op === 9) {
          socket.close();
        }
      });

      socket.addEventListener('close', (evt) => {
        clearTimers();
        if (token && !manualDisconnect && evt.code !== 4004) {
          gatewayStatus = 'disconnected';
          reconnectTimer = setTimeout(() => {
            if (token && !manualDisconnect) connectGateway(token);
          }, 3000);
        } else if (evt.code === 4004) {
          gatewayStatus = 'error';
          lastError = 'Invalid Discord token (4004).';
        }
      });

      socket.addEventListener('error', () => {
        gatewayStatus = 'error';
        lastError = 'Discord Gateway connection error.';
      });
    } catch (err) {
      gatewayStatus = 'error';
      lastError = err?.message || 'Failed to open Discord Gateway.';
    }
  }

  async function connect(nextToken) {
    const clean = String(nextToken || '').trim();
    if (!clean) {
      disconnect();
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: false, error: 'Token is required.' };
    }
    const meRes = await api('/users/@me', { token: clean });
    if (!meRes.ok || !meRes.data) {
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
        ok: false,
        error: meRes.data?.message || `Discord rejected token (HTTP ${meRes.status})`,
      };
    }
    manualDisconnect = false;
    token = clean;
    if (sessionTokenFile) {
      try {
        fs.writeFileSync(sessionTokenFile, clean, { encoding: 'utf8', mode: 0o600 });
      } catch {
        // Ignore
      }
    }
    currentUser = {
      id: String(meRes.data.id),
      username: String(meRes.data.username || ''),
      globalName: String(meRes.data.global_name || meRes.data.username || ''),
      avatar: meRes.data.avatar
        ? `https://cdn.discordapp.com/avatars/${meRes.data.id}/${meRes.data.avatar}.png?size=64`
        : null,
    };
    connectGateway(clean);
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: true, user: currentUser };
  }

  function getStatus() {
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
      connected: Boolean(token),
      gatewayStatus,
      lastError,
      user: currentUser,
      presence: { ...currentPresence },
    };
  }

  async function updateDiscordPresence({ status, customStatusText, customStatusEmoji } = {}) {
    applyOwnDiscordStatus({ status, customStatusText, customStatusEmoji }, true);
    if (!token) return { ok: false, error: 'Discord not connected' };

    const discordStatus = currentPresence.status === 'offline' ? 'invisible' : currentPresence.status;
    const activities =
      currentPresence.customStatusText || currentPresence.customStatusEmoji
        ? [
            {
              name: 'Custom Status',
              type: 4,
              state: currentPresence.customStatusText || undefined,
              emoji: currentPresence.customStatusEmoji
                ? { name: currentPresence.customStatusEmoji }
                : undefined,
            },
          ]
        : [];

    // 1. Send live Gateway op 3 Presence Update
    if (ws && ws.readyState === 1) {
      try {
        ws.send(
          JSON.stringify({
            op: 3,
            d: {
              since: discordStatus === 'idle' ? Date.now() : 0,
              activities,
              status: discordStatus,
              afk: discordStatus === 'idle',
            },
          })
        );
      } catch {
        // Ignore transient WS send error
      }
    }

    // 2. Persist status + custom_status via modern Protobuf settings-proto/1 (with legacy fallback)
    const hasCustomUpdate = customStatusText !== undefined || customStatusEmoji !== undefined;
    let protoRes = { ok: false, status: 0 };
    try {
      const encoded = encodeUserSettingsProtoStatus({
        status: discordStatus,
        ...(hasCustomUpdate
          ? {
              customStatusText: currentPresence.customStatusText,
              customStatusEmoji: currentPresence.customStatusEmoji,
            }
          : {}),
      });
      protoRes = await api('/users/@me/settings-proto/1', {
        method: 'PATCH',
        body: { settings: encoded },
      });
    } catch {
      protoRes = { ok: false, status: 0 };
    }
    if (protoRes.ok) {
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: true, protoOk: true, protoStatus: protoRes.status, presence: { ...currentPresence } };
    }
    const settingsPayload = {
      status: discordStatus,
      ...(hasCustomUpdate
        ? {
            custom_status:
              currentPresence.customStatusText || currentPresence.customStatusEmoji
                ? {
                    text: currentPresence.customStatusText || null,
                    emoji_name: currentPresence.customStatusEmoji || null,
                  }
                : null,
          }
        : {}),
    };
    const res = await api('/users/@me/settings', {
      method: 'PATCH',
      body: settingsPayload,
    });
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
      ok: res.ok || (ws && ws.readyState === 1),
      protoOk: false,
      protoStatus: protoRes.status,
      legacyOk: res.ok,
      presence: { ...currentPresence },
    };
  }

  function sendVoiceStateUpdate(guildId, channelId, selfMute = false, selfDeaf = false) {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(
      JSON.stringify({
        op: 4,
        d: {
          guild_id: guildId || null,
          channel_id: channelId || null,
          self_mute: Boolean(selfMute),
          self_deaf: Boolean(selfDeaf),
        },
      })
    );
    return true;
  }

  async function sendComponentInteraction({ channelId, guildId, messageId, customId, componentType = 2 }) {
    if (!token || !channelId || !messageId || !customId) {
      if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: false, error: 'Missing interaction parameters or Discord token' };
    }
    const room = findRoomByDiscordChannelId(channelId);
    const gid = guildId || room?.discordGuildId || null;
    const nonce = String(Date.now()) + String(Math.floor(Math.random() * 1000));
    const res = await api('/interactions', {
      method: 'POST',
      token,
      body: {
        type: 3,
        nonce,
        guild_id: gid || undefined,
        channel_id: String(channelId),
        message_id: String(messageId).replace(/^dc_/, ''),
        data: {
          component_type: Number(componentType || 2),
          custom_id: String(customId),
        },
      },
    });
    if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return { ok: res.ok, status: res.status, data: res.data };
  }

  const streamPreviewHintTimestamps = new Map();
  function requestStreamPreviewHint(streamKey) {
    const key = String(streamKey || '').trim();
    if (!key || !ws || ws.readyState !== 1) return false;
    const last = streamPreviewHintTimestamps.get(key) || 0;
    if (Date.now() - last < 15_000) return false;
    streamPreviewHintTimestamps.set(key, Date.now());
    try {
      ws.send(JSON.stringify({ op: 18, d: { stream_key: key } }));
      return true;
    } catch {
      return false;
    }
  }

  if (sessionTokenFile) {
    setTimeout(() => {
      try {
        if (!token && fs.existsSync(sessionTokenFile)) {
          const savedTok = fs.readFileSync(sessionTokenFile, 'utf8').trim();
          if (savedTok) void connect(savedTok);
        }
      } catch {
        // Ignore
      }
    }, 400);
  }

  return {
    api,
    connect,
    disconnect,
    getStatus,
    getToken: () => token,
    normalizeDiscordMessage: normalizeMessageWithContext,
    sendVoiceStateUpdate,
    sendComponentInteraction,
    updateDiscordPresence,
    subscribeGuildMemberList,
    subscribeGuildForLiveEvents,
    syncGuildMembers,
    syncAllGuildEmojis,
    upsertDiscordGuildFromGateway,
    requestStreamPreviewHint,
    getFriendPresence: (discordUserId) => friendPresenceMap.get(String(discordUserId)) || null,
    getFriendPresences: () => Object.fromEntries(friendPresenceMap.entries()),
    getVoiceStatesForChannel: (channelId) =>
      Array.from((voiceStatesByChannel.get(String(channelId)) || new Map()).values()),
  };
}

module.exports = {
  createDiscordClientBridge,
  normalizeDiscordMessage,
};
