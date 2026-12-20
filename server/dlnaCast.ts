import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net, { isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';

export type TvRendererProtocol = 'dlna' | 'lg-webos';

export interface DlnaRenderer {
  id: string;
  name: string;
  model: string;
  host: string;
  protocol: TvRendererProtocol;
  supportsPlaybackControl: boolean;
}

interface DlnaRendererTarget extends DlnaRenderer {
  serviceType: string;
  controlUrl: string;
  locationUrl?: string;
  ssapPort?: number;
  ssapTls?: boolean;
  expiresAt: number;
}

interface PassiveSsdpEntry {
  location: string;
  host: string;
  serverHeader: string;
  stOrNt: string;
  seenAt: number;
}

export interface LgWebosDescriptorHint {
  host: string;
  name: string;
  model: string;
  udn: string;
  locationUrl: string;
}

export type DlnaProbeDiagnosticCode =
  | 'remote_client'
  | 'subnet_mismatch'
  | 'lg_connect_disabled'
  | 'no_service';

export interface DlnaProbeResult {
  devices: DlnaRenderer[];
  diagnosticCode?: DlnaProbeDiagnosticCode;
  diagnosticMessage?: string;
}

const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;
const RENDERER_TARGET_TTL_MS = 4 * 60 * 60 * 1000;
const PASSIVE_SSDP_TTL_MS = 15 * 60 * 1000;

const rendererTargets = new Map<string, DlnaRendererTarget>();
const pinnedRendererIds = new Set<string>();
const passiveSsdpLocations = new Map<string, PassiveSsdpEntry>();
const lgWebosClientKeys = new Map<string, string>();
let lgWebosKeysFilePath = '';
let activeRenderersFilePath = '';
let passiveSsdpSocket: dgram.Socket | null = null;

function isPrivateAddress(host: string): boolean {
  const address = host.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (isIP(address) === 6) {
    return (
      address.startsWith('fc') ||
      address.startsWith('fd') ||
      address.startsWith('fe8') ||
      address.startsWith('fe9') ||
      address.startsWith('fea') ||
      address.startsWith('feb')
    );
  }
  return false;
}

function isLoopbackAddress(host: string): boolean {
  const address = host.replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '').split('%')[0].toLowerCase();
  return address === '127.0.0.1' || address === '::1' || address === 'localhost';
}

export function isRemoteClientIp(clientIp: string | undefined): boolean {
  if (!clientIp) return false;
  const cleaned = clientIp.replace(/^\[|\]$/g, '').replace(/^::ffff:/i, '').split('%')[0].trim().toLowerCase();
  if (!cleaned || cleaned === 'local' || isLoopbackAddress(cleaned)) return false;
  if (isIP(cleaned) === 4) {
    const [a, b] = cleaned.split('.').map(Number);
    // Tailscale CGNAT range (100.64.0.0/10) indicates a remote peer over VPN.
    if (a === 100 && b >= 64 && b <= 127) return true;
    return !isPrivateAddress(cleaned);
  }
  if (isIP(cleaned) === 6) {
    return !isPrivateAddress(cleaned);
  }
  return false;
}

function sameIpv4Subnet24(a: string, b: string): boolean {
  if (isIP(a) !== 4 || isIP(b) !== 4) return false;
  const pa = a.split('.');
  const pb = b.split('.');
  return pa[0] === pb[0] && pa[1] === pb[1] && pa[2] === pb[2];
}

export function buildDlnaProbeDiagnostic(options: {
  targetHost: string;
  clientIp?: string;
  hostLanIps?: string[];
  sawLgDevice?: boolean;
}): { code: DlnaProbeDiagnosticCode; message: string } {
  const { targetHost, clientIp, sawLgDevice } = options;
  const hostLanIps = (options.hostLanIps || getPrivateIpv4Interfaces()).filter((ip) => isIP(ip) === 4);

  if (sawLgDevice) {
    return {
      code: 'lg_connect_disabled',
      message: `Téléviseur LG détecté sur ${targetHost}, mais le contrôle à distance est désactivé ou bloqué. Sur la TV LG, ouvrez Paramètres → Réseau → « LG Connect Apps » → Activé (sur webOS 3.0 / série UH, cela active la connexion réseau). Note : LG SmartShare sur PC ne remplace pas cette option.`,
    };
  }

  if (clientIp && isRemoteClientIp(clientIp)) {
    const hostSameSubnet = hostLanIps.some((ip) => sameIpv4Subnet24(ip, targetHost));
    if (!hostSameSubnet) {
      return {
        code: 'remote_client',
        message: `Impossible de joindre ${targetHost} : votre appareil semble connecté à distance (hors du réseau Wi-Fi du serveur PlayOn). La diffusion DLNA / LG webOS directe ne fonctionne que si la TV et le serveur PlayOn sont sur le même réseau local. Pour lire sur cette TV à distance, ouvrez PlayOn sur la TV (ou Fire TV Stick) avec le code à 6 chiffres.`,
      };
    }
  }

  if (
    isIP(targetHost) === 4 &&
    hostLanIps.length > 0 &&
    !hostLanIps.some((ip) => sameIpv4Subnet24(ip, targetHost))
  ) {
    return {
      code: 'subnet_mismatch',
      message: `Le serveur PlayOn (${hostLanIps.join(', ')}) n’est pas sur le même réseau que le téléviseur (${targetHost}). Vérifiez que le PC serveur et la TV sont sur le même Wi-Fi (et non un réseau Invité ou un VPN).`,
    };
  }

  return {
    code: 'no_service',
    message: `Aucun service DLNA ou LG webOS actif sur ${targetHost}. Vérifiez que la TV est allumée, que « LG Connect Apps » est activé (Paramètres → Réseau sur TV LG) et que le pare-feu Windows autorise PlayOn (réseau privé / UDP 1900). Note : l’affichage dans LG SmartShare PC ne suffit pas à activer le contrôle distant.`,
  };
}

export function configureDlnaCastStorage(keysFilePath: string): void {
  lgWebosKeysFilePath = keysFilePath;
  activeRenderersFilePath = keysFilePath
    ? path.resolve(path.dirname(keysFilePath), 'dlna-active-renderers.json')
    : '';
  if (keysFilePath) {
    try {
      if (fs.existsSync(keysFilePath)) {
        const raw = JSON.parse(fs.readFileSync(keysFilePath, 'utf8')) as Record<string, unknown>;
        if (raw && typeof raw === 'object') {
          for (const [host, key] of Object.entries(raw)) {
            if (typeof key === 'string' && key.trim() && isPrivateAddress(host)) {
              lgWebosClientKeys.set(host, key.trim());
            }
          }
        }
      }
    } catch {
      // Ignore malformed pairing cache
    }
  }
  if (activeRenderersFilePath) {
    try {
      if (fs.existsSync(activeRenderersFilePath)) {
        const raw = JSON.parse(
          fs.readFileSync(activeRenderersFilePath, 'utf8')
        ) as DlnaRendererTarget[];
        if (Array.isArray(raw)) {
          for (const target of raw) {
            if (
              target &&
              typeof target.id === 'string' &&
              /^[a-f0-9]{24}$/.test(target.id) &&
              typeof target.host === 'string' &&
              isPrivateAddress(target.host)
            ) {
              pinnedRendererIds.add(target.id);
              rendererTargets.set(target.id, {
                ...target,
                expiresAt: Date.now() + RENDERER_TARGET_TTL_MS * 24,
              });
            }
          }
        }
      }
    } catch {
      // Ignore malformed pinned renderer cache
    }
  }
}

function persistPinnedRenderers(): void {
  if (!activeRenderersFilePath) return;
  try {
    const pinned: DlnaRendererTarget[] = [];
    for (const id of pinnedRendererIds) {
      const target = rendererTargets.get(id);
      if (target) pinned.push(target);
    }
    fs.mkdirSync(path.dirname(activeRenderersFilePath), { recursive: true });
    if (pinned.length === 0) {
      if (fs.existsSync(activeRenderersFilePath)) {
        fs.unlinkSync(activeRenderersFilePath);
      }
    } else {
      fs.writeFileSync(activeRenderersFilePath, JSON.stringify(pinned, null, 2), 'utf8');
    }
  } catch {
    // Best-effort persistence
  }
}

export function pinDlnaRenderer(deviceId: string): void {
  if (!/^[a-f0-9]{24}$/.test(deviceId)) return;
  const target = rendererTargets.get(deviceId);
  pinnedRendererIds.add(deviceId);
  if (target) {
    target.expiresAt = Date.now() + RENDERER_TARGET_TTL_MS * 24;
  }
  persistPinnedRenderers();
}

export function unpinDlnaRenderer(deviceId: string): void {
  if (!pinnedRendererIds.delete(deviceId)) return;
  persistPinnedRenderers();
}

export function getDlnaRendererInfo(deviceId: string): DlnaRenderer | null {
  const target = rendererTargets.get(deviceId);
  if (!target) return null;
  if (!pinnedRendererIds.has(deviceId) && target.expiresAt <= Date.now()) {
    rendererTargets.delete(deviceId);
    return null;
  }
  return {
    id: target.id,
    name: target.name,
    model: target.model,
    host: target.host,
    protocol: target.protocol,
    supportsPlaybackControl: target.supportsPlaybackControl,
  };
}

function persistLgWebosClientKeys(): void {
  if (!lgWebosKeysFilePath) return;
  try {
    fs.mkdirSync(path.dirname(lgWebosKeysFilePath), { recursive: true });
    const payload = Object.fromEntries(lgWebosClientKeys.entries());
    fs.writeFileSync(lgWebosKeysFilePath, JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // Best-effort persistence
  }
}

export function getPrivateIpv4Interfaces(
  interfacesMap: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): string[] {
  const addresses = new Set<string>();
  for (const entries of Object.values(interfacesMap)) {
    if (!entries) continue;
    for (const info of entries) {
      if (!info || info.internal) continue;
      const isV4 = info.family === 'IPv4' || (info.family as unknown) === 4;
      if (!isV4) continue;
      if (isPrivateAddress(info.address)) {
        addresses.add(info.address);
      }
    }
  }
  return [...addresses];
}

function parseSsdpPacket(packetText: string): {
  location: string | null;
  serverHeader: string;
  stOrNt: string;
  isByeBye: boolean;
} {
  const locationMatch = packetText.match(/^location:\s*(\S+)/im);
  const serverMatch = packetText.match(/^server:\s*(.+)$/im);
  const stMatch = packetText.match(/^(?:st|nt):\s*(.+)$/im);
  const ntsMatch = packetText.match(/^nts:\s*(.+)$/im);
  let location: string | null = null;
  if (locationMatch) {
    try {
      const url = new URL(locationMatch[1].trim());
      if (url.protocol === 'http:' && isPrivateAddress(url.hostname)) {
        location = url.href;
      }
    } catch {
      location = null;
    }
  }
  return {
    location,
    serverHeader: serverMatch ? serverMatch[1].trim() : '',
    stOrNt: stMatch ? stMatch[1].trim() : '',
    isByeBye: Boolean(ntsMatch && /ssdp:byebye/i.test(ntsMatch[1])),
  };
}

function recordSsdpPacket(packet: Buffer, remoteAddress?: string): string | null {
  const text = packet.toString('utf8');
  const parsed = parseSsdpPacket(text);
  if (!parsed.location) return null;
  if (parsed.isByeBye) {
    passiveSsdpLocations.delete(parsed.location);
    return null;
  }
  try {
    const url = new URL(parsed.location);
    const host = url.hostname || remoteAddress || '';
    if (!isPrivateAddress(host)) return null;
    passiveSsdpLocations.set(parsed.location, {
      location: parsed.location,
      host,
      serverHeader: parsed.serverHeader,
      stOrNt: parsed.stOrNt,
      seenAt: Date.now(),
    });
    if (passiveSsdpLocations.size > 160) {
      const cutoff = Date.now() - PASSIVE_SSDP_TTL_MS;
      for (const [key, entry] of passiveSsdpLocations) {
        if (entry.seenAt < cutoff) passiveSsdpLocations.delete(key);
      }
    }
  } catch {
    return null;
  }
  return parsed.location;
}

export function startPassiveSsdpListener(): void {
  if (passiveSsdpSocket) return;
  try {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    passiveSsdpSocket = socket;
    socket.on('error', () => {
      if (passiveSsdpSocket === socket) {
        passiveSsdpSocket = null;
      }
      try {
        socket.close();
      } catch {
        // Ignore close error
      }
    });
    socket.on('message', (packet, rinfo) => {
      recordSsdpPacket(packet, rinfo.address);
    });
    socket.bind(SSDP_PORT, () => {
      const ifaces = getPrivateIpv4Interfaces();
      if (ifaces.length === 0) {
        try {
          socket.addMembership(SSDP_ADDRESS);
        } catch {
          // Best-effort multicast join
        }
        return;
      }
      for (const iface of ifaces) {
        try {
          socket.addMembership(SSDP_ADDRESS, iface);
        } catch {
          // Best-effort multicast join per interface
        }
      }
    });
  } catch {
    passiveSsdpSocket = null;
  }
}

export function stopPassiveSsdpListener(): void {
  if (!passiveSsdpSocket) return;
  const socket = passiveSsdpSocket;
  passiveSsdpSocket = null;
  try {
    socket.close();
  } catch {
    // Ignore close error
  }
}

export function getRendererHost(deviceId: string): string | null {
  const renderer = rendererTargets.get(deviceId);
  if (!renderer || renderer.expiresAt <= Date.now()) return null;
  return renderer.host || null;
}

export function normalizeDlnaServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Choisissez une adresse LAN valide pour le serveur PlayOn.');
  }
  if (
    url.protocol !== 'http:' ||
    !isPrivateAddress(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw new Error('La diffusion DLNA exige une adresse HTTP locale du serveur PlayOn.');
  }
  return url.origin;
}

export function resolveAutoDlnaServerUrl(options: {
  requestedServerUrl?: string;
  deviceId?: string;
  lanUrls?: string[];
  requestHostHeader?: string;
  port?: number;
}): string {
  const candidates: string[] = [];
  const tryPush = (raw: string | undefined) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      const normalized = normalizeDlnaServerUrl(trimmed);
      if (!candidates.includes(normalized)) {
        candidates.push(normalized);
      }
    } catch {
      // Ignore invalid/non-LAN URLs such as localhost or public HTTPS tunnels
    }
  };

  tryPush(options.requestedServerUrl);

  const hostHeader = typeof options.requestHostHeader === 'string' ? options.requestHostHeader.trim() : '';
  if (hostHeader) {
    const withScheme = hostHeader.includes('://') ? hostHeader : `http://${hostHeader}`;
    try {
      const parsed = new URL(withScheme);
      if (!parsed.port && options.port) {
        parsed.port = String(options.port);
      }
      tryPush(parsed.origin);
    } catch {
      // Ignore malformed Host header
    }
  }

  for (const lanUrl of options.lanUrls || []) {
    tryPush(lanUrl);
  }

  if (candidates.length === 0) {
    if (options.requestedServerUrl && options.requestedServerUrl.trim()) {
      return normalizeDlnaServerUrl(options.requestedServerUrl.trim());
    }
    throw new Error('Aucune adresse HTTP locale du serveur PlayOn détectée sur le réseau.');
  }

  const targetHost = options.deviceId ? getRendererHost(options.deviceId) : null;
  const targetParts =
    targetHost && isIP(targetHost) === 4 ? targetHost.split('.').map(Number) : null;

  let normalizedRequested = '';
  if (options.requestedServerUrl) {
    try {
      normalizedRequested = normalizeDlnaServerUrl(options.requestedServerUrl);
    } catch {
      normalizedRequested = '';
    }
  }

  const scoreCandidate = (origin: string): number => {
    const hostname = new URL(origin).hostname;
    let score = 0;
    if (isIP(hostname) === 4) {
      const [a, b, c] = hostname.split('.').map(Number);
      if (a === 169 && b === 254) score -= 500;
      else if (a === 192 && b === 168) score += 100;
      else if (a === 10) score += 80;
      else if (a === 172 && b >= 16 && b <= 31) score += 60;

      if (targetParts) {
        if (a === targetParts[0] && b === targetParts[1] && c === targetParts[2]) {
          score += 1000;
        } else if (a === targetParts[0] && b === targetParts[1]) {
          score += 200;
        }
      }
    }
    if (normalizedRequested && origin === normalizedRequested) {
      score += 20;
    }
    return score;
  };

  let best = candidates[0];
  let bestScore = scoreCandidate(best);
  for (let i = 1; i < candidates.length; i += 1) {
    const score = scoreCandidate(candidates[i]);
    if (score > bestScore) {
      bestScore = score;
      best = candidates[i];
    }
  }
  return best;
}

function decodeXml(value: string): string {
  const unwrapped = value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return unwrapped
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) =>
      String.fromCodePoint(parseInt(code, 16))
    )
    .replace(/&#(\d+);/g, (_match, code: string) =>
      String.fromCodePoint(parseInt(code, 10))
    )
    .replace(/&amp;/g, '&')
    .trim();
}

function readXmlTag(xml: string, tag: string): string {
  const match = xml.match(
    new RegExp(`<(?:[a-z0-9_-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-z0-9_-]+:)?${tag}>`, 'i')
  );
  return match ? decodeXml(match[1]) : '';
}

function findEnclosingDeviceBlock(xml: string, targetSnippet: string): string {
  const targetIdx = xml.indexOf(targetSnippet);
  if (targetIdx === -1) return xml;
  const openMatches = [...xml.matchAll(/<(?:[a-z0-9_-]+:)?device(?:\s[^>]*)?>/gi)];
  const closeMatches = [...xml.matchAll(/<\/(?:[a-z0-9_-]+:)?device>/gi)];
  const events: Array<{ pos: number; type: 'open' | 'close'; end: number }> = [
    ...openMatches.map((m) => ({ pos: m.index ?? 0, type: 'open' as const, end: (m.index ?? 0) + m[0].length })),
    ...closeMatches.map((m) => ({ pos: m.index ?? 0, type: 'close' as const, end: (m.index ?? 0) + m[0].length })),
  ].sort((a, b) => a.pos - b.pos);

  const stack: number[] = [];
  let bestStart = -1;
  let bestEnd = -1;
  for (const ev of events) {
    if (ev.type === 'open') {
      stack.push(ev.pos);
    } else if (stack.length > 0) {
      const start = stack.pop()!;
      if (start <= targetIdx && targetIdx < ev.end) {
        if (bestStart === -1 || ev.end - start < bestEnd - bestStart) {
          bestStart = start;
          bestEnd = ev.end;
        }
      }
    }
  }
  return bestStart !== -1 ? xml.slice(bestStart, bestEnd) : xml;
}

function buildRendererId(seed: string): string {
  return crypto.createHash('sha256').update(seed).digest('hex').slice(0, 24);
}

export function parseUpnpDeviceDescription(
  xml: string,
  location: string,
  ssdpHint?: { serverHeader?: string; stOrNt?: string }
): {
  dlna: DlnaRendererTarget | null;
  lgWebosHint: LgWebosDescriptorHint | null;
} {
  let descriptionUrl: URL;
  try {
    descriptionUrl = new URL(location);
  } catch {
    return { dlna: null, lgWebosHint: null };
  }
  if (!isPrivateAddress(descriptionUrl.hostname)) {
    return { dlna: null, lgWebosHint: null };
  }

  const serviceBlocks =
    xml.match(/<(?:[a-z0-9_-]+:)?service(?:\s[^>]*)?>[\s\S]*?<\/(?:[a-z0-9_-]+:)?service>/gi) || [];
  const avTransportService = serviceBlocks.find((block) =>
    /^urn:schemas-upnp-org:service:AVTransport:\d+$/i.test(readXmlTag(block, 'serviceType'))
  );

  const urlBase = readXmlTag(xml, 'URLBase');
  let baseUrl = descriptionUrl;
  if (urlBase) {
    try {
      const candidateBase = new URL(urlBase, descriptionUrl);
      if (
        candidateBase.protocol === 'http:' &&
        candidateBase.hostname === descriptionUrl.hostname &&
        isPrivateAddress(candidateBase.hostname)
      ) {
        baseUrl = candidateBase;
      }
    } catch {
      baseUrl = descriptionUrl;
    }
  }

  if (avTransportService) {
    const serviceType = readXmlTag(avTransportService, 'serviceType');
    const controlPath = readXmlTag(avTransportService, 'controlURL');
    if (controlPath) {
      try {
        const controlUrl = new URL(controlPath, baseUrl);
        if (
          controlUrl.protocol === 'http:' &&
          controlUrl.hostname === descriptionUrl.hostname &&
          isPrivateAddress(controlUrl.hostname)
        ) {
          const deviceBlock = findEnclosingDeviceBlock(xml, avTransportService);
          const udn = readXmlTag(deviceBlock, 'UDN') || readXmlTag(xml, 'UDN');
          const name =
            readXmlTag(deviceBlock, 'friendlyName') ||
            readXmlTag(xml, 'friendlyName') ||
            'Téléviseur DLNA';
          const model =
            readXmlTag(deviceBlock, 'modelName') || readXmlTag(xml, 'modelName');
          const id = buildRendererId(`${udn || descriptionUrl.href}|${controlUrl.href}`);
          return {
            dlna: {
              id,
              name,
              model,
              host: descriptionUrl.hostname,
              protocol: 'dlna',
              supportsPlaybackControl: true,
              serviceType,
              controlUrl: controlUrl.href,
              locationUrl: descriptionUrl.href,
              expiresAt: Date.now() + RENDERER_TARGET_TTL_MS,
            },
            lgWebosHint: null,
          };
        }
      } catch {
        // Fall through to LG webOS descriptor inspection
      }
    }
  }

  const manufacturer = readXmlTag(xml, 'manufacturer');
  const modelName = readXmlTag(xml, 'modelName');
  const modelDesc = readXmlTag(xml, 'modelDescription');
  const friendlyName = readXmlTag(xml, 'friendlyName');
  const deviceType = readXmlTag(xml, 'deviceType');
  const udn = readXmlTag(xml, 'UDN');
  const allText = `${manufacturer} ${modelName} ${modelDesc} ${friendlyName} ${deviceType} ${
    ssdpHint?.serverHeader || ''
  } ${ssdpHint?.stOrNt || ''} ${xml.includes('lge-com') ? 'lge-com' : ''}`;

  const looksLikeLgWebos =
    /\b(?:lg|lge|webos|lg\s*electronics|webos-second-screen)\b/i.test(allText) ||
    /lge-com/i.test(allText);

  if (looksLikeLgWebos) {
    return {
      dlna: null,
      lgWebosHint: {
        host: descriptionUrl.hostname,
        name: friendlyName || 'LG webOS TV',
        model: modelName || modelDesc || 'LG webOS',
        udn: udn || descriptionUrl.hostname,
        locationUrl: descriptionUrl.href,
      },
    };
  }

  return { dlna: null, lgWebosHint: null };
}

async function checkTcpPort(host: string, port: number, timeoutMs = 700): Promise<boolean> {
  if (!isPrivateAddress(host)) return false;
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    try {
      socket.connect(port, host);
    } catch {
      finish(false);
    }
  });
}

async function readRenderer(
  location: string,
  ssdpHint?: { serverHeader?: string; stOrNt?: string }
): Promise<{
  dlna: DlnaRendererTarget | null;
  lgWebosHint: LgWebosDescriptorHint | null;
  sawLgHeader: boolean;
}> {
  try {
    const descriptionUrl = new URL(location);
    if (!isPrivateAddress(descriptionUrl.hostname)) {
      return { dlna: null, lgWebosHint: null, sawLgHeader: false };
    }
    const response = await fetch(descriptionUrl, {
      signal: AbortSignal.timeout(2600),
      headers: { Accept: '*/*', Connection: 'close' },
    });
    const serverHeader = response.headers.get('server') || '';
    const mergedHint = {
      serverHeader: [ssdpHint?.serverHeader, serverHeader].filter(Boolean).join(' '),
      stOrNt: ssdpHint?.stOrNt || '',
    };
    const sawLgHeader = /\b(?:lg|lge|webos|netcast|udap|roap)\b/i.test(mergedHint.serverHeader);
    if (!response.ok) {
      return { dlna: null, lgWebosHint: null, sawLgHeader };
    }
    const length = Number(response.headers.get('content-length') || 0);
    if (length > 1024 * 1024) return { dlna: null, lgWebosHint: null, sawLgHeader };
    const xml = await response.text();
    const parsed = parseUpnpDeviceDescription(xml, descriptionUrl.href, mergedHint);
    if (parsed.dlna) {
      rendererTargets.set(parsed.dlna.id, parsed.dlna);
    }
    return { ...parsed, sawLgHeader: sawLgHeader || Boolean(parsed.lgWebosHint) };
  } catch {
    return { dlna: null, lgWebosHint: null, sawLgHeader: false };
  }
}

async function resolveLgWebosTargetFromHint(
  hint: LgWebosDescriptorHint
): Promise<DlnaRendererTarget | null> {
  const [tlsOpen, wsOpen] = await Promise.all([
    checkTcpPort(hint.host, 3001, 750),
    checkTcpPort(hint.host, 3000, 750),
  ]);
  if (!tlsOpen && !wsOpen) return null;
  const id = buildRendererId(`lg-webos|${hint.host}|${hint.udn}`);
  const target: DlnaRendererTarget = {
    id,
    name: hint.name || 'LG webOS TV',
    model: hint.model || 'LG webOS',
    host: hint.host,
    protocol: 'lg-webos',
    supportsPlaybackControl: true,
    serviceType: 'urn:lge-com:service:webos-second-screen:1',
    controlUrl: `${tlsOpen ? 'wss' : 'ws'}://${hint.host}:${tlsOpen ? 3001 : 3000}`,
    locationUrl: hint.locationUrl,
    ssapPort: tlsOpen ? 3001 : 3000,
    ssapTls: tlsOpen,
    expiresAt: Date.now() + RENDERER_TARGET_TTL_MS,
  };
  rendererTargets.set(id, target);
  return target;
}

const COMMON_TV_PORT_PATHS: Array<{ port: number; paths: string[] }> = [
  // LG webOS & NetCast dynamic/standard UPnP DMR ports
  { port: 1564, paths: ['/', '/dmr', '/dmr/dmr.xml', '/description.xml', '/MediaRenderer.xml'] },
  { port: 1628, paths: ['/', '/dmr', '/description.xml', '/MediaRenderer.xml'] },
  { port: 1970, paths: ['/', '/dmr', '/description.xml', '/MediaRenderer.xml'] },
  { port: 1419, paths: ['/', '/dmr', '/description.xml'] },
  { port: 1090, paths: ['/', '/dmr'] },
  { port: 1192, paths: ['/', '/dmr'] },
  { port: 1201, paths: ['/', '/dmr'] },
  { port: 1202, paths: ['/', '/dmr'] },
  { port: 1251, paths: ['/', '/dmr'] },
  { port: 1315, paths: ['/', '/dmr'] },
  { port: 1428, paths: ['/', '/dmr'] },
  { port: 1467, paths: ['/', '/dmr'] },
  { port: 1515, paths: ['/', '/dmr'] },
  { port: 1555, paths: ['/', '/dmr'] },
  { port: 1647, paths: ['/', '/dmr'] },
  { port: 1846, paths: ['/', '/dmr'] },
  { port: 1890, paths: ['/', '/dmr'] },
  { port: 1919, paths: ['/', '/dmr'] },
  { port: 1990, paths: ['/', '/dmr'] },
  { port: 1999, paths: ['/', '/dmr'] },
  { port: 2870, paths: ['/dmr.xml', '/'] },
  { port: 9080, paths: ['/', '/dmr', '/MediaRenderer.xml'] },
  { port: 9998, paths: ['/', '/MediaRenderer.xml'] },
  { port: 8080, paths: ['/udap/api/data?target=root_device', '/roap/api/data?target=root_device', '/description.xml'] },
  { port: 36866, paths: ['/description.xml', '/MediaRenderer.xml', '/dmr', '/'] },
  { port: 49152, paths: ['/description.xml'] },
  { port: 49153, paths: ['/description.xml'] },
  { port: 49154, paths: ['/description.xml'] },
  { port: 49155, paths: ['/description.xml'] },
  { port: 52235, paths: ['/dmr/dmr.xml', '/MediaRenderer.xml', '/description.xml'] },
  // Samsung, Sony, Chromecast & generic Smart TVs
  { port: 7676, paths: ['/smp_2_'] },
  { port: 9197, paths: ['/dmr'] },
  { port: 55000, paths: ['/dmr/SamsungMRDesc.xml'] },
  { port: 38400, paths: ['/description.xml'] },
  { port: 8008, paths: ['/ssdp/device-desc.xml'] },
];

async function probeCommonEndpointsForHost(
  host: string
): Promise<{ dlna: DlnaRendererTarget[]; lgHints: LgWebosDescriptorHint[]; sawLgDevice: boolean }> {
  if (!isPrivateAddress(host)) return { dlna: [], lgHints: [], sawLgDevice: false };
  // First probe TCP ports in parallel so closed ports fail fast and TV HTTP servers are not flooded.
  const openFlags = await Promise.all(
    COMMON_TV_PORT_PATHS.map((entry) => checkTcpPort(host, entry.port, 850))
  );
  const endpoints: Array<{ port: number; path: string }> = [];
  for (let i = 0; i < COMMON_TV_PORT_PATHS.length; i += 1) {
    if (!openFlags[i]) continue;
    const entry = COMMON_TV_PORT_PATHS[i];
    for (const xmlPath of entry.paths) {
      endpoints.push({ port: entry.port, path: xmlPath });
    }
  }
  if (endpoints.length === 0) return { dlna: [], lgHints: [], sawLgDevice: false };

  const dlna: DlnaRendererTarget[] = [];
  const lgHints: LgWebosDescriptorHint[] = [];
  let sawLgDevice = false;
  const results = await Promise.all(
    endpoints.map(({ port, path: xmlPath }) => readRenderer(`http://${host}:${port}${xmlPath}`))
  );
  for (const res of results) {
    if (res.dlna) dlna.push(res.dlna);
    if (res.lgWebosHint) lgHints.push(res.lgWebosHint);
    if (res.sawLgHeader) sawLgDevice = true;
  }
  return { dlna, lgHints, sawLgDevice };
}

function buildMSearchMessages(): Buffer[] {
  const searchTargets = [
    'urn:schemas-upnp-org:device:MediaRenderer:1',
    'urn:schemas-upnp-org:device:MediaRenderer:2',
    'urn:schemas-upnp-org:device:MediaRenderer:3',
    'urn:schemas-upnp-org:service:AVTransport:1',
    'urn:schemas-upnp-org:service:AVTransport:2',
    'urn:lge-com:service:webos-second-screen:1',
    'urn:dial-multiscreen-org:service:dial:1',
    'urn:dial-multiscreen-org:device:dial:1',
    'upnp:rootdevice',
    'ssdp:all',
  ];
  return searchTargets.map((searchTarget) =>
    Buffer.from(
      [
        'M-SEARCH * HTTP/1.1',
        `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`,
        'MAN: "ssdp:discover"',
        'MX: 2',
        `ST: ${searchTarget}`,
        'USER-AGENT: PlayOn/1.1 UPnP/1.0 DLNA/1.5',
        '',
        '',
      ].join('\r\n')
    )
  );
}

async function runUnicastSsdpProbe(host: string, timeoutMs = 2600): Promise<string[]> {
  if (!isPrivateAddress(host)) return [];
  const messages = buildMSearchMessages();
  const locations = new Set<string>();
  const now = Date.now();
  // Seed with any SSDP announcements already captured from this TV by the passive listener.
  for (const [loc, entry] of passiveSsdpLocations) {
    if (entry.host === host && now - entry.seenAt <= PASSIVE_SSDP_TTL_MS) {
      locations.add(loc);
    }
  }
  const bindAddresses = Array.from(new Set([...getPrivateIpv4Interfaces(), '0.0.0.0']));

  const probeFromInterface = (bindAddress: string) =>
    new Promise<void>((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let finished = false;
      const burstTimers: NodeJS.Timeout[] = [];
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        for (const t of burstTimers) clearTimeout(t);
        try {
          socket.close();
        } catch {
          // Ignore
        }
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      socket.on('error', done);
      socket.on('message', (packet, rinfo) => {
        const loc = recordSsdpPacket(packet, rinfo.address);
        if (loc) locations.add(loc);
      });
      const sendBurst = () => {
        for (const msg of messages) {
          socket.send(msg, SSDP_PORT, host, () => {});
        }
      };
      try {
        const onBound = () => {
          sendBurst();
          burstTimers.push(
            setTimeout(() => {
              if (!finished) sendBurst();
            }, 400)
          );
        };
        if (bindAddress === '0.0.0.0') {
          socket.bind(0, onBound);
        } else {
          socket.bind(0, bindAddress, onBound);
        }
      } catch {
        done();
      }
    });

  await Promise.all(bindAddresses.map(probeFromInterface));
  return [...locations];
}

function dedupeRenderers(targets: DlnaRendererTarget[]): DlnaRenderer[] {
  const dlnaHosts = new Set(
    targets.filter((t) => t.protocol === 'dlna').map((t) => t.host)
  );
  const byId = new Map<string, DlnaRendererTarget>();
  for (const target of targets) {
    if (target.protocol === 'lg-webos' && dlnaHosts.has(target.host)) {
      continue;
    }
    const existing = byId.get(target.id);
    if (!existing || (target.protocol === 'dlna' && existing.protocol !== 'dlna')) {
      byId.set(target.id, target);
    }
  }
  return [...byId.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    .map(({ id, name, model, host, protocol, supportsPlaybackControl }) => ({
      id,
      name,
      model,
      host,
      protocol,
      supportsPlaybackControl,
    }));
}

export async function probeDlnaHostWithDiagnostics(
  hostOrUrl: string,
  options?: { clientIp?: string; hostLanIps?: string[] }
): Promise<DlnaProbeResult> {
  const trimmed = hostOrUrl.trim();
  let host = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      host = new URL(trimmed).hostname;
    } catch {
      throw new Error('Adresse IP du téléviseur invalide.');
    }
  }
  host = host.replace(/^\[|\]$/g, '').split(':')[0].trim();
  if (!host || isIP(host) === 0 || !isPrivateAddress(host)) {
    throw new Error('Saisissez une adresse IP locale valide (ex. 192.168.1.45).');
  }

  const [unicastLocations, commonProbe, tlsOpen, wsOpen] = await Promise.all([
    runUnicastSsdpProbe(host, 2600),
    probeCommonEndpointsForHost(host),
    checkTcpPort(host, 3001, 1800),
    checkTcpPort(host, 3000, 1800),
  ]);

  const foundTargets: DlnaRendererTarget[] = [...commonProbe.dlna];
  const lgHints: LgWebosDescriptorHint[] = [...commonProbe.lgHints];
  let sawLgDevice = commonProbe.sawLgDevice;

  if (unicastLocations.length > 0) {
    const parsedFromSsdp = await Promise.all(
      unicastLocations.map((loc) => readRenderer(loc, passiveSsdpLocations.get(loc)))
    );
    for (const item of parsedFromSsdp) {
      if (item.dlna) foundTargets.push(item.dlna);
      if (item.lgWebosHint) lgHints.push(item.lgWebosHint);
      if (item.sawLgHeader) sawLgDevice = true;
    }
  }

  // Also check passive SSDP entries from this host for LG server headers
  if (!sawLgDevice) {
    for (const entry of passiveSsdpLocations.values()) {
      if (
        entry.host === host &&
        /\b(?:lg|lge|webos|netcast|udap|roap)\b/i.test(`${entry.serverHeader} ${entry.stOrNt}`)
      ) {
        sawLgDevice = true;
        break;
      }
    }
  }

  if (foundTargets.length === 0) {
    const firstHint = lgHints[0];
    if (firstHint) {
      sawLgDevice = true;
      const target = await resolveLgWebosTargetFromHint(firstHint);
      if (target) foundTargets.push(target);
    } else if (tlsOpen || wsOpen) {
      const id = buildRendererId(`lg-webos|${host}|direct-ip`);
      const target: DlnaRendererTarget = {
        id,
        name: `LG webOS TV (${host})`,
        model: 'LG webOS',
        host,
        protocol: 'lg-webos',
        supportsPlaybackControl: true,
        serviceType: 'urn:lge-com:service:webos-second-screen:1',
        controlUrl: `${tlsOpen ? 'wss' : 'ws'}://${host}:${tlsOpen ? 3001 : 3000}`,
        ssapPort: tlsOpen ? 3001 : 3000,
        ssapTls: tlsOpen,
        expiresAt: Date.now() + RENDERER_TARGET_TTL_MS,
      };
      rendererTargets.set(id, target);
      foundTargets.push(target);
    }
  }

  const devices = dedupeRenderers(foundTargets);
  if (devices.length === 0) {
    const diag = buildDlnaProbeDiagnostic({
      targetHost: host,
      clientIp: options?.clientIp,
      hostLanIps: options?.hostLanIps,
      sawLgDevice,
    });
    return {
      devices,
      diagnosticCode: diag.code,
      diagnosticMessage: diag.message,
    };
  }
  return { devices };
}

export async function probeDlnaHost(hostOrUrl: string): Promise<DlnaRenderer[]> {
  const result = await probeDlnaHostWithDiagnostics(hostOrUrl);
  return result.devices;
}

export async function discoverDlnaRenderers(timeoutMs = 3500): Promise<DlnaRenderer[]> {
  startPassiveSsdpListener();

  const locations = new Set<string>();
  const now = Date.now();
  for (const [loc, entry] of passiveSsdpLocations) {
    if (now - entry.seenAt <= PASSIVE_SSDP_TTL_MS) {
      locations.add(loc);
    } else {
      passiveSsdpLocations.delete(loc);
    }
  }
  for (const [id, cached] of rendererTargets) {
    if (!pinnedRendererIds.has(id) && cached.expiresAt <= now) {
      rendererTargets.delete(id);
    } else if (cached.locationUrl) {
      locations.add(cached.locationUrl);
    }
  }

  const messages = buildMSearchMessages();
  const boundedTimeoutMs = Math.min(Math.max(timeoutMs, 500), 5000);
  const bindAddresses = Array.from(new Set([...getPrivateIpv4Interfaces(), '0.0.0.0']));

  const probeOnAddress = (bindAddress: string): Promise<{ ok: boolean; error?: unknown }> =>
    new Promise((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let finished = false;
      let sentAny = false;
      const burstTimers: NodeJS.Timeout[] = [];
      const done = (ok: boolean, error?: unknown) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        for (const t of burstTimers) clearTimeout(t);
        try {
          socket.close();
        } catch {
          // The socket may not have been bound yet.
        }
        resolve({ ok, error });
      };
      const timer = setTimeout(() => done(sentAny), boundedTimeoutMs);

      socket.on('error', (error) => {
        if (!sentAny) done(false, error);
      });
      socket.on('message', (packet, rinfo) => {
        const location = recordSsdpPacket(packet, rinfo.address);
        if (location) locations.add(location);
      });

      const sendBurst = () => {
        for (const message of messages) {
          socket.send(message, SSDP_PORT, SSDP_ADDRESS, (error) => {
            if (!error) sentAny = true;
          });
        }
      };

      try {
        const onBound = () => {
          try {
            socket.setMulticastTTL(4);
            if (bindAddress !== '0.0.0.0') {
              socket.setMulticastInterface(bindAddress);
            }
          } catch {
            // Best effort multicast interface selection
          }
          sentAny = true;
          sendBurst();
          burstTimers.push(
            setTimeout(() => {
              if (!finished) sendBurst();
            }, 350),
            setTimeout(() => {
              if (!finished) sendBurst();
            }, 900)
          );
        };
        if (bindAddress === '0.0.0.0') {
          socket.bind(0, onBound);
        } else {
          socket.bind(0, bindAddress, onBound);
        }
      } catch (error) {
        done(false, error);
      }
    });

  const probeOutcomes = await Promise.all(bindAddresses.map(probeOnAddress));
  if (locations.size === 0 && probeOutcomes.every((outcome) => !outcome.ok)) {
    const firstError = probeOutcomes.find((outcome) => outcome.error)?.error;
    const code =
      typeof firstError === 'object' && firstError !== null && 'code' in firstError
        ? String(firstError.code)
        : '';
    if (['EACCES', 'EADDRNOTAVAIL', 'ENETUNREACH', 'EPERM'].includes(code)) {
      throw new Error(
        'La recherche DLNA est bloquée par les permissions réseau ou le pare-feu de l’hôte PlayOn.'
      );
    }
    if (firstError instanceof Error) {
      throw firstError;
    }
  }

  const parsedEntries = await Promise.all(
    [...locations].map((loc) => readRenderer(loc, passiveSsdpLocations.get(loc)))
  );

  const discovered: DlnaRendererTarget[] = [];
  const lgHintsByHost = new Map<string, LgWebosDescriptorHint>();

  for (const entry of parsedEntries) {
    if (entry.dlna) {
      discovered.push(entry.dlna);
    } else if (entry.lgWebosHint && !lgHintsByHost.has(entry.lgWebosHint.host)) {
      lgHintsByHost.set(entry.lgWebosHint.host, entry.lgWebosHint);
    }
  }

  // Also include cached LG webOS targets (e.g., manually added by IP) if still reachable
  for (const cached of rendererTargets.values()) {
    if (
      cached.protocol === 'lg-webos' &&
      cached.expiresAt > Date.now() &&
      !discovered.some((d) => d.host === cached.host) &&
      !lgHintsByHost.has(cached.host)
    ) {
      lgHintsByHost.set(cached.host, {
        host: cached.host,
        name: cached.name,
        model: cached.model,
        udn: cached.id,
        locationUrl: cached.locationUrl || '',
      });
    }
  }

  const dlnaHostSet = new Set(discovered.map((item) => item.host));
  const lgCandidates = [...lgHintsByHost.values()].filter(
    (hint) => !dlnaHostSet.has(hint.host)
  );

  if (lgCandidates.length > 0) {
    const resolvedLg = await Promise.all(
      lgCandidates.map(async (hint) => {
        // Check if this LG TV exposes DLNA MediaRenderer on another common UPnP port
        const endpointCheck = await probeCommonEndpointsForHost(hint.host);
        if (endpointCheck.dlna.length > 0) {
          return endpointCheck.dlna;
        }
        const ssapTarget = await resolveLgWebosTargetFromHint(hint);
        return ssapTarget ? [ssapTarget] : [];
      })
    );
    for (const group of resolvedLg) {
      discovered.push(...group);
    }
  }

  return dedupeRenderers(discovered);
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatUpnpTime(positionSec: number): string {
  const total = Math.max(0, Math.floor(positionSec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export class DlnaSoapError extends Error {
  readonly code?: string;
  readonly status: number;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'DlnaSoapError';
    this.status = status;
    this.code = code;
  }
}

export function parseUpnpTime(raw: string): number {
  const match = raw.trim().match(/^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d+))?$/);
  if (!match) return 0;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return 0;
  }
  return Math.max(0, hours * 3600 + minutes * 60 + seconds);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransitionError(err: unknown): boolean {
  return err instanceof DlnaSoapError && err.code === '701';
}

function isMetadataRejectedError(err: unknown): boolean {
  return (
    err instanceof DlnaSoapError &&
    (err.code === '714' || err.code === '402' || err.code === '716')
  );
}

function buildDlnaProtocolInfo(mimeType: string, includeDlnaFlags: boolean): string {
  if (!includeDlnaFlags) return `http-get:*:${mimeType}:*`;
  return `http-get:*:${mimeType}:DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000`;
}

function buildDidlMetadata(title: string, mediaUrl: string, mimeType: string, includeDlnaFlags: boolean): string {
  const protocolInfo = buildDlnaProtocolInfo(mimeType, includeDlnaFlags);
  return (
    `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
    `<item id="0" parentID="-1" restricted="1"><dc:title>${xmlEscape(title)}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="${xmlEscape(protocolInfo)}">${xmlEscape(mediaUrl)}</res></item></DIDL-Lite>`
  );
}

const rendererLocks = new Map<string, Promise<unknown>>();
const activeRendererCommands = new Set<string>();

async function withRendererLock<T>(deviceId: string, fn: () => Promise<T>): Promise<T> {
  const prev = rendererLocks.get(deviceId) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(() => current, () => current);
  rendererLocks.set(deviceId, tail);
  activeRendererCommands.add(deviceId);
  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    release();
    if (rendererLocks.get(deviceId) === tail) {
      rendererLocks.delete(deviceId);
      activeRendererCommands.delete(deviceId);
    }
  }
}

function formatDlnaNetworkError(err: unknown, host: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code ||
    (err as { cause?: { code?: string } } | null)?.cause?.code || '';
  if (code === 'ECONNREFUSED' || /ECONNREFUSED/i.test(raw)) {
    return `Impossible de joindre le téléviseur (${host}). Vérifiez qu’il est allumé et sur le même réseau Wi-Fi.`;
  }
  if (code === 'ETIMEDOUT' || /timeout|timed out|aborted/i.test(raw)) {
    return `Le téléviseur (${host}) n’a pas répondu à temps.`;
  }
  if (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ECONNABORTED' ||
    /socket hang up|ECONNRESET|fetch failed|other side closed/i.test(raw)
  ) {
    return `La connexion avec le téléviseur (${host}) a été interrompue. Réessayez.`;
  }
  return raw || `Erreur de communication avec le téléviseur (${host}).`;
}

function isTransientSocketError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code ||
    (err as { cause?: { code?: string } } | null)?.cause?.code || '';
  return (
    code === 'ECONNRESET' ||
    code === 'EPIPE' ||
    code === 'ECONNABORTED' ||
    /socket hang up|ECONNRESET|fetch failed|other side closed|UND_ERR_SOCKET/i.test(raw)
  );
}

function postSoapRequest(
  controlUrl: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs = 8000
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(controlUrl);
    } catch (err) {
      reject(err);
      return;
    }
    const payload = Buffer.from(body, 'utf8');
    const isHttps = parsed.protocol === 'https:';
    const transport = isHttps ? https : http;
    const req = transport.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        // Disable keep-alive pooling so embedded Smart TV UPnP servers never trip on stale sockets.
        agent: false,
        headers: {
          ...headers,
          'Content-Length': String(payload.length),
          Connection: 'close',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
        });
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', reject);
      }
    );
    req.on('timeout', () => {
      const timeoutErr = new Error('DLNA request timeout');
      (timeoutErr as { code?: string }).code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function callTransport(
  renderer: DlnaRendererTarget,
  action: string,
  argumentsXml: string
): Promise<string> {
  const serviceType = renderer.serviceType;
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${serviceType}">${argumentsXml}</u:${action}></s:Body></s:Envelope>`;
  const headers = {
    'Content-Type': 'text/xml; charset="utf-8"',
    SOAPAction: `"${serviceType}#${action}"`,
    'User-Agent': 'PlayOn/1.1 DLNA',
  };

  let response: { status: number; text: string } | null = null;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      response = await postSoapRequest(renderer.controlUrl, headers, body, 8000);
      break;
    } catch (err) {
      lastErr = err;
      if (attempt === 0 && isTransientSocketError(err)) {
        await sleep(280);
        continue;
      }
      throw new Error(formatDlnaNetworkError(err, renderer.host));
    }
  }
  if (!response) {
    throw new Error(formatDlnaNetworkError(lastErr, renderer.host));
  }
  const responseText = response.text;
  if (response.status < 200 || response.status >= 300) {
    const code = responseText.match(/<errorCode>(\d+)<\/errorCode>/i)?.[1];
    throw new DlnaSoapError(
      code
        ? `Le téléviseur a refusé la commande DLNA (${code}).`
        : `Le téléviseur n’a pas répondu à la commande DLNA (HTTP ${response.status}).`,
      response.status,
      code
    );
  }
  return responseText;
}

async function getTransportState(renderer: DlnaRendererTarget): Promise<string | null> {
  try {
    const xml = await callTransport(renderer, 'GetTransportInfo', '<InstanceID>0</InstanceID>');
    const state = readXmlTag(xml, 'CurrentTransportState').trim().toUpperCase();
    return state || null;
  } catch {
    return null;
  }
}

async function waitForTransportReady(
  renderer: DlnaRendererTarget,
  desiredStates?: string[],
  maxWaitMs = 4500
): Promise<string | null> {
  const deadline = Date.now() + maxWaitMs;
  let lastState: string | null = null;
  while (Date.now() < deadline) {
    lastState = await getTransportState(renderer);
    if (!lastState) {
      await sleep(300);
      continue;
    }
    if (desiredStates && desiredStates.includes(lastState)) {
      return lastState;
    }
    if (!desiredStates && lastState !== 'TRANSITIONING') {
      return lastState;
    }
    await sleep(350);
  }
  return lastState;
}

async function callTransportWith701Retry(
  renderer: DlnaRendererTarget,
  action: string,
  argumentsXml: string,
  delaysMs: number[] = [500, 900, 1400, 2000],
  skipIfStateIn?: string[]
): Promise<void> {
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    try {
      await callTransport(renderer, action, argumentsXml);
      return;
    } catch (err) {
      if (!isTransitionError(err) || attempt === delaysMs.length) {
        throw err;
      }
      const delay = delaysMs[attempt];
      await sleep(delay);
      const state = await waitForTransportReady(renderer, skipIfStateIn, 1500);
      if (state && skipIfStateIn?.includes(state)) {
        return;
      }
    }
  }
}

interface SimpleWsClient {
  sendJson: (payload: Record<string, unknown>) => void;
  close: () => void;
  onMessage: (cb: (msg: Record<string, unknown>) => void) => void;
  onError: (cb: (err: Error) => void) => void;
}

function encodeWsTextFrame(text: string): Buffer {
  const data = Buffer.from(text, 'utf8');
  const mask = crypto.randomBytes(4);
  const len = data.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = data[i] ^ mask[i % 4];
  }
  return Buffer.concat([header, mask, masked]);
}

function encodeWsPongFrame(payload: Buffer): Buffer {
  const mask = crypto.randomBytes(4);
  const len = Math.min(payload.length, 125);
  const header = Buffer.from([0x8a, 0x80 | len]);
  const masked = Buffer.alloc(len);
  for (let i = 0; i < len; i += 1) {
    masked[i] = payload[i] ^ mask[i % 4];
  }
  return Buffer.concat([header, mask, masked]);
}

async function connectRawWebSocket(
  host: string,
  port: number,
  useTls: boolean,
  timeoutMs = 3500
): Promise<SimpleWsClient> {
  return new Promise((resolve, reject) => {
    const key = crypto.randomBytes(16).toString('base64');
    const socket: net.Socket | tls.TLSSocket = useTls
      ? tls.connect({
          host,
          port,
          rejectUnauthorized: false,
          servername: undefined,
        })
      : net.connect({ host, port });

    let handshakeDone = false;
    let buffer = Buffer.alloc(0);
    const msgListeners: Array<(msg: Record<string, unknown>) => void> = [];
    const errListeners: Array<(err: Error) => void> = [];

    const timer = setTimeout(() => {
      if (!handshakeDone) {
        socket.destroy();
        reject(new Error('Délai de connexion LG webOS dépassé.'));
      }
    }, timeoutMs);

    const emitError = (err: Error) => {
      clearTimeout(timer);
      if (!handshakeDone) {
        reject(err);
      } else {
        for (const cb of errListeners) cb(err);
      }
    };

    socket.on('error', (err) => {
      emitError(err instanceof Error ? err : new Error(String(err)));
    });

    const onConnect = () => {
      const reqLines = [
        'GET / HTTP/1.1',
        `Host: ${host}:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n');
      socket.write(reqLines);
    };

    if (useTls) {
      socket.once('secureConnect', onConnect);
    } else {
      socket.once('connect', onConnect);
    }

    const drainFrames = () => {
      while (buffer.length >= 2) {
        const b0 = buffer[0];
        const b1 = buffer[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;
        if (payloadLen === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buffer.length < 10) return;
          payloadLen = Number(buffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (masked) offset += 4;
        if (buffer.length < offset + payloadLen) return;

        let payload = buffer.subarray(offset, offset + payloadLen);
        if (masked) {
          const maskKey = buffer.subarray(offset - 4, offset);
          const unmasked = Buffer.alloc(payloadLen);
          for (let i = 0; i < payloadLen; i += 1) {
            unmasked[i] = payload[i] ^ maskKey[i % 4];
          }
          payload = unmasked;
        }
        buffer = buffer.subarray(offset + payloadLen);

        if (opcode === 0x08) {
          socket.end();
          return;
        }
        if (opcode === 0x09) {
          socket.write(encodeWsPongFrame(payload));
          continue;
        }
        if (opcode === 0x01 || opcode === 0x00) {
          try {
            const parsed = JSON.parse(payload.toString('utf8')) as Record<string, unknown>;
            for (const cb of msgListeners) cb(parsed);
          } catch {
            // Ignore malformed JSON frame
          }
        }
      }
    };

    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (!handshakeDone) {
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const headerText = buffer.subarray(0, headerEnd).toString('utf8');
        buffer = buffer.subarray(headerEnd + 4);
        if (!/^HTTP\/1\.[01]\s+101\b/i.test(headerText)) {
          socket.destroy();
          emitError(new Error('Le téléviseur LG webOS a refusé la connexion WebSocket.'));
          return;
        }
        handshakeDone = true;
        clearTimeout(timer);
        resolve({
          sendJson: (payload) => {
            if (!socket.destroyed) {
              socket.write(encodeWsTextFrame(JSON.stringify(payload)));
            }
          },
          close: () => {
            try {
              socket.end();
              socket.destroy();
            } catch {
              // Ignore close error
            }
          },
          onMessage: (cb) => msgListeners.push(cb),
          onError: (cb) => errListeners.push(cb),
        });
        drainFrames();
        return;
      }
      drainFrames();
    });
  });
}

async function sendLgWebosSsapRequest(
  renderer: DlnaRendererTarget,
  uri: string,
  payload: Record<string, unknown> = {}
): Promise<void> {
  const attempts: Array<{ port: number; tls: boolean }> = renderer.ssapTls
    ? [
        { port: 3001, tls: true },
        { port: 3000, tls: false },
      ]
    : [
        { port: 3000, tls: false },
        { port: 3001, tls: true },
      ];

  let client: SimpleWsClient | null = null;
  let lastConnectError: unknown = null;
  for (const attempt of attempts) {
    try {
      client = await connectRawWebSocket(renderer.host, attempt.port, attempt.tls, 3200);
      renderer.ssapPort = attempt.port;
      renderer.ssapTls = attempt.tls;
      break;
    } catch (err) {
      lastConnectError = err;
    }
  }
  if (!client) {
    throw new Error(
      lastConnectError instanceof Error && lastConnectError.message
        ? `${lastConnectError.message} Vérifiez « LG Connect Apps » dans les paramètres réseau du téléviseur.`
        : 'Impossible de joindre le téléviseur LG webOS.'
    );
  }

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let promptSeen = false;
      const registerId = 'reg_1';
      const cmdId = 'cmd_2';
      const savedKey = lgWebosClientKeys.get(renderer.host);

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(overallTimer);
        if (err) reject(err);
        else resolve();
      };

      const overallTimer = setTimeout(() => {
        finish(
          new Error(
            promptSeen
              ? 'Acceptez la demande de connexion PlayOn affichée sur votre téléviseur LG puis réessayez.'
              : 'Le téléviseur LG webOS n’a pas répondu à temps.'
          )
        );
      }, 25000);

      client!.onError((err) => finish(err));
      client!.onMessage((msg) => {
        const msgId = typeof msg.id === 'string' ? msg.id : '';
        const msgType = typeof msg.type === 'string' ? msg.type : '';
        const msgPayload =
          msg.payload && typeof msg.payload === 'object'
            ? (msg.payload as Record<string, unknown>)
            : {};

        if (msgId === registerId) {
          if (msgType === 'error') {
            if (savedKey) {
              lgWebosClientKeys.delete(renderer.host);
              persistLgWebosClientKeys();
            }
            finish(
              new Error('Autorisation refusée sur le téléviseur LG webOS. Réessayez et acceptez l’invite sur la TV.')
            );
            return;
          }
          if (msgType === 'response' && msgPayload.pairingType === 'PROMPT') {
            promptSeen = true;
            return;
          }
          if (msgType === 'registered') {
            const nextKey =
              typeof msgPayload['client-key'] === 'string' ? msgPayload['client-key'] : '';
            if (nextKey) {
              lgWebosClientKeys.set(renderer.host, nextKey);
              persistLgWebosClientKeys();
            }
            client!.sendJson({
              id: cmdId,
              type: 'request',
              uri,
              payload,
            });
            return;
          }
        }

        if (msgId === cmdId) {
          if (msgType === 'error') {
            finish(
              new Error(
                typeof msg.error === 'string' && msg.error
                  ? `Le téléviseur LG a refusé la commande (${msg.error}).`
                  : 'Le téléviseur LG webOS a refusé le lancement.'
              )
            );
            return;
          }
          if (msgType === 'response') {
            finish();
          }
        }
      });

      client!.sendJson({
        id: registerId,
        type: 'register',
        payload: {
          pairingType: 'PROMPT',
          ...(savedKey ? { 'client-key': savedKey } : {}),
          manifest: {
            manifestVersion: 1,
            appVersion: '1.1',
            permissions: ['LAUNCH', 'CONTROL_MEDIA_PLAYBACK', 'CONTROL_AUDIO'],
          },
        },
      });
    });
  } finally {
    client.close();
  }
}

function getRenderer(deviceId: string): DlnaRendererTarget {
  const renderer = rendererTargets.get(deviceId);
  if (!renderer || (!pinnedRendererIds.has(deviceId) && renderer.expiresAt <= Date.now())) {
    rendererTargets.delete(deviceId);
    throw new Error('Téléviseur introuvable. Relancez la recherche des appareils.');
  }
  renderer.expiresAt = Date.now() + RENDERER_TARGET_TTL_MS * (pinnedRendererIds.has(deviceId) ? 24 : 1);
  return renderer;
}

export async function castToDlnaRenderer(options: {
  deviceId: string;
  mediaUrl: string;
  webosPlayerUrl?: string;
  title: string;
  mimeType: string;
  positionSec?: number;
  status?: 'playing' | 'paused';
}): Promise<{ seekApplied: boolean; positionSec: number }> {
  const renderer = getRenderer(options.deviceId);
  const mediaUrl = new URL(options.mediaUrl);
  if (mediaUrl.protocol !== 'http:' && mediaUrl.protocol !== 'https:') {
    throw new Error('URL de lecture invalide.');
  }

  if (renderer.protocol === 'lg-webos') {
    const launchUrl = options.webosPlayerUrl
      ? new URL(options.webosPlayerUrl).href
      : mediaUrl.href;
    await sendLgWebosSsapRequest(renderer, 'ssap://system.launcher/launch', {
      id: 'com.webos.app.browser',
      params: { target: launchUrl },
    });
    return {
      seekApplied: true,
      positionSec: Math.max(0, options.positionSec || 0),
    };
  }

  const mimeType = /^video\/[a-z0-9.+-]+$/i.test(options.mimeType)
    ? options.mimeType
    : 'video/mp4';

  return withRendererLock(renderer.id, async () => {
    // Many TVs reject SetAVTransportURI with UPnP 701 if a previous stream is still playing or transitioning.
    try {
      await callTransport(renderer, 'Stop', '<InstanceID>0</InstanceID>');
      await waitForTransportReady(renderer, ['STOPPED', 'NO_MEDIA_PRESENT'], 2200);
  } catch {
    // Ignore Stop rejection when renderer is already idle / has no media.
  }

  const metadataAttempts = [
    buildDidlMetadata(options.title, mediaUrl.href, mimeType, true),
    buildDidlMetadata(options.title, mediaUrl.href, mimeType, false),
    '',
  ];
  let uriSet = false;
  let lastUriErr: unknown = null;
  for (const metadata of metadataAttempts) {
    try {
      await callTransportWith701Retry(
        renderer,
        'SetAVTransportURI',
        `<InstanceID>0</InstanceID><CurrentURI>${xmlEscape(mediaUrl.href)}</CurrentURI><CurrentURIMetaData>${xmlEscape(metadata)}</CurrentURIMetaData>`,
        [450, 900, 1500]
      );
      uriSet = true;
      break;
    } catch (err) {
      lastUriErr = err;
      if (isMetadataRejectedError(err)) {
        continue;
      }
      throw err;
    }
  }
  if (!uriSet && lastUriErr) {
    throw lastUriErr;
  }

  // Wait for renderer to leave TRANSITIONING/NO_MEDIA_PRESENT before issuing Play (prevents error 701).
  const postUriState = await waitForTransportReady(
    renderer,
    ['STOPPED', 'PLAYING', 'PAUSED_PLAYBACK'],
    3500
  );
  if (postUriState !== 'PLAYING') {
    await callTransportWith701Retry(
      renderer,
      'Play',
      '<InstanceID>0</InstanceID><Speed>1</Speed>',
      [500, 900, 1400, 2000],
      ['PLAYING']
    );
  }

  const positionSec = Math.max(0, options.positionSec || 0);
  let seekApplied = positionSec <= 0;
  if (positionSec > 0) {
    await waitForTransportReady(renderer, ['PLAYING', 'PAUSED_PLAYBACK'], 6000);
    await sleep(450);
    try {
      await callTransportWith701Retry(
        renderer,
        'Seek',
        `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatUpnpTime(positionSec)}</Target>`,
        [700, 1200, 1800, 2400]
      );
      seekApplied = true;
    } catch (err) {
      if (
        err instanceof DlnaSoapError &&
        ['701', '710', '711', '402', '704'].includes(err.code || '')
      ) {
        seekApplied = false;
      } else {
        throw err;
      }
    }
  }

  if (options.status === 'paused') {
    await waitForTransportReady(renderer, ['PLAYING', 'PAUSED_PLAYBACK'], 2500);
    try {
      await callTransportWith701Retry(
        renderer,
        'Pause',
        '<InstanceID>0</InstanceID>',
        [500, 1000],
        ['PAUSED_PLAYBACK']
      );
    } catch (err) {
      if (!isTransitionError(err)) throw err;
    }
  }

  return {
    seekApplied,
    positionSec: seekApplied ? positionSec : 0,
  };
  });
}

export async function controlDlnaRenderer(options: {
  deviceId: string;
  action: 'play' | 'pause' | 'stop' | 'seek';
  positionSec?: number;
}): Promise<void> {
  const renderer = getRenderer(options.deviceId);
  if (renderer.protocol === 'lg-webos') {
    if (options.action === 'seek') return;
    await sendLgWebosSsapRequest(
      renderer,
      `ssap://media.controls/${options.action}`
    );
    return;
  }
  return withRendererLock(renderer.id, async () => {
    if (options.action === 'seek') {
      await waitForTransportReady(renderer, ['PLAYING', 'PAUSED_PLAYBACK', 'STOPPED'], 2500);
      await callTransportWith701Retry(
        renderer,
        'Seek',
        `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatUpnpTime(Math.max(0, options.positionSec || 0))}</Target>`,
        [500, 900, 1500]
      );
      return;
    }
    if (options.action === 'play') {
      await callTransportWith701Retry(
        renderer,
        'Play',
        '<InstanceID>0</InstanceID><Speed>1</Speed>',
        [450, 900, 1400],
        ['PLAYING']
      );
      return;
    }
    if (options.action === 'pause') {
      await callTransportWith701Retry(
        renderer,
        'Pause',
        '<InstanceID>0</InstanceID>',
        [450, 900],
        ['PAUSED_PLAYBACK']
      );
      return;
    }
    await callTransportWith701Retry(
      renderer,
      'Stop',
      '<InstanceID>0</InstanceID>',
      [450, 900],
      ['STOPPED', 'NO_MEDIA_PRESENT']
    );
  });
}

export async function getDlnaPlaybackStatus(deviceId: string): Promise<{
  protocol: 'dlna' | 'lg-webos';
  status: 'playing' | 'paused' | 'idle' | 'transitioning';
  positionSec: number;
  durationSec: number;
}> {
  const renderer = getRenderer(deviceId);
  if (renderer.protocol === 'lg-webos') {
    return { protocol: 'lg-webos', status: 'playing', positionSec: 0, durationSec: 0 };
  }
  if (activeRendererCommands.has(renderer.id)) {
    return { protocol: 'dlna', status: 'transitioning', positionSec: -1, durationSec: 0 };
  }
  return withRendererLock(renderer.id, async () => {
    // Query sequentially rather than in parallel to avoid overwhelming single-threaded TV UPnP servers.
    const transportState = await getTransportState(renderer);
    const positionXml = await callTransport(
      renderer,
      'GetPositionInfo',
      '<InstanceID>0</InstanceID>'
    ).catch(() => '');
    const relTimeRaw = positionXml ? readXmlTag(positionXml, 'RelTime') : '';
    const durRaw = positionXml ? readXmlTag(positionXml, 'TrackDuration') : '';
    const status: 'playing' | 'paused' | 'idle' | 'transitioning' =
      transportState === 'PLAYING'
        ? 'playing'
        : transportState === 'PAUSED_PLAYBACK'
          ? 'paused'
          : transportState === 'TRANSITIONING'
            ? 'transitioning'
            : 'idle';
    return {
      protocol: 'dlna',
      status,
      positionSec: parseUpnpTime(relTimeRaw),
      durationSec: parseUpnpTime(durRaw),
    };
  });
}
